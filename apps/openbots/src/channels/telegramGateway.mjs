// The Telegram gateway (docs/hld/channels.md §2.2, §3.1–3.3), run by gateway.mjs when its config
// says `surface: "telegram"`: the same child contract as Slack's (gateway.mjs's header: IPC
// messages, the stand-down, no T3 or control credential ever), on Telegram's Bot API long poll.
// It reads secrets/telegram.json, principals.json, pairing.json and config.json itself (read-only)
// and writes only its own surface's files: journal/telegram.jsonl, seen-telegram.json,
// cursors-telegram.json, sent-telegram.json, status-telegram.json, instance-telegram.lock.
//
// Inbound, journal first, offset second: `deleteWebhook` at start (a webhook and getUpdates
// exclude each other), then `getUpdates` (timeout 30, only `message` updates asked for) from the
// persisted offset. Each update is classified (bot-kit channels `telegramEnvelope`, the closed
// list), deduped (`update_id` and `telegram:<chat>:<message_id>`), journaled and fsync'ed, and
// only then does the offset move past it (cursors-telegram.json; the next getUpdates confirms it to
// Telegram). A crash in between gets the update again and dedup drops it. The owner (exactly the
// principal: this bot's id, the user, the private chat) is an `owner` line with its files fetched
// (getFile, 25 MB, into incoming/telegram-…/); `/start <code>` or the code alone while pairing is
// open is a `pairing` line with codeOk and the sender's @username, never the code; anyone else is
// `dropped` (no text, no id: the chat only as a short hash); everything else `ignored`. Strangers
// get silence: nothing is ever sent to any chat but the principal's.
//
// Missed while down: Telegram keeps updates 24 h, so the offset is exact. After a gap (no poll for
// longer than gapFillAfterMs), what the first polls bring back is labelled `history` and a `gap`
// line follows it: the host's stale gate then names the offline window once ("Reply go").
//
// One poller per token: instance-telegram.lock and the host-wide per-token lock before any poll;
// across computers Telegram itself answers a second poller 409 Conflict, and after 3 in a row this
// gateway stands down (`other-host`; "Use this computer" starts one with `takeover`, which ignores
// 409s for its first 2 minutes so the other side stands down instead). 429s wait their
// `retry_after` (capped at 5 min); a rejected token is `error` until stopped.
//
// Out (from the host only, to the principal's chat only, once per item id, one post per
// postFloorMs): `post` (sendMessage with HTML from bot-kit's safe render; refused HTML goes again
// as plain text), `react`/`unreact` (the working indicator: Telegram has no hourglass, so `typing`
// every 4.5 s, for an hour at most, until `unreact` or the next post), `document` (sendDocument of
// a file the host staged under outgoing/, then removed).
import * as crypto from "node:crypto";
import * as fs from "node:fs";

import { readManaged, removeManaged, resolveManaged, writeManaged } from "../control/fsguard.mjs";
import { LockHeldError, takeInstanceLock, takeTokenLock } from "./gatewayLock.mjs";
import { openJournal, surfaceFile } from "./journal.mjs";
import { loadChannelsKit } from "./kit.mjs";
import { createTelegramApi, MAX_FILE_BYTES, POLL_TIMEOUT_S, redactTelegramTokens, TELEGRAM_DOWNLOAD_MAX_BYTES, TelegramError } from "./telegram.mjs";

const SURFACE = "telegram";
export const TELEGRAM_STATUS_FILE = surfaceFile("status.json", SURFACE);
export const TELEGRAM_SENT_FILE = surfaceFile("sent.json", SURFACE);
export const TELEGRAM_LOCK = "instance-telegram.lock";
export const INCOMING_DIR = "incoming";
/** Files the host staged for a send: exactly `outgoing/<dir>/<name>`, plain segments. */
export const OUTGOING_PATH = /^outgoing\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const STAND_DOWN_CONFLICTS = 3;
/**
 * After this long without an update, Telegram's next update_id may be anything (the Bot API: "after a
 * week"): the gateway polls without its offset until one arrives, and the message-key dedup drops
 * repeats (review M2, R3). Six days, to be early.
 */
export const OFFSET_STALE_MS = 6 * 24 * 60 * 60_000;
const TAKEOVER_GRACE_MS = 2 * 60_000;
const TYPING_EVERY_MS = 4_500;
const TYPING_MAX_MS = 60 * 60_000;
const SENT_TTL_MS = 24 * 60 * 60_000;
const EXIT_FAULT = 70;
const FAULT_MARKER = "fault-crash-before-offset.done";

const note = (message) => process.stdout.write(`[${new Date().toISOString()}] telegram gateway: ${redactTelegramTokens(message)}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The journal key of a `dropped` message: the stranger's chat only as a short hash (dedup still collapses a repeat). */
export const telegramDroppedKey = ({ channel, ts }) => `telegram:dropped:${crypto.createHash("sha256").update(String(channel)).digest("hex").slice(0, 16)}:${ts}`;

/** A file name the fsguard accepts, from a Telegram name. */
function safeSegment(value, fallback) {
  const cleaned = String(value ?? "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 100);
  return cleaned === "" ? fallback : cleaned;
}

function readJson(channelsDir, segments) {
  try {
    const raw = readManaged(channelsDir, segments, { maxBytes: 1024 * 1024 });
    return raw === null ? null : JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * Runs the Telegram gateway on a checked gateway.json (gateway.mjs `readGatewayConfig`).
 * `makeApi`: tests' stand-in for createTelegramApi.
 */
export async function telegramGatewayMain(config, { makeApi = createTelegramApi, pollTimeoutS = POLL_TIMEOUT_S, exit = (code) => process.exit(code) } = {}) {
  const { channelsDir, nonce, testOrigin, gapFillAfterMs, postFloorMs } = config;
  const kit = await loadChannelsKit();
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  fs.mkdirSync(channelsDir, { recursive: true, mode: 0o700 });
  const root = fs.realpathSync(channelsDir);

  let status = { state: null, detail: null, since: startedAt, pid: process.pid, startedAt, other: null, counts: { owner: 0, pairing: 0, dropped: 0, ignored: 0, duplicates: 0 }, lastEventAt: null };
  let statusTimer = null;
  let ownsRoot = false;
  function flushStatus() {
    clearTimeout(statusTimer);
    statusTimer = null;
    if (!ownsRoot) return;
    try {
      writeManaged(channelsDir, [TELEGRAM_STATUS_FILE], `${JSON.stringify({ ...status, updatedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
    } catch (error) {
      note(`could not write the status: ${error.message}`);
    }
  }
  function setStatus(patch, { now = true } = {}) {
    const changed = patch.state !== undefined && patch.state !== status.state;
    status = { ...status, ...patch, ...(patch.detail !== undefined && patch.detail !== null ? { detail: redactTelegramTokens(patch.detail).slice(0, 200) } : {}), ...(changed ? { since: new Date().toISOString() } : {}) };
    if (now || changed) flushStatus();
    else statusTimer ??= setTimeout(flushStatus, 2000);
    if (changed) process.send?.({ type: "status", state: status.state, detail: status.detail });
  }
  const count = (kind) => setStatus({ counts: { ...status.counts, [kind]: status.counts[kind] + 1 }, lastEventAt: new Date().toISOString() }, { now: false });

  let stopping = false;
  let journal = null;
  const releases = [];
  const typing = new Map();
  const wake = new Set();

  function shutdown(reason, { state = "off", exitCode = 0 } = {}) {
    if (stopping) return;
    stopping = true;
    note(`stopping (${reason})`);
    for (const entry of typing.values()) clearInterval(entry.timer);
    typing.clear();
    for (const resolve of wake) resolve();
    for (const release of releases.reverse()) {
      try {
        release();
      } catch {
        // gone already
      }
    }
    if (state !== null) setStatus({ state, detail: state === "off" ? null : status.detail });
    flushStatus();
    journal?.close();
    setTimeout(() => exit(exitCode), 150).unref?.();
  }
  /** A pause the stop message cuts short. */
  const pause = (ms) =>
    new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      timer.unref?.();
      function done() {
        clearTimeout(timer);
        wake.delete(done);
        resolve();
      }
      wake.add(done);
    });

  function standDown(reason, other, detail) {
    if (stopping) return;
    note(`standing down: ${detail}`);
    setStatus({ state: "stood-down", detail, other });
    process.send?.({ type: "stand-down", reason, other });
    shutdown(`stood down (${other})`, { state: null });
  }

  process.on("message", (message) => {
    if (message?.type === "stop") shutdown("stop message");
    else if (message?.type === "reload") {
      reload();
      process.send?.({ type: "reloaded" });
    }
    else if (message?.type === "send") enqueueSend(message.item);
    // The host's redact-telegram.json (a deleted Bot's messages): applied here, the journal's one writer.
    else if (message?.type === "redact") {
      try {
        journal?.redactPending();
      } catch (error) {
        note(`couldn't redact the journal: ${error.message}`);
      }
    }
  });
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("disconnect", () => shutdown("parent gone"));

  setStatus({ state: "starting" });
  try {
    releases.push(takeInstanceLock(channelsDir, { nonce, startedAt, root, name: TELEGRAM_LOCK }));
    ownsRoot = true;
  } catch (error) {
    if (error instanceof LockHeldError) return standDown("instance-lock", "same-root", "Another gateway already runs for this OpenBots.");
    throw error;
  }
  const secrets = readJson(channelsDir, ["secrets", "telegram.json"]);
  if (typeof secrets?.botToken !== "string") {
    setStatus({ state: "error", detail: "no_tokens" });
    return;
  }
  try {
    releases.push(takeTokenLock(config.runtimeLockDir, secrets.botToken, { nonce, startedAt, root }));
  } catch (error) {
    if (error instanceof LockHeldError) return standDown("token-lock", error.other, error.other === "another-root" ? "Already connected from another OpenBots on this computer." : "Another gateway already runs for this OpenBots.");
    throw error;
  }
  let api;
  try {
    api = makeApi({ botToken: secrets.botToken, testOrigin });
  } catch (error) {
    setStatus({ state: "error", detail: error?.code ?? "bad_token" });
    return;
  }
  // The bot's own id: the token's first part (validated with getMe when it was saved).
  const botId = typeof secrets.botId === "string" ? secrets.botId : String(secrets.botToken).split(":")[0];

  let principal = null;
  let pairing = null;
  let workspaceId = botId;
  function reload() {
    const candidate = readJson(channelsDir, ["principals.json"])?.telegram ?? null;
    principal = candidate && candidate.surface === SURFACE && typeof candidate.teamId === "string" && typeof candidate.userId === "string" && typeof candidate.convId === "string" ? candidate : null;
    pairing = readJson(channelsDir, ["pairing.json"])?.telegram ?? null;
    const configured = readJson(channelsDir, ["config.json"])?.surfaces?.telegram?.team?.id;
    workspaceId = typeof configured === "string" && configured !== "" ? configured : botId;
  }
  reload();
  journal = openJournal(channelsDir, SURFACE);

  const sent = new Map(Object.entries(readJson(channelsDir, [TELEGRAM_SENT_FILE])?.entries ?? {}));
  function recordSent(id, ts) {
    const cutoff = Date.now() - SENT_TTL_MS;
    sent.set(id, { at: Date.now(), ts: ts ?? null });
    for (const [key, value] of sent) if (!(value?.at > cutoff)) sent.delete(key);
    writeManaged(channelsDir, [TELEGRAM_SENT_FILE], `${JSON.stringify({ version: 1, entries: Object.fromEntries(sent) })}\n`, { mode: 0o600 });
  }

  function pairingAttempt(envelope) {
    // A code sent to another bot never reaches this one; still, only this bot's id counts.
    if (envelope.teamId !== workspaceId) return null;
    const digits = kit.telegramCodeDigits(envelope.text);
    // Also while a candidate waits: a right code from another account then contests it (security review M2, R1).
    if (digits === null || pairing === null || (pairing.state !== "open" && pairing.state !== "candidate")) return null;
    if (!(Date.now() < Date.parse(pairing.expiresAt ?? ""))) return null;
    const expected = typeof pairing.codeHash === "string" ? pairing.codeHash : "";
    const actual = crypto.createHash("sha256").update(`${pairing.salt ?? ""}${digits}`).digest("hex");
    return { codeOk: typeof pairing.salt === "string" && expected.length === actual.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual)) };
  }

  async function downloadFiles(envelope) {
    const files = [];
    for (const [index, file] of envelope.files.entries()) {
      // Telegram serves a bot at most 20 MB: a bigger file is named as too large, never tried.
      if (file.size > TELEGRAM_DOWNLOAD_MAX_BYTES) {
        files.push({ ...file, error: "too_large" });
        continue;
      }
      const dir = safeSegment(`telegram-${envelope.channel}-${envelope.ts}`, "telegram-message");
      const name = safeSegment(`${index + 1}-${file.name}`, `${index + 1}-file`);
      try {
        const info = await api.getFile({ fileId: file.id });
        if (Number(info?.file_size) > TELEGRAM_DOWNLOAD_MAX_BYTES) throw new TelegramError("over the cap", "too_large", { permanent: true });
        const bytes = await api.download(info?.file_path, { maxBytes: TELEGRAM_DOWNLOAD_MAX_BYTES });
        writeManaged(channelsDir, [INCOMING_DIR, dir, name], bytes, { mode: 0o600 });
        files.push({ ...file, size: bytes.length, path: `${INCOMING_DIR}/${dir}/${name}` });
      } catch (error) {
        const tooBig = error?.code === "too_large" || /file is too big/i.test(String(error?.description ?? ""));
        note(`a file wasn't fetched: ${error.message}`);
        files.push({ ...file, error: tooBig ? "too_large" : "download_failed" });
      }
    }
    return files;
  }

  const faultArmed = () => config.faults.includes("crash-before-ack") && !resolveManaged(channelsDir, [FAULT_MARKER]).exists;

  function append(entry) {
    const line = journal.append({ ...entry, receivedAt: new Date().toISOString() });
    process.send?.({ type: "inbound" });
    return line;
  }

  /** One update: journaled (or found a duplicate), then the offset moves past it. */
  async function handleUpdate(update, source, { reset = false } = {}) {
    const updateId = kit.telegramUpdateId(update);
    if (updateId === null) return false;
    const offset = journal.cursors().offset ?? 0;
    // A reset poll takes ids below the old offset (they start anew); dedup on the message key still holds.
    if (updateId < offset && !reset) return false;
    let journaled = false;
    const eventId = `telegram:update:${updateId}`;
    const result = kit.telegramEnvelope(update, { botId });
    if (result.kind === "ignored") {
      if (journal.seen(null, eventId)) count("duplicates");
      else {
        append({ key: null, eventId, kind: "ignored", source, eventType: result.eventType });
        journal.markSeen(null, eventId);
        count("ignored");
      }
    } else {
      const envelope = result.envelope;
      const hiddenKey = telegramDroppedKey(envelope);
      if (journal.seen(envelope.eventKey, eventId) || journal.seen(hiddenKey, null)) count("duplicates");
      else {
        const attempt = pairingAttempt(envelope);
        let line;
        if (attempt !== null) line = { kind: "pairing", pairing: { codeOk: attempt.codeOk, teamId: envelope.teamId, userId: envelope.userId, convId: envelope.channel, userName: kit.telegramSenderName(update) } };
        else if (kit.isOwner(envelope, principal)) line = { kind: "owner", envelope: { ...envelope, files: await downloadFiles(envelope) } };
        else line = { kind: "dropped", eventType: "message.private" };
        const lineKey = line.kind === "dropped" ? hiddenKey : envelope.eventKey;
        append({ key: lineKey, eventId, source, ...line });
        journal.markSeen(lineKey, eventId);
        count(line.kind);
        journaled = line.kind === "owner";
        if (line.kind === "owner" && faultArmed()) {
          writeManaged(channelsDir, [FAULT_MARKER], `${new Date().toISOString()}\n`, { mode: 0o600 });
          note("dev fault crash-before-ack: exiting after the journal write, before the offset moves");
          exit(EXIT_FAULT);
          return journaled;
        }
      }
    }
    // Journal first, offset second.
    journal.setCursors(reset ? { lastUpdateAt: new Date().toISOString() } : { offset: updateId + 1, lastUpdateAt: new Date().toISOString() });
    return journaled;
  }

  // ---- out ----------------------------------------------------------------------------------

  const queue = [];
  let sending = false;
  let lastPostAt = 0;
  const reply = (message) => process.send?.({ type: "sent", ...message, ...(message.error ? { error: redactTelegramTokens(message.error) } : {}) });
  function enqueueSend(item) {
    queue.push(item);
    if (!sending) void drain();
  }
  async function drain() {
    sending = true;
    try {
      while (queue.length > 0 && !stopping) await send(queue.shift());
    } finally {
      sending = false;
    }
  }
  function stopTyping(chat) {
    const entry = typing.get(chat);
    if (entry) clearInterval(entry.timer);
    typing.delete(chat);
  }
  function startTyping(chat) {
    stopTyping(chat);
    const until = Date.now() + TYPING_MAX_MS;
    const beat = () => {
      if (Date.now() > until || stopping) return stopTyping(chat);
      api.sendChatAction({ chatId: chat, action: "typing" }).catch((error) => note(`typing: ${error.message}`));
    };
    const timer = setInterval(beat, TYPING_EVERY_MS);
    timer.unref?.();
    typing.set(chat, { timer });
    beat();
  }
  async function floor() {
    const wait = lastPostAt + postFloorMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastPostAt = Date.now();
  }
  async function send(item) {
    const id = typeof item?.id === "string" ? item.id : null;
    if (id === null || !["post", "react", "unreact", "document"].includes(item.op) || typeof item.channel !== "string") return reply({ id, ok: false, error: "bad_item", permanent: true });
    if (principal === null || item.channel !== principal.convId) return reply({ id, ok: false, error: "not_principal_channel", permanent: true });
    if (item.op === "react") {
      startTyping(principal.convId);
      return reply({ id, ok: true });
    }
    if (item.op === "unreact") {
      stopTyping(principal.convId);
      return reply({ id, ok: true });
    }
    if (sent.has(id)) return reply({ id, ok: true, ts: sent.get(id)?.ts ?? undefined, duplicate: true });
    try {
      if (item.op === "post") {
        stopTyping(principal.convId);
        await floor();
        const html = typeof item.html === "string" && item.html !== "" ? item.html : null;
        const plain = typeof item.text === "string" && item.text !== "" ? item.text : " ";
        let posted;
        try {
          posted = html === null ? await api.sendMessage({ chatId: principal.convId, text: plain }) : await api.sendMessage({ chatId: principal.convId, html });
        } catch (error) {
          // HTML Telegram can't parse: the same words as plain text, never nothing.
          if (!(error instanceof TelegramError && error.code === "bad_request" && /parse entities|can't parse|unsupported start tag|unclosed/i.test(error.description ?? "") && html !== null)) throw error;
          note("Telegram refused the HTML; sending it as plain text");
          posted = await api.sendMessage({ chatId: principal.convId, text: kit.telegramPlain(html) });
        }
        const ts = posted?.message_id === undefined ? null : String(posted.message_id);
        recordSent(id, ts);
        return reply({ id, ok: true, ...(ts ? { ts } : {}) });
      }
      // A document the host staged (files out): outgoing/<dir>/<name> only, then gone.
      if (typeof item.path !== "string" || !OUTGOING_PATH.test(item.path)) return reply({ id, ok: false, error: "bad_item", permanent: true });
      const segments = item.path.split("/");
      const bytes = readManaged(channelsDir, segments, { maxBytes: MAX_FILE_BYTES });
      if (bytes === null) return reply({ id, ok: false, error: "file_gone", permanent: true });
      await floor();
      const posted = await api.sendDocument({ chatId: principal.convId, filename: typeof item.name === "string" ? item.name : segments[2], bytes, caption: typeof item.caption === "string" ? item.caption.slice(0, 1000) : null });
      recordSent(id, posted?.message_id === undefined ? null : String(posted.message_id));
      removeStaged(segments);
      return reply({ id, ok: true });
    } catch (error) {
      if (error instanceof TelegramError && error.code === "ratelimited") return reply({ id, ok: false, error: "ratelimited", retryAfterMs: error.retryAfterMs ?? 1000 });
      if (error instanceof TelegramError) {
        if (error.permanent && item.op === "document") removeStaged(item.path.split("/"));
        return reply({ id, ok: false, error: error.code, permanent: error.permanent === true });
      }
      return reply({ id, ok: false, error: String(error?.message ?? error).slice(0, 200) });
    }
  }
  function removeStaged(segments) {
    try {
      removeManaged(channelsDir, segments.slice(0, 2), { recursive: true });
    } catch {
      // already gone
    }
  }

  // ---- the poll -------------------------------------------------------------------------------

  setStatus({ state: "connecting" });
  for (let backoff = 1000; !stopping; backoff = Math.min(backoff * 2, 30_000)) {
    try {
      await api.deleteWebhook();
      break;
    } catch (error) {
      if (error instanceof TelegramError && error.code === "unauthorized") {
        note("Telegram refused the bot token");
        setStatus({ state: "error", detail: "token_rejected" });
        return;
      }
      if (error instanceof TelegramError && error.code === "ratelimited") backoff = error.retryAfterMs ?? backoff;
      note(`deleteWebhook failed (${error.message}); retrying in ${Math.round(backoff / 1000)} s`);
      setStatus({ state: "reconnecting", detail: "can't reach Telegram" });
      await pause(backoff);
    }
  }

  const before = journal.cursors();
  const lastSeenMs = Date.parse(before.lastSeenAt ?? "");
  const gapFrom = Number.isFinite(lastSeenMs) && Date.now() - lastSeenMs > gapFillAfterMs ? before.lastSeenAt : null;
  let backlog = gapFrom !== null;
  let found = 0;
  let conflicts = 0;
  let backoff = 1000;
  const graceUntil = config.takeover ? startedMs + TAKEOVER_GRACE_MS : 0;
  while (!stopping) {
    let updates;
    // A week without an update: the next ids may be anything, so ask without the old offset.
    const known = journal.cursors();
    const lastUpdateMs = Date.parse(known.lastUpdateAt ?? known.lastSeenAt ?? "");
    const reset = known.offset !== null && Number.isFinite(lastUpdateMs) && Date.now() - lastUpdateMs > OFFSET_STALE_MS;
    try {
      updates = await api.getUpdates({ offset: reset ? undefined : (known.offset ?? undefined), timeout: backlog ? 0 : pollTimeoutS });
    } catch (error) {
      if (stopping) break;
      if (error instanceof TelegramError && error.code === "conflict") {
        conflicts += 1;
        note(`409 Conflict (${conflicts} in a row): another poller or a webhook holds this bot`);
        if (conflicts >= STAND_DOWN_CONFLICTS && Date.now() >= graceUntil) {
          standDown("conflict", "other-host", "Another OpenBots (or another program) is reading this Telegram bot's messages. Use this computer in Settings to take over.");
          break;
        }
        await pause(1500);
        continue;
      }
      if (error instanceof TelegramError && error.code === "unauthorized") {
        note("Telegram refused the bot token");
        setStatus({ state: "error", detail: "token_rejected" });
        break;
      }
      if (error instanceof TelegramError && error.code === "ratelimited") {
        note(`429: waiting ${Math.round((error.retryAfterMs ?? 1000) / 1000)} s as Telegram asks`);
        await pause(error.retryAfterMs ?? 1000);
        continue;
      }
      note(`getUpdates failed (${error.message}); retrying in ${Math.round(backoff / 1000)} s`);
      setStatus({ state: "reconnecting", detail: "can't reach Telegram" });
      await pause(backoff);
      backoff = Math.min(backoff * 2, 30_000);
      continue;
    }
    conflicts = 0;
    backoff = 1000;
    if (status.state !== "running") {
      setStatus({ state: "running", detail: null });
      note("polling");
    }
    const list = (Array.isArray(updates) ? updates : []).filter((update) => kit.telegramUpdateId(update) !== null).sort((a, b) => kit.telegramUpdateId(a) - kit.telegramUpdateId(b));
    if (reset) note(`no update for over ${Math.round(OFFSET_STALE_MS / 86_400_000)} days: polled without the old offset (${list.length} found)`);
    for (const update of list) {
      if (stopping) break;
      if ((await handleUpdate(update, backlog ? "history" : "poll", { reset })) && backlog) found += 1;
    }
    // What the reset poll found sets the offset anew (it may be below the old one).
    if (reset && list.length > 0 && !stopping) journal.setCursors({ offset: kit.telegramUpdateId(list.at(-1)) + 1, resetOffset: true });
    if (stopping) break;
    if (backlog && list.length === 0) {
      const to = new Date().toISOString();
      append({ key: null, eventId: null, kind: "gap", source: "history", gap: { from: gapFrom, to, found } });
      note(`caught up after a gap ${gapFrom} → ${to}: ${found} new`);
      backlog = false;
    }
    try {
      journal.setCursors({ lastSeenAt: new Date().toISOString() });
    } catch (error) {
      note(`could not save the cursors: ${error.message}`);
    }
  }
}
