// The channels gateway: a child of the launcher's channels service (service.mjs), or of a test,
// that holds the Slack tokens and nothing else (docs/hld/channels.md §3.1–3.3, §3.6). It never
// gets a T3 or control credential: it can only journal what arrives and post to the paired DM.
//
//   node gateway.mjs <gateway.json>            with an IPC channel
//   node gateway.mjs --revoke <gateway.json>   auth.revoke (best effort), prints { ok } JSON, exits
//
// gateway.json (0600, the service's run dir): { channelsDir, surface: "slack" | "telegram",
// runtimeLockDir, nonce, takeover, slackApi / telegramApi (null, or the dev test origin
// http://127.0.0.1:<port>), gapFillAfterMs, postFloorMs, dev, faults }. A Telegram config runs
// telegramGateway.mjs instead (the same contract, its own surface's files). It refuses to run if any value looks like a token or a bearer. It
// reads secrets/slack.json, principals.json, pairing.json and config.json itself (read-only).
//
//   parent → gateway  { type: "reload" }  { type: "send", item }  { type: "stop" }  { type: "redact" } (redact.json)
//                     item = { id, op: "post" | "react" | "unreact", channel, text?, blocks?, name?, ts? }
//   gateway → parent  { type: "status", state, detail }   (starting | connecting | running |
//                     reconnecting | stood-down | error; status.json has more)
//                     { type: "inbound" }   after each journal append
//                     { type: "reloaded" }  once a reload has re-read the files (the next payload sees them)
//                     { type: "sent", id, ok, ts?, error?, retryAfterMs?, permanent?, duplicate? }
//                     { type: "stand-down", reason, other: "same-root" | "another-root" | "other-host" }
//
// Inbound (journal first, ack second): every Socket Mode envelope is classified (bot-kit channels
// `slackEnvelope`, the closed list), deduped (`slack:<channel>:<ts>` and the event id, seen.json),
// journaled and fsync'ed, and only then acked. The owner's DMs (exactly the principal: team, user,
// DM) are `owner` lines with their files downloaded into incoming/; a 6-digit code while pairing
// is open, from the configured workspace (config.json surfaces.slack.team.id, else the token's),
// is a `pairing` line with codeOk (the salted hash in pairing.json), never its text; any other DM
// is `dropped` (no text, no user id, and its key `slack:dropped:<sha256(channel)16>:<ts>`, so not
// even the stranger's channel id is kept); everything else `ignored`. Strangers get silence:
// nothing is ever posted, reacted or marked read for them, and a send to any channel but the
// principal's DM is refused. After a gap (no link for longer than gapFillAfterMs), the DM's
// history since the last ts goes through the same dedup, then a `gap` line.
//
// Out: posts and reactions from the host only, to the principal's DM only, once per item id
// (sent.json, 1 day), at most one post per postFloorMs, 429 reported with its Retry-After.
//
// One consumer per token: instance.lock (this state root) and the host-wide per-token lock are
// taken before any socket opens; the loser stands down. Across computers, every post's blocks
// carry `block_id: "ob1.<nonce>.<startedAt36>.<takeoverAt36>.<n>"`; an echo (our own bot user's
// or bot id's post, in the principal's DM only: any other bot's message is `ignored` and never
// read for tags) with a foreign nonce means another gateway: a tag with a time later than now +
// 5 min is refused; the higher takeoverAt wins, then the older start; the loser stands down
// (a stood-down gateway exits 0 after its stand-down message; a fatal token error keeps it
// alive in `error` until stopped, so the service doesn't restart it into the same refusal).
//
// Dev only (`dev: true`): `faults: ["crash-before-ack"]` exits 70 right after the first owner
// line's fsync, before its ack, once per state root (a marker file), for the journal-before-ack e2e.
// No token ever reaches a log line, status.json or an IPC message (redactTokens).
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { readManaged, resolveManaged, writeManaged } from "../control/fsguard.mjs";
import { MAX_FILE_BYTES, parseTestOrigin } from "./egress.mjs";
import { LockHeldError, takeInstanceLock, takeTokenLock } from "./gatewayLock.mjs";
import { compareTs, openJournal } from "./journal.mjs";
import { loadChannelsKit, secrets } from "./kit.mjs";
import { createSlackWeb, redactTokens, SlackError, SocketModeClient } from "./slack.mjs";

export const GATEWAY_KEYS = Object.freeze(["channelsDir", "surface", "runtimeLockDir", "nonce", "takeover", "slackApi", "telegramApi", "gapFillAfterMs", "postFloorMs", "dev", "faults"]);
export const STATUS_FILE = "status.json";
export const SENT_FILE = "sent.json";
export const INCOMING_DIR = "incoming";
export { MAX_FILE_BYTES };
export const EXIT_FAULT = 70;
const SENT_TTL_MS = 24 * 60 * 60_000;
/** A block_id tag whose startedAt or takeoverAt is later than now + this is refused (a forged "I win forever"). */
export const MAX_TAG_SKEW_MS = 5 * 60_000;
const FAULT_MARKER = "fault-crash-before-ack.done";
const note = (message) => process.stdout.write(`[${new Date().toISOString()}] channels gateway: ${redactTokens(message)}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The block_id tag of a post: `ob1.<nonce>.<startedAt36>.<takeoverAt36>.<n>`. */
export const blockIdTag = ({ nonce, startedMs, takeoverAt }, n) => `ob1.${nonce}.${startedMs.toString(36)}.${takeoverAt.toString(36)}.${n}`;

/** A block_id tag's parts, or null when it isn't one. */
export function parseBlockIdTag(value) {
  const match = typeof value === "string" ? /^ob1\.([A-Za-z0-9]{8,32})\.([0-9a-z]{1,12})\.([0-9a-z]{1,12})\.(\d{1,12})$/.exec(value) : null;
  if (!match) return null;
  return { nonce: match[1], startedMs: Number.parseInt(match[2], 36), takeoverAt: Number.parseInt(match[3], 36), n: Number(match[4]) };
}

/** Whether a parsed tag's times are believable: neither later than `nowMs` + MAX_TAG_SKEW_MS. */
export const plausibleTag = (tag, nowMs = Date.now()) => tag !== null && tag.startedMs <= nowMs + MAX_TAG_SKEW_MS && tag.takeoverAt <= nowMs + MAX_TAG_SKEW_MS;

/** The journal key of a `dropped` DM: the stranger's channel only as a short hash (dedup still collapses retries). */
export const droppedKey = ({ channel, ts }) => `slack:dropped:${crypto.createHash("sha256").update(String(channel)).digest("hex").slice(0, 16)}:${ts}`;

/** Whether `self` loses to `other` (the stand-down rule): higher takeoverAt wins, then the older start, then the smaller nonce. */
export function losesTo(self, other) {
  if (other.takeoverAt !== self.takeoverAt) return other.takeoverAt > self.takeoverAt;
  if (other.startedMs !== self.startedMs) return other.startedMs < self.startedMs;
  return other.nonce < self.nonce;
}

/** A file name the fsguard accepts, from a Slack name. */
function safeSegment(value, fallback) {
  const cleaned = String(value ?? "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 100);
  return cleaned === "" ? fallback : cleaned;
}

/** gateway.json, checked: throws on a missing or wrong key, or anything that looks like a secret. */
export function readGatewayConfig(file) {
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  if (config === null || typeof config !== "object" || Array.isArray(config)) throw new Error("gateway.json is not an object");
  for (const [key, value] of Object.entries(config)) {
    for (const text of [key, ...(typeof value === "string" ? [value] : Array.isArray(value) ? value.map(String) : [])]) {
      if (secrets.looksLikeCredential(text)) throw new Error(`gateway.json ${key} looks like a credential; refusing`);
    }
  }
  if (typeof config.channelsDir !== "string" || !path.isAbsolute(config.channelsDir)) throw new Error("gateway.json channelsDir must be an absolute path");
  if (config.surface !== "slack" && config.surface !== "telegram") throw new Error("gateway.json surface must be slack or telegram");
  if (typeof config.runtimeLockDir !== "string" || !path.isAbsolute(config.runtimeLockDir)) throw new Error("gateway.json runtimeLockDir must be an absolute path");
  if (typeof config.nonce !== "string" || !/^[A-Za-z0-9]{8,32}$/.test(config.nonce)) throw new Error("gateway.json nonce must be 8–32 letters and digits");
  const testOrigin = parseTestOrigin((config.surface === "telegram" ? config.telegramApi : config.slackApi) ?? null);
  const dev = config.dev === true;
  return {
    channelsDir: config.channelsDir,
    surface: config.surface,
    runtimeLockDir: config.runtimeLockDir,
    nonce: config.nonce,
    takeover: config.takeover === true,
    testOrigin,
    gapFillAfterMs: Number.isFinite(config.gapFillAfterMs) && config.gapFillAfterMs >= 0 ? config.gapFillAfterMs : 60_000,
    postFloorMs: Number.isFinite(config.postFloorMs) && config.postFloorMs >= 0 ? config.postFloorMs : 1000,
    dev,
    faults: dev && Array.isArray(config.faults) ? config.faults.filter((fault) => typeof fault === "string") : [],
  };
}

function readJson(channelsDir, segments) {
  try {
    const raw = readManaged(channelsDir, segments, { maxBytes: 1024 * 1024 });
    return raw === null ? null : JSON.parse(raw.toString("utf8"));
  } catch {
    return null;
  }
}

/** secrets/slack.json, or null when there are no usable tokens. */
function readSecrets(channelsDir) {
  const secrets = readJson(channelsDir, ["secrets", "slack.json"]);
  if (secrets === null || typeof secrets.botToken !== "string" || typeof secrets.appToken !== "string") return null;
  return secrets;
}

async function revokeMain(file) {
  let ok = false;
  let error = null;
  try {
    const config = readGatewayConfig(file);
    const secrets = readJson(config.channelsDir, ["secrets", "slack.json"]);
    if (typeof secrets?.botToken !== "string") error = "no_tokens";
    else {
      const web = createSlackWeb({ botToken: secrets.botToken, testOrigin: config.testOrigin });
      await web.revoke();
      ok = true;
    }
  } catch (caught) {
    error = caught instanceof SlackError ? caught.code : redactTokens(caught?.message ?? caught).slice(0, 200);
  }
  process.stdout.write(`${JSON.stringify(error ? { ok, error } : { ok })}\n`);
  process.exit(0);
}

async function gatewayMain(file) {
  let config;
  try {
    config = readGatewayConfig(file);
  } catch (error) {
    note(`bad gateway.json: ${error.message}`);
    process.send?.({ type: "status", state: "error", detail: "bad_config" });
    process.exit(2);
  }
  if (config.surface === "telegram") return (await import("./telegramGateway.mjs")).telegramGatewayMain(config);
  const { channelsDir, nonce, testOrigin, gapFillAfterMs, postFloorMs } = config;
  const kit = await loadChannelsKit();
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();
  const self = { nonce, startedMs, takeoverAt: config.takeover ? startedMs : 0 };
  fs.mkdirSync(channelsDir, { recursive: true, mode: 0o700 });
  const root = fs.realpathSync(channelsDir);

  let status = { state: null, detail: null, since: startedAt, pid: process.pid, startedAt, other: null, counts: { owner: 0, pairing: 0, dropped: 0, ignored: 0, duplicates: 0 }, lastEventAt: null };
  let statusTimer = null;
  // status.json is the running gateway's: one that lost instance.lock only says so over IPC.
  let ownsRoot = false;
  function flushStatus() {
    clearTimeout(statusTimer);
    statusTimer = null;
    if (!ownsRoot) return;
    try {
      writeManaged(channelsDir, [STATUS_FILE], `${JSON.stringify({ ...status, updatedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
    } catch (error) {
      note(`could not write the status: ${error.message}`);
    }
  }
  function setStatus(patch, { now = true } = {}) {
    const changed = patch.state !== undefined && patch.state !== status.state;
    status = { ...status, ...patch, ...(patch.detail !== undefined && patch.detail !== null ? { detail: redactTokens(patch.detail).slice(0, 200) } : {}), ...(changed ? { since: new Date().toISOString() } : {}) };
    if (now || changed) flushStatus();
    else statusTimer ??= setTimeout(flushStatus, 2000);
    if (changed) process.send?.({ type: "status", state: status.state, detail: status.detail });
  }
  const count = (kind) => setStatus({ counts: { ...status.counts, [kind]: status.counts[kind] + 1 }, lastEventAt: new Date().toISOString() }, { now: false });

  let stopping = false;
  let socket = null;
  let journal = null;
  const releases = [];
  const timers = new Set();

  function shutdown(reason, { state = "off", exitCode = 0 } = {}) {
    if (stopping) return;
    stopping = true;
    note(`stopping (${reason})`);
    socket?.stop();
    for (const timer of timers) clearInterval(timer);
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
    setTimeout(() => process.exit(exitCode), 150).unref();
  }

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
    else if (message?.type === "redact") redactJournal();
    else if (message?.type === "send") enqueueSend(message.item);
  });
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("disconnect", () => shutdown("parent gone"));

  setStatus({ state: "starting" });

  // Locks before any socket opens.
  try {
    releases.push(takeInstanceLock(channelsDir, { nonce, startedAt, root }));
    ownsRoot = true;
  } catch (error) {
    if (error instanceof LockHeldError) return standDown("instance-lock", "same-root", "Another gateway already runs for this OpenBots.");
    throw error;
  }
  const secrets = readSecrets(channelsDir);
  if (secrets === null) {
    setStatus({ state: "error", detail: "no_tokens" });
    return;
  }
  try {
    releases.push(takeTokenLock(config.runtimeLockDir, secrets.botToken, { nonce, startedAt, root }));
  } catch (error) {
    if (error instanceof LockHeldError) {
      const other = error.other;
      return standDown("token-lock", other, other === "another-root" ? "Already connected from another OpenBots on this computer." : "Another gateway already runs for this OpenBots.");
    }
    throw error;
  }

  const web = createSlackWeb({ botToken: secrets.botToken, appToken: secrets.appToken, testOrigin });
  let botUserId = typeof secrets.botUserId === "string" ? secrets.botUserId : null;
  let botId = typeof secrets.botId === "string" ? secrets.botId : null;
  let teamId = typeof secrets.teamId === "string" ? secrets.teamId : null;
  let enterpriseId = null;
  let enterpriseInstall = false;
  // Our bot id (what tells our own posts from another app's) isn't saved with the tokens: auth.test.
  if (botUserId === null || teamId === null || botId === null) {
    try {
      const auth = await web.authTest();
      botUserId = typeof auth.user_id === "string" ? auth.user_id : botUserId;
      botId = typeof auth.bot_id === "string" ? auth.bot_id : botId;
      teamId = typeof auth.team_id === "string" ? auth.team_id : teamId;
      enterpriseId = typeof auth.enterprise_id === "string" && auth.enterprise_id !== "" ? auth.enterprise_id : null;
      enterpriseInstall = enterpriseId !== null && auth.is_enterprise_install === true;
    } catch (error) {
      note(`auth.test failed: ${error.message}`);
    }
  }

  let principal = null;
  let pairing = null;
  // The workspace a pairing code must come from: config.json's team (written with the tokens), else the token's own.
  let workspaceId = null;
  let workspaceEnterprise = null;
  function reload() {
    const principals = readJson(channelsDir, ["principals.json"]);
    const candidate = principals?.slack ?? null;
    principal = candidate && typeof candidate.teamId === "string" && typeof candidate.userId === "string" && typeof candidate.convId === "string" ? candidate : null;
    pairing = readJson(channelsDir, ["pairing.json"])?.slack ?? null;
    // config.json is otherwise the service's to act on (enabled, profile).
    const team = readJson(channelsDir, ["config.json"])?.surfaces?.slack?.team;
    workspaceId = typeof team?.id === "string" && team.id !== "" ? team.id : teamId;
    // Only an org-wide (Enterprise Grid) install lets the organization's other workspaces in (a member's
    // DM names their home workspace); a workspace install on Grid is that workspace alone.
    workspaceEnterprise = team?.id ? (team.enterpriseInstall === true && typeof team.enterpriseId === "string" && team.enterpriseId !== "" ? team.enterpriseId : null) : enterpriseInstall ? enterpriseId : null;
  }
  reload();

  journal = openJournal(channelsDir, "slack");
  /** The host's redact.json (a deleted Bot's messages), applied by this process: the journal's one writer. */
  function redactJournal() {
    try {
      journal?.redactPending();
    } catch (error) {
      note(`couldn't redact the journal: ${error.message}`);
    }
  }

  // sent.json: item ids posted in the last day → { at, ts }.
  const sent = new Map(Object.entries(readJson(channelsDir, [SENT_FILE])?.entries ?? {}));
  function recordSent(id, ts) {
    const cutoff = Date.now() - SENT_TTL_MS;
    sent.set(id, { at: Date.now(), ts: ts ?? null });
    for (const [key, value] of sent) if (!(value?.at > cutoff)) sent.delete(key);
    writeManaged(channelsDir, [SENT_FILE], `${JSON.stringify({ version: 1, entries: Object.fromEntries(sent) })}\n`, { mode: 0o600 });
  }

  /**
   * The sender's own organization (users.info `enterprise_user.enterprise_id`, cached an hour), asked
   * only on an org-wide install for a sender from another team; null when Slack won't say (no scope,
   * an error): that sender then counts as another workspace. Never the payload's `enterprise_id`: that
   * one is the installation's, so a Slack Connect DM from outside carries ours.
   */
  const senderOrgs = new Map();
  async function senderOrg(userId) {
    const known = senderOrgs.get(userId);
    if (known && Date.now() - known.at < 60 * 60_000) return known.enterpriseId;
    let enterpriseIdOf = null;
    try {
      const answer = await web.usersInfo({ user: userId });
      const value = answer?.user?.enterprise_user?.enterprise_id;
      enterpriseIdOf = typeof value === "string" && value !== "" ? value : null;
    } catch (error) {
      note(`users.info failed (${error.code ?? error.message}); the sender counts as another workspace`);
    }
    if (senderOrgs.size > 500) senderOrgs.clear();
    senderOrgs.set(userId, { enterpriseId: enterpriseIdOf, at: Date.now() });
    return enterpriseIdOf;
  }

  async function pairingAttempt(envelope) {
    const digits = kit.codeDigits(envelope.text);
    // Also while a candidate waits: a right code from another account then contests it (security review M2, R1).
    if (digits === null || pairing === null || (pairing.state !== "open" && pairing.state !== "candidate")) return null;
    if (!(Date.now() < Date.parse(pairing.expiresAt ?? ""))) return null;
    // A code from another workspace (a shared channel, Slack Connect) is never a pairing attempt: the
    // app hears that one came (never who, never the code), so a pairing that never matches isn't silent.
    const sender = { teamId: envelope.teamId, enterpriseId: null };
    if (workspaceId !== null && envelope.teamId !== workspaceId && workspaceEnterprise !== null) sender.enterpriseId = await senderOrg(envelope.userId);
    if (workspaceId === null || !kit.sameWorkspace(sender, { teamId: workspaceId, enterpriseId: workspaceEnterprise })) return { foreign: true };
    const expected = typeof pairing.codeHash === "string" ? pairing.codeHash : "";
    const actual = crypto.createHash("sha256").update(`${pairing.salt ?? ""}${digits}`).digest("hex");
    const codeOk = typeof pairing.salt === "string" && expected.length === actual.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
    return { codeOk, enterpriseId: sender.enterpriseId };
  }

  async function downloadFiles(envelope) {
    const files = [];
    for (const [index, file] of envelope.files.entries()) {
      if (file.error || typeof file.url !== "string") {
        files.push(file);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        files.push({ ...file, error: "too_large" });
        continue;
      }
      const dir = safeSegment(`${envelope.channel}-${envelope.ts}`, "message");
      const name = safeSegment(`${index + 1}-${file.name}`, `${index + 1}-file`);
      try {
        const bytes = await web.download(file.url, { maxBytes: MAX_FILE_BYTES });
        writeManaged(channelsDir, [INCOMING_DIR, dir, name], bytes, { mode: 0o600 });
        files.push({ ...file, size: bytes.length, path: `${INCOMING_DIR}/${dir}/${name}` });
      } catch (error) {
        note(`file ${file.id} not downloaded: ${error.message}`);
        files.push({ ...file, error: error?.code === "too_large" ? "too_large" : "download_failed" });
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

  /**
   * A DM, from the socket or a history page. Resolves once it is journaled (or found a duplicate).
   * Envelopes are handled at once (slack.mjs #deliver), and one may wait on Slack (who its sender is,
   * its files): its line is still written after the line of every DM that came before it, so the host
   * reads them in the order they came (a pairing code sent first is applied first; a person's
   * messages reach the Bot in their order).
   */
  const inflight = new Map();
  let lastLine = Promise.resolve();
  function handleMessage(envelope, source) {
    const key = envelope.eventKey;
    const hiddenKey = droppedKey(envelope);
    if (journal.seen(key, envelope.eventId) || journal.seen(hiddenKey, null)) {
      count("duplicates");
      return Promise.resolve(false);
    }
    if (inflight.has(key)) return inflight.get(key).then(() => false);
    const before = lastLine;
    let written;
    lastLine = new Promise((resolve) => {
      written = resolve;
    });
    const work = (async () => {
      const attempt = await pairingAttempt(envelope);
      let line;
      if (attempt?.foreign) {
        line = { kind: "foreign-code" };
      } else if (attempt !== null) {
        line = { kind: "pairing", pairing: { codeOk: attempt.codeOk, teamId: envelope.teamId, ...(attempt.enterpriseId ? { enterpriseId: attempt.enterpriseId } : {}), userId: envelope.userId, convId: envelope.channel } };
      } else if (kit.isOwner(envelope, principal)) {
        line = { kind: "owner", envelope: { ...envelope, files: await downloadFiles(envelope) } };
      } else {
        line = { kind: "dropped", eventType: "message.im" };
      }
      await before;
      const lineKey = line.kind === "dropped" || line.kind === "foreign-code" ? hiddenKey : key;
      append({ key: lineKey, eventId: envelope.eventId, kind: line.kind, source, ...line });
      journal.markSeen(lineKey, envelope.eventId);
      if (principal !== null && envelope.channel === principal.convId) journal.setCursors({ lastTs: envelope.ts, lastSeenAt: new Date().toISOString() });
      count(line.kind);
      if (line.kind === "owner" && faultArmed()) {
        writeManaged(channelsDir, [FAULT_MARKER], `${new Date().toISOString()}\n`, { mode: 0o600 });
        note("dev fault crash-before-ack: exiting after the journal write, before the ack");
        process.exit(EXIT_FAULT);
      }
      return true;
    })().finally(() => written());
    inflight.set(key, work);
    return work.finally(() => inflight.delete(key));
  }

  function onEcho(echo, source) {
    if (principal !== null && echo.channel === principal.convId && typeof echo.ts === "string") journal.setCursors({ lastTs: echo.ts });
    if (source !== "socket") return;
    // A post from before this gateway started proves nothing about a gateway running now.
    if (typeof echo.ts === "string" && Number(echo.ts.split(".")[0]) * 1000 < startedMs - 1000) return;
    for (const id of echo.blockIds) {
      const other = parseBlockIdTag(id);
      if (other === null || other.nonce === nonce) continue;
      if (!plausibleTag(other)) {
        note("a post's tag claims a time in the future; ignoring it");
        continue;
      }
      if (losesTo(self, other)) {
        standDown("nonce", "other-host", "Another OpenBots is connected to this Slack app from another computer. Use this computer in Settings to take over.");
      } else note("another gateway's post seen; it is younger (or took over earlier), so it stands down");
      return;
    }
  }

  function handleIgnored(eventType, eventId, source) {
    if (eventId !== null && journal.seen(null, eventId)) {
      count("duplicates");
      return;
    }
    append({ key: null, eventId, kind: "ignored", source, eventType });
    if (eventId !== null) journal.markSeen(null, eventId);
    count("ignored");
  }

  async function onEnvelope(message) {
    if (stopping) throw new Error("stopping");
    const payload = message.payload;
    if (message.type !== "events_api") {
      handleIgnored(kit.slackEventType(payload), null, "socket");
      return;
    }
    const eventId = typeof payload?.event_id === "string" ? payload.event_id : null;
    const result = kit.slackEnvelope(payload, { botUserId, botId });
    // Our own post anywhere but the principal's DM is no echo of ours: ignored, never read for tags.
    if (result.kind === "echo" && (principal === null || result.channel !== principal.convId)) return handleIgnored("bot_message", eventId, "socket");
    if (result.kind === "echo") return onEcho(result, "socket");
    if (result.kind === "ignored") return handleIgnored(result.eventType, eventId, "socket");
    await handleMessage(result.envelope, "socket");
  }

  // Gap-fill: after no link for longer than gapFillAfterMs, the DM's history since the last ts.
  let gapFilling = false;
  async function gapFill() {
    if (principal === null || gapFilling || stopping) return;
    const cursors = journal.cursors();
    const lastSeenMs = Date.parse(cursors.lastSeenAt ?? "");
    if (!Number.isFinite(lastSeenMs) || Date.now() - lastSeenMs <= gapFillAfterMs) return;
    gapFilling = true;
    const to = new Date().toISOString();
    const oldest = cursors.lastTs ?? `${Math.floor(lastSeenMs / 1000)}.000000`;
    try {
      const messages = [];
      let cursor;
      do {
        const page = await web.history({ channel: principal.convId, oldest, cursor });
        if (Array.isArray(page.messages)) messages.push(...page.messages);
        cursor = typeof page.response_metadata?.next_cursor === "string" && page.response_metadata.next_cursor !== "" ? page.response_metadata.next_cursor : undefined;
      } while (cursor !== undefined && messages.length < 1000 && !stopping);
      messages.sort((a, b) => compareTs(a?.ts ?? "0", b?.ts ?? "0"));
      let found = 0;
      for (const message of messages) {
        if (stopping) return;
        const result = kit.historyEnvelope(message, { teamId: principal.teamId, channel: principal.convId, botUserId, botId });
        if (result.kind === "echo") onEcho(result, "history");
        if (result.kind !== "message") continue;
        if (await handleMessage(result.envelope, "history")) found += 1;
      }
      append({ key: null, eventId: null, kind: "gap", source: "history", gap: { from: cursors.lastSeenAt, to, found } });
      journal.setCursors({ lastSeenAt: new Date().toISOString() });
      note(`gap-filled ${cursors.lastSeenAt} → ${to}: ${found} new`);
    } catch (error) {
      note(`gap-fill failed (${error.message}); trying again at the next connection`);
    } finally {
      gapFilling = false;
    }
  }

  // Sends: one at a time, the post floor between posts.
  const queue = [];
  let sending = false;
  let lastPostAt = 0;
  const reply = (message) => process.send?.({ type: "sent", ...message, ...(message.error ? { error: redactTokens(message.error) } : {}) });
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
  function tagBlocks(blocks) {
    let n = 0;
    return blocks.map((block) => ({ ...block, block_id: blockIdTag(self, ++n) }));
  }
  async function send(item) {
    const id = typeof item?.id === "string" ? item.id : null;
    if (id === null || !["post", "react", "unreact"].includes(item.op) || typeof item.channel !== "string") return reply({ id, ok: false, error: "bad_item", permanent: true });
    if (principal === null || item.channel !== principal.convId) return reply({ id, ok: false, error: "not_principal_channel", permanent: true });
    if (sent.has(id)) return reply({ id, ok: true, ts: sent.get(id)?.ts ?? undefined, duplicate: true });
    try {
      if (item.op === "post") {
        const wait = lastPostAt + postFloorMs - Date.now();
        if (wait > 0) await sleep(wait);
        const text = typeof item.text === "string" ? item.text : "";
        const blocks = tagBlocks(Array.isArray(item.blocks) && item.blocks.length > 0 ? item.blocks : [{ type: "markdown", text: text || " " }]);
        lastPostAt = Date.now();
        const posted = await web.postMessage({ channel: principal.convId, text, blocks });
        recordSent(id, posted.ts);
        // `postedAt`: when this post went out by the clock the floor counts on (what a test reads).
        return reply({ id, ok: true, ts: posted.ts, postedAt: lastPostAt });
      }
      if (typeof item.name !== "string" || typeof item.ts !== "string") return reply({ id, ok: false, error: "bad_item", permanent: true });
      try {
        if (item.op === "react") await web.reactionsAdd({ channel: principal.convId, name: item.name, timestamp: item.ts });
        else await web.reactionsRemove({ channel: principal.convId, name: item.name, timestamp: item.ts });
      } catch (error) {
        if (!(error instanceof SlackError && ["already_reacted", "no_reaction"].includes(error.code))) throw error;
      }
      recordSent(id, null);
      return reply({ id, ok: true });
    } catch (error) {
      if (error instanceof SlackError && error.code === "ratelimited") return reply({ id, ok: false, error: "ratelimited", retryAfterMs: error.retryAfterMs ?? 1000 });
      if (error instanceof SlackError) return reply({ id, ok: false, error: error.code, permanent: error.permanent === true });
      return reply({ id, ok: false, error: String(error?.message ?? error).slice(0, 200) });
    }
  }

  // The link.
  socket = new SocketModeClient({ web, testOrigin, onEnvelope });
  socket.on("note", note);
  socket.on("ready", ({ reconnected }) => {
    setStatus({ state: "running", detail: null });
    note(reconnected ? "reconnected" : "connected");
    void gapFill();
  });
  socket.on("down", () => {
    if (!stopping) setStatus({ state: "reconnecting", detail: "the Slack link closed" });
  });
  socket.on("fatal", (error) => {
    note(`Slack refused the link: ${error.message}`);
    setStatus({ state: "error", detail: error.code ?? "fatal" });
  });
  // lastSeenAt while a link is up: what the next gap is measured from.
  const beat = setInterval(() => {
    if (socket.live > 0 && !gapFilling && !stopping) {
      try {
        journal.setCursors({ lastSeenAt: new Date().toISOString() });
      } catch (error) {
        note(`could not save the cursors: ${error.message}`);
      }
    }
  }, Math.max(100, Math.min(Math.floor(gapFillAfterMs / 2), 30_000)));
  timers.add(beat);
  setStatus({ state: "connecting" });
  socket.start();
}

const isMain = typeof process.argv[1] === "string" && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  process.on("uncaughtException", (error) => note(`uncaught error (ignored): ${error?.stack ?? error}`));
  process.on("unhandledRejection", (error) => note(`unhandled rejection (ignored): ${error?.stack ?? error}`));
  const [first, second] = process.argv.slice(2);
  if (first === "--revoke" && typeof second === "string") await revokeMain(second);
  else if (typeof first === "string" && first !== "--revoke") await gatewayMain(first);
  else {
    note("usage: node gateway.mjs <gateway.json> | --revoke <gateway.json>");
    process.exit(2);
  }
}
