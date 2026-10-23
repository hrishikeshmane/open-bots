// Channels, the host (docs/hld/channels.md §3.2, §3.4–§3.6): the in-launcher consumer of the
// gateway's journal. It runs with the launcher's own guarded T3 session (limits/t3.mjs, the
// handoff worker's), never the gateway's, and it is the one writer of host.json, outbox.json,
// pairing.json's attempts, session.json and chats.json. The gateway (gateway.mjs, a child that
// holds only the platform tokens) and this host meet only through the journal files and IPC.
//
//   intake    journal lines after the host's cursor: `pairing` → the code attempt (pairing.mjs);
//             `dropped`/`ignored` → counted, nothing else (strangers get silence); `owner` → a
//             record, checked against the owner again, then: stale (older than 30 min when first
//             seen: waits for "go", one line names the offline window), held (the channel session
//             is off: one "Tap to continue" link), or queued; "go" releases the stale ones; a
//             card-shaped answer while a card is open is answered "answer it in the app" and
//             never delivered; an access change is answered "Change this in the app".
//   deliver   one delivery in flight per binding: the queued records of a burst (settled 1.5 s)
//             as ONE turn, into the Bot's one "Slack" chat (made through the session, never the
//             home chat: its session allows and edit grant must not carry over), only while that
//             chat is quiet (no steer, no interrupt), under the Bot's daily cap (channel turns are
//             automatic work: `automaticRuns`), on a model this computer runs, files copied into
//             the Bot's inbox/ first. The text is bot-kit's nonce-tagged owner frame; the message
//             id derives from the records' keys, so a replay after a crash upserts.
//   watch     the run: a card it raises pings the channel at once (with a deep link); one "Still
//             working" line at 2 min; at its end the final reply only (bot-kit `renderReply`) and
//             the ⏳ reaction removed.
//   outbox    every post persisted first (outbox.json), handed to the gateway, retried on
//             Retry-After, dropped after an hour.
// The ONLY T3 commands this file makes are `deliver` into the binding's chat and `launchThread`
// of that chat in the bound Bot's project (test/channels-routes.test.mjs proves it against a stub).
// It never answers a card, makes a rule or grant, touches a routine or a handoff.
import * as crypto from "node:crypto";

import * as Bots from "../control/bots.mjs";
import { readManaged } from "../control/fsguard.mjs";
import { loadScriptClient } from "../limits/kit.mjs";
import { modelBlocked } from "../limits/models.mjs";
import { isUnauthorized, watchFailureMatters } from "../serverGuard.mjs";
import { channelsDirOf, readChannelsConfig, readChannelsJson, removeChannelsEntry, writeChannelsJson } from "./config.mjs";
import { readJournal } from "./journal.mjs";
import { loadChannelsKit, loadDeliveryKit, loadNotifyKit } from "./kit.mjs";
import { applyPairingLine } from "./pairing.mjs";
import { isOwnerEnvelope, ownerOf, principalKeyOf } from "./principals.mjs";
import { mintLink, readSession, sessionFor, touchSession, writeSession } from "./session.mjs";

export const HOST_FILE = "host.json";
export const OUTBOX_FILE = "outbox.json";
export const CHATS_FILE = "chats.json";
/**
 * The owner's words behind every delivered message id, by chat (`{ chats: { <threadId>: { botId,
 * surface } }, messages: { <messageId>: { threadId, text, at } } }`): what the app's "via Slack"
 * bubbles show. Never pruned with the records and kept through a Disconnect: the chat outlives
 * both, and without it the bubbles would show the raw frame. Newest MAX_WORDS kept.
 */
export const WORDS_FILE = "words.json";
const MAX_WORDS = 20_000;
export const CHANNEL_CHAT_TITLE = "Slack";
const HOURGLASS = "hourglass_flowing_sand";
/** Records and deliveries kept this long after they finish. */
const KEEP_MS = 7 * 24 * 60 * 60_000;
/** An outbox item that couldn't be posted within this is dropped (Settings shows it). */
const OUTBOX_DROP_MS = 60 * 60_000;
/** How often the host looks while nothing is in flight, and while something is. */
export const IDLE_TICK_MS = 2_000;
export const BUSY_TICK_MS = 1_000;
/** While a Bot is at its cap, the limits are read again this often. */
const CAPPED_RECHECK_MS = 30_000;
/** A delivery T3 never started (no run for its message) is given up after this: failed, the next one goes. */
export const DELIVERING_DEADLINE_MS = 2 * 60_000;
/** A run that never ends is given up after this, so one stuck run can't hold every later message. */
export const RUN_DEADLINE_MS = 3 * 60 * 60_000;
/** A file the gateway downloaded: exactly `incoming/<dir>/<name>`, plain segments (never another file of channels/). */
const INCOMING_PATH = /^incoming\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** Card pings already posted (by the host or the notifier's sink), kept this long. */
const PINGED_KEEP_MS = 3 * 24 * 60 * 60_000;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1", "0.0.0.0"]);
/** An origin a phone can open (null for this computer's loopback address: useless in Slack). */
export function phoneOrigin(origin, { allowLoopback = false } = {}) {
  if (typeof origin !== "string" || origin === "") return null;
  try {
    const url = new URL(origin);
    if (!allowLoopback && (LOOPBACK_HOSTS.has(url.hostname) || url.hostname.endsWith(".localhost") || /^127\./.test(url.hostname))) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const nowIso = (ms) => new Date(ms).toISOString();
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
const ENDED = new Set(["completed", "failed", "cancelled", "interrupted", "rolled_back"]);

/** "run a command" from notify's needs-you words ("Wants to run a command"), for a reply's card line. */
const cardTitle = (detail) => detail.replace(/^Wants to /u, "").replace(/^\w/u, (first) => first.toLowerCase());

/** The Bots a channel may be bound to: a stored state with its project, home chat and identity. */
export function channelBots(paths) {
  return Bots.listBots(paths)
    .bots.filter((bot) => bot.state && typeof bot.state.projectId === "string" && typeof bot.state.homeThreadId === "string")
    .map((bot) => ({ botId: bot.botId, projectId: bot.state.projectId, homeThreadId: bot.state.homeThreadId, identity: Bots.botIdentityOf(bot.state), name: Bots.botDisplayName(paths, bot.botId) }))
    .filter((bot) => bot.identity !== null);
}

/** The empty host state. */
const EMPTY_HOST = () => ({ version: 1, cursors: { slack: 0 }, records: [], deliveries: [], counts: { dropped: 0, ignored: 0, delivered: 0 }, notices: {}, lastGap: null });

/**
 * The host. `session`: the launcher's cached T3 session (watchShell's bearer); `connect`: its
 * one-off sessions (limits/t3.mjs t3Connector) for making the channel chat; `limits`: the limits
 * service (`botStatus`); `send(item)`: hands an outbox item to the gateway (service.mjs; false
 * when none runs); `webOrigin()`: where links open (the remote web URL, else this computer's);
 * `remoteWeb()`: the remote web URL or null ("Read the rest" links only with remote access).
 * `saveToInbox(botId, name, bytes)` (control/files.mjs `uploadFile`: the inbox's guards and quota)
 * and `readModels()` (botsSettings `readBotsModels`) come from the supervisor, so nothing under
 * channels/ imports a module that reaches the rules store (the §4.1 import-graph test).
 */
export function createChannelsHost({
  paths,
  t3Url,
  session,
  connect,
  limits = null,
  send = () => false,
  webOrigin = () => null,
  remoteWeb = () => null,
  log = () => {},
  now = () => Date.now(),
  watch = null,
  timeZone = async () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  readModels = () => null,
  saveToInbox = () => {
    throw new Error("no inbox here");
  },
  surface = "slack",
  burstMs = null,
  /** A dev launcher's QA only (OPEN_BOTS_DEV_CHANNEL_LOOPBACK_LINKS): links to this computer's loopback web app. */
  allowLoopbackLinks = false,
  deliveringDeadlineMs = DELIVERING_DEADLINE_MS,
  runDeadlineMs = RUN_DEADLINE_MS,
}) {
  let stopping = false;
  let controller = null;
  let lookups = null;
  let timer = null;
  let ticking = null;
  let cappedUntil = 0;
  let queue = Promise.resolve();
  /** One step at a time: the host is its files' only writer. */
  const enqueue = (task) => {
    const result = queue.then(task, task);
    queue = result.catch(() => {});
    return result;
  };

  const readHost = () => {
    const stored = readChannelsJson(paths, [HOST_FILE]);
    return stored === null ? EMPTY_HOST() : { ...EMPTY_HOST(), ...stored, counts: { ...EMPTY_HOST().counts, ...(stored.counts ?? {}) } };
  };
  const writeHost = (state) => writeChannelsJson(paths, [HOST_FILE], state);
  const readOutbox = () => readChannelsJson(paths, [OUTBOX_FILE])?.items ?? [];
  const writeOutbox = (items) => writeChannelsJson(paths, [OUTBOX_FILE], { version: 1, items });
  const readChats = () => readChannelsJson(paths, [CHATS_FILE]) ?? {};
  const readWords = () => {
    const stored = readChannelsJson(paths, [WORDS_FILE]);
    return { version: 1, chats: stored?.chats ?? {}, messages: stored?.messages ?? {} };
  };
  function rememberWords(entry, text) {
    const words = readWords();
    words.chats[entry.threadId] = { botId: entry.botId, surface };
    words.messages[entry.messageId] = { threadId: entry.threadId, text, at: entry.createdAt };
    const ids = Object.keys(words.messages);
    if (ids.length > MAX_WORDS) for (const id of ids.slice(0, ids.length - MAX_WORDS)) delete words.messages[id];
    writeChannelsJson(paths, [WORDS_FILE], words);
  }
  /** Where links in Slack open: the remote web app; never this computer's loopback address (useless on a phone). */
  const linkOrigin = () => phoneOrigin(webOrigin(), { allowLoopback: allowLoopbackLinks })?.replace(/\/+$/, "") ?? null;
  /** The shell's chats (null until its snapshot): an archived or deleted chat isn't in it. */
  let shellThreads = null;

  // ---- the outbox ----------------------------------------------------------------------------

  /** Persists an item, then hands it to the gateway. Only ever to the owner's conversation. */
  function post(item) {
    const owner = ownerOf(paths, surface);
    if (owner === null || item.channel !== owner.convId) return null;
    const entry = { id: `ob_${crypto.randomBytes(8).toString("hex")}`, state: "pending", createdAt: nowIso(now()), nextAt: 0, attempts: 0, error: null, ...item };
    writeOutbox([...readOutbox().filter((old) => old.state === "pending" || now() - Date.parse(old.createdAt) < KEEP_MS), entry]);
    handOut(entry);
    return entry.id;
  }

  function handOut(entry) {
    try {
      const { state: _state, createdAt: _created, nextAt: _next, attempts: _attempts, error: _error, for: _for, ...item } = entry;
      send(item);
    } catch (error) {
      log(`channels: couldn't hand a post to the gateway: ${error?.message ?? error}`);
    }
  }

  const line = async (owner, text) => {
    const kit = await loadChannelsKit();
    return post({ op: "post", channel: owner.convId, text: kit.plainFallback(text), blocks: kit.slackLineBlocks(text, "ob") });
  };

  /** The gateway's answer for an item: sent, retried later, or dropped. */
  function onSent(message) {
    return enqueue(() => {
      const items = readOutbox();
      const index = items.findIndex((item) => item.id === message.id);
      if (index === -1) return;
      const item = items[index];
      if (message.ok) items[index] = { ...item, state: "sent", sentTs: message.ts ?? null, error: null };
      else if (message.permanent || now() - Date.parse(item.createdAt) > OUTBOX_DROP_MS) items[index] = { ...item, state: "dropped", error: String(message.error ?? "not posted") };
      else items[index] = { ...item, attempts: item.attempts + 1, nextAt: now() + Math.max(1_000, Number(message.retryAfterMs) || 5_000), error: String(message.error ?? "") };
      writeOutbox(items);
    });
  }

  /** The gateway (re)started: everything still pending goes again (its sent.json posts each once). */
  function onGatewayRunning() {
    return enqueue(() => {
      for (const item of readOutbox()) if (item.state === "pending") handOut(item);
    });
  }

  function resendDue() {
    const items = readOutbox();
    let changed = false;
    for (const [index, item] of items.entries()) {
      if (item.state !== "pending") continue;
      if (now() - Date.parse(item.createdAt) > OUTBOX_DROP_MS) {
        items[index] = { ...item, state: "dropped", error: item.error ?? "not posted within an hour" };
        changed = true;
      } else if (item.nextAt > 0 && item.nextAt <= now()) {
        items[index] = { ...item, nextAt: 0 };
        changed = true;
        handOut(item);
      }
    }
    if (changed) writeOutbox(items);
  }

  // ---- the binding and its chat ----------------------------------------------------------------

  /** The bound Bot (its stored state, name, identity), or null with why. */
  async function binding() {
    const config = (await readChannelsConfig(paths)).surfaces[surface];
    if (!config.enabled || config.botId === null) return { bot: null, config, problem: config.enabled ? "no Bot is chosen" : null };
    const bot = channelBots(paths).find((candidate) => candidate.botId === config.botId) ?? null;
    if (bot === null) return { bot: null, config, problem: "the Bot this DM talks to is gone" };
    if (config.botIdentity !== null && bot.identity !== config.botIdentity) return { bot: null, config, problem: "the Bot this DM talked to was deleted (a new one has its name)" };
    return { bot, config, problem: null };
  }

  /** The binding's chat id, made (in the Bot's project, on its home chat's model) when there is none or it's gone. */
  async function ensureChat(bot) {
    const chats = readChats();
    const known = chats[surface];
    const gone = shellThreads !== null && known && !shellThreads.has(known.threadId);
    if (gone) log(`channels: ${bot.botId}'s ${CHANNEL_CHAT_TITLE} chat was archived or deleted; making a new one`);
    if (!gone && known && known.botId === bot.botId && known.identity === bot.identity && typeof known.threadId === "string") {
      try {
        await lookups.projection(known.threadId);
        return known.threadId;
      } catch (error) {
        if (!/not found|no such|unknown thread|does not exist|no orchestration projection/i.test(String(error?.message ?? error))) throw error;
      }
    }
    const home = await lookups.threadChat(bot.homeThreadId);
    const model = home?.model ?? null;
    if (model === null || typeof model.instanceId !== "string") throw new Error(`no model for ${bot.botId}'s chat`);
    const threadId = await connect((t3) => t3.launchThread({ projectId: bot.projectId, title: CHANNEL_CHAT_TITLE, model: { instanceId: model.instanceId, model: model.model } }));
    writeChannelsJson(paths, [CHATS_FILE], { ...chats, [surface]: { botId: bot.botId, identity: bot.identity, threadId, projectId: bot.projectId, createdAt: nowIso(now()) } });
    log(`channels: made ${bot.botId}'s ${CHANNEL_CHAT_TITLE} chat (${threadId})`);
    return threadId;
  }

  // ---- intake ----------------------------------------------------------------------------------

  async function intake(state, kit, owner, config) {
    const lines = readJournal(channelsDirOf(paths), surface, { afterSeq: state.cursors[surface] ?? 0 });
    if (lines.length === 0) return false;
    const limits = config.session;
    let openCard = null;
    for (const entry of lines) {
      state.cursors[surface] = entry.seq;
      if (entry.kind === "dropped") state.counts.dropped += 1;
      else if (entry.kind === "ignored") state.counts.ignored += 1;
      else if (entry.kind === "gap") state.lastGap = entry.gap ? { ...entry.gap, seq: entry.seq } : null;
      else if (entry.kind === "pairing") {
        const phase = await applyPairingLine(paths, surface, entry, { teamId: config.team?.id ?? null, teamName: config.team?.name ?? null, nowMs: now() });
        log(`channels: a pairing code arrived (${phase})`);
      } else if (entry.kind === "owner") {
        if (state.records.some((record) => record.key === entry.key)) continue;
        const envelope = entry.envelope;
        // The gateway said owner; the host checks again (a re-pair since, a tombstoned identity).
        if (!isOwnerEnvelope(envelope, owner)) {
          state.counts.dropped += 1;
          continue;
        }
        const seenMs = Date.parse(entry.receivedAt) || now();
        const atMs = Date.parse(envelope.at) || seenMs;
        const record = { key: entry.key, seq: entry.seq, source: entry.source ?? "socket", ts: envelope.ts, channel: envelope.channel, text: String(envelope.text ?? ""), quoted: envelope.quoted ?? [], files: envelope.files ?? [], at: nowIso(atMs), seenAt: nowIso(seenMs), state: "queued", deliveryId: null };
        const sessionNow = await sessionFor(paths, surface, owner, limits, now());
        if (!sessionNow.armed) record.state = "held";
        else if (kit.isStale(atMs, seenMs)) record.state = "stale";
        else if (kit.isGo(record.text) && state.records.some((other) => other.state === "stale")) {
          record.state = "consumed";
          for (const other of state.records) if (other.state === "stale") other.state = "queued";
          touchSession(paths, surface, now());
        } else if (kit.asksForAccessChange(record.text)) {
          record.state = "consumed";
          await line(owner, kit.CHANNEL_LINES.accessChange);
        } else {
          openCard ??= await openCardIn(state);
          if (openCard !== null && kit.looksLikeCardAnswer(record.text, openCard.requestIds)) {
            record.state = "consumed";
            await line(owner, kit.CHANNEL_LINES.waitingInApp(openCard.botName));
          } else touchSession(paths, surface, now());
        }
        state.records.push(record);
      }
    }
    return true;
  }

  /** The binding's chat when a card waits in it: `{ requestIds, botName }`, else null. */
  async function openCardIn() {
    if (lookups === null) return null;
    const { bot } = await binding();
    const threadId = readChats()[surface]?.threadId;
    if (bot === null || typeof threadId !== "string") return null;
    try {
      const chat = await lookups.threadChat(threadId);
      const ids = [...chat.pending.approvals, ...chat.pending.questions].map((request) => request.requestId);
      return ids.length === 0 ? null : { requestIds: ids, botName: bot.name };
    } catch {
      return null;
    }
  }

  /** The once-only lines for held and stale records. */
  async function notices(state, kit, owner) {
    const held = state.records.filter((record) => record.state === "held");
    if (held.length > 0) {
      const session = readSession(paths, surface);
      const posted = Date.parse(session.linkPostedAt ?? "");
      if (!Number.isFinite(posted) || now() - posted > kit.LINK_TTL_MS) {
        const origin = linkOrigin();
        if (origin) {
          const link = await mintLink(paths, surface, owner, now());
          await line(owner, kit.CHANNEL_LINES.continue(`${origin}/channels/continue?s=${link}`));
        } else {
          // No link a phone could open (no remote access): Continue in Settings, once per link window.
          writeSession(paths, surface, { ...session, linkPostedAt: nowIso(now()) });
          await line(owner, kit.CHANNEL_LINES.continueNoLink);
        }
      }
    }
    // A gap-fill's messages are named together, once its `gap` line (written after them) is in.
    const gapDone = (record) => record.source !== "history" || (state.lastGap?.seq ?? 0) > record.seq;
    const stale = state.records.filter((record) => record.state === "stale" && !record.noticed);
    if (stale.length > 0 && stale.every(gapDone)) {
      const count = state.records.filter((record) => record.state === "stale").length;
      const gap = state.lastGap;
      const first = Math.min(...stale.map((record) => Date.parse(record.at)));
      await line(owner, kit.staleNotice({ count, fromMs: gap ? Date.parse(gap.from) : first, toMs: gap ? Date.parse(gap.to) : now(), timeZone: await timeZone() }));
      for (const record of stale) record.noticed = true;
    }
    // Queued too long (the Bot was busy or capped for 6 hours): one line, then they go.
    const expired = state.records.filter((record) => record.state === "queued" && now() - Date.parse(record.seenAt) > kit.QUEUE_EXPIRY_MS);
    if (expired.length > 0) {
      for (const record of expired) record.state = "expired";
      await line(owner, kit.CHANNEL_LINES.expired);
    }
  }

  // ---- deliver ---------------------------------------------------------------------------------

  /** The inbox paths of a record's files (copied from incoming/, then removed there). */
  function copyFiles(bot, record) {
    const saved = [];
    const day = record.at.slice(0, 10).replace(/-/g, "");
    for (const file of record.files) {
      if (typeof file.path !== "string" || file.error) continue;
      if (!INCOMING_PATH.test(file.path)) {
        log(`channels: refused a file path outside incoming/ (${JSON.stringify(file.path).slice(0, 80)})`);
        continue;
      }
      const segments = file.path.split("/");
      try {
        const bytes = readManaged(channelsDirOf(paths), segments, { maxBytes: 25 * 1024 * 1024 });
        if (bytes !== null) saved.push(saveToInbox(bot.botId, `from-slack-${day}-${file.name ?? "file"}`, bytes).path);
      } catch (error) {
        log(`channels: a file from Slack couldn't be saved to ${bot.botId}'s inbox: ${error?.message ?? error}`);
      }
      try {
        removeChannelsEntry(paths, segments.slice(0, 2), { recursive: true });
      } catch {
        // already gone
      }
    }
    return saved;
  }

  async function deliverQueued(state, kit, owner, bound) {
    const delivery = await loadDeliveryKit();
    const inflight = state.deliveries.find((candidate) => candidate.state === "delivering" || candidate.state === "started");
    if (inflight) return track(state, kit, owner, bound, inflight, delivery);
    const queued = state.records.filter((record) => record.state === "queued");
    if (queued.length === 0) return;
    const settle = burstMs ?? kit.BURST_SETTLE_MS;
    if (now() - Math.max(...queued.map((record) => Date.parse(record.seenAt))) < settle) return;
    const { bot } = bound;
    if (now() < cappedUntil) return;
    if (limits !== null) {
      try {
        const status = await limits.botStatus(bot.botId);
        const over = status.today.automaticRuns >= status.limits.runsPerDay;
        if (over || status.pause !== null) {
          cappedUntil = now() + CAPPED_RECHECK_MS;
          const day = nowIso(now()).slice(0, 10);
          // One cap for all automatic work: say which way it was met (Slack's turns, the Bot's other work, a pause).
          const mine = state.deliveries.filter((entry) => entry.botId === bot.botId && (entry.startedAt ?? "").startsWith(day)).length;
          const why = !over ? "paused" : mine * 2 >= status.today.automaticRuns ? "slack" : "other";
          if (state.notices.capDay !== `${day}:${why}`) {
            state.notices.capDay = `${day}:${why}`;
            await line(owner, why === "paused" ? kit.CHANNEL_LINES.paused(bot.name) : why === "slack" ? kit.CHANNEL_LINES.capBySlack(bot.name) : kit.CHANNEL_LINES.capByOther(bot.name));
          }
          return;
        }
      } catch (error) {
        log(`channels: couldn't read ${bot.botId}'s cap (${error?.message ?? error}); waiting`);
        return;
      }
    }
    const threadId = await ensureChat(bot);
    const chat = await lookups.threadChat(threadId);
    if (modelBlocked(chat?.model ?? null, readModels())) {
      if (state.notices.noModel !== chat?.model?.model) {
        state.notices.noModel = chat?.model?.model ?? "?";
        await line(owner, kit.CHANNEL_LINES.noModel(bot.name));
      }
      return;
    }
    // Busy (a run, a queued run, background work): no steer, no interrupt; at idle as one delivery.
    if (delivery.deliveryReadiness(await lookups.projection(threadId)).kind !== "ready") return;
    // At most MAX_TURN_CHARS in one turn (each message capped at MAX_MESSAGE_CHARS in the frame): the rest goes next turn.
    let budget = kit.MAX_TURN_CHARS;
    const turn = [];
    for (const record of queued) {
      const cost = kit.messageCost({ text: record.text, quoted: record.quoted, files: [] });
      if (turn.length > 0 && cost > budget) break;
      turn.push(record);
      budget -= cost;
    }
    queued.length = 0;
    queued.push(...turn);
    const keys = queued.map((record) => record.key);
    const id = `chd_${sha(keys.join("\n")).slice(0, 20)}`;
    const files = new Map(queued.map((record) => [record.key, copyFiles(bot, record)]));
    const zone = await timeZone();
    const text = kit.channelFrame({
      nonce: crypto.randomBytes(4).toString("hex"),
      surface: "Slack",
      at: kit.zonedIso(Date.parse(queued[0].at), zone),
      messages: queued.map((record) => ({ text: record.text, quoted: record.quoted, files: files.get(record.key) ?? [] })),
    });
    const entry = { id, keys, botId: bot.botId, identity: bot.identity, threadId, messageId: id, state: "delivering", createdAt: nowIso(now()), runId: null, startedAt: null, endedAt: null, stillWorking: false, pinged: [], text, reactTs: queued.at(-1).ts };
    for (const record of queued) {
      record.state = "delivering";
      record.deliveryId = id;
    }
    state.deliveries.push(entry);
    rememberWords(entry, queued.map((record) => record.text).filter((text) => text.trim() !== "").join("\n\n"));
    // Persisted before the effect: a crash from here on re-delivers the same message id (T3 upserts it).
    writeHost(state);
    post({ op: "react", channel: owner.convId, ts: entry.reactTs, name: HOURGLASS });
    await sendDelivery(entry);
  }

  async function sendDelivery(entry) {
    try {
      await lookups.deliver({ threadId: entry.threadId, messageId: entry.messageId, commandId: `${entry.messageId}:start`, text: entry.text, mode: "start" });
      log(`channels: delivered ${entry.keys.length} message(s) into ${entry.botId}'s ${CHANNEL_CHAT_TITLE} chat`);
    } catch (error) {
      log(`channels: the server refused a delivery into ${entry.threadId} (${error?.message ?? error}); trying again`);
    }
  }

  /** Gives a delivery up: failed, one line, the ⏳ off; the next queued messages go (a new chat when this one is gone). */
  async function giveUp(state, kit, owner, entry, why) {
    log(`channels: gave up a delivery into ${entry.threadId} (${why})`);
    entry.state = "failed";
    entry.endedAt = nowIso(now());
    for (const record of state.records) if (record.deliveryId === entry.id) record.state = "failed";
    await line(owner, kit.CHANNEL_LINES.failed);
    post({ op: "unreact", channel: owner.convId, ts: entry.reactTs, name: HOURGLASS });
  }

  const notFound = (error) => /not found|no such|unknown thread|does not exist|no orchestration projection/i.test(String(error?.message ?? error));

  /** A delivery's run: started, its cards pinged, "Still working", its final reply; or given up at its deadline. */
  async function track(state, kit, owner, bound, entry, delivery) {
    let projection;
    try {
      projection = await lookups.projection(entry.threadId);
    } catch (error) {
      // The chat is gone (deleted): this delivery fails; ensureChat makes a new chat for the next one.
      if (notFound(error)) return giveUp(state, kit, owner, entry, "its chat is gone");
      return;
    }
    const run = delivery.runOfMessage(projection, entry.messageId);
    if (entry.state === "delivering") {
      if (run === null) {
        if (now() - Date.parse(entry.createdAt) > deliveringDeadlineMs) return giveUp(state, kit, owner, entry, "it never started");
        // Not there yet: the deliver may have been lost (a crash, a refusal). Same ids again after 5 s.
        if (now() - Date.parse(entry.createdAt) > 5_000 && now() - (entry.retriedAt ?? 0) > 5_000) {
          entry.retriedAt = now();
          await sendDelivery(entry);
        }
        return;
      }
      entry.state = "started";
      entry.runId = run.id;
      entry.startedAt = nowIso(now());
      state.counts.delivered += 1;
      for (const record of state.records) if (record.deliveryId === entry.id) record.state = "started";
    }
    const chat = await lookups.threadChat(entry.threadId);
    const current = chat.runs.find((candidate) => candidate.id === entry.runId) ?? null;
    const origin = linkOrigin();
    const notify = await loadNotifyKit();
    // A card this run raised: the channel hears at once, always (the owner asked from here), once per card
    // whoever pings first (this host or the notifier's sink): never what it says, only what kind of thing.
    for (const request of [...chat.pending.approvals, ...chat.pending.questions]) {
      if (request.runId !== entry.runId || entry.pinged.includes(request.requestId)) continue;
      entry.pinged.push(request.requestId);
      if (claimPings(state, [request.requestId]).length === 0) continue;
      const link = origin ? `${origin}/bots/${encodeURIComponent(bound.bot.botId)}/chats/${encodeURIComponent(entry.threadId)}?card=${encodeURIComponent(request.requestId)}` : null;
      const kind = "requestKind" in request ? request.requestKind : "user-input";
      const privacy = bound.config.notify.privacy;
      // Title-only never reads the card at all (as the notifier does).
      const preview = privacy === "title-only" ? null : await lookups.pendingPreview(entry.threadId, request.requestId).catch(() => null);
      await line(owner, kit.cardPing({ botName: bound.bot.name, privacy, summary: notify.needsYouDetail(kind, preview), link }));
    }
    if (current === null || !ENDED.has(current.status)) {
      if (entry.startedAt && now() - Date.parse(entry.startedAt) > runDeadlineMs) return giveUp(state, kit, owner, entry, "its run never ended");
      if (!entry.stillWorking && entry.startedAt && now() - Date.parse(entry.startedAt) > kit.STILL_WORKING_MS) {
        entry.stillWorking = true;
        await line(owner, kit.CHANNEL_LINES.stillWorking);
      }
      return;
    }
    // The run ended: the final reply only. A card is "declined" by its decision, never by how it closed.
    const reply = chat.items.findLast((item) => item.kind === "assistant" && item.runId === entry.runId && !item.streaming) ?? null;
    const declined = chat.requests.filter((request) => entry.pinged.includes(request.id) && /^(decline|deny)/i.test(String(request.decision ?? "")));
    const cards = declined.map((request) => ({ title: cardTitle(notify.needsYouDetail(request.kind, null)), state: "declined" }));
    const remote = phoneOrigin(remoteWeb());
    const link = remote ? `${remote}/bots/${encodeURIComponent(bound.bot.botId)}/chats/${encodeURIComponent(entry.threadId)}` : null;
    const completed = current.status === "completed";
    if (completed || (reply !== null && reply.text.trim() !== "")) {
      const rendered = kit.renderReply(reply?.text ?? "NO_REPLY", { botName: bound.bot.name, disclaimer: bound.config.disclaimer || bound.config.profile === "locked-down", cards, link, failed: !completed });
      if (!rendered.skip) post({ op: "post", channel: owner.convId, text: kit.plainFallback(rendered.text), blocks: kit.slackReplyBlocks(rendered, "ob") });
    } else {
      await line(owner, kit.CHANNEL_LINES.failed);
    }
    post({ op: "unreact", channel: owner.convId, ts: entry.reactTs, name: HOURGLASS });
    entry.state = completed ? "replied" : "failed";
    entry.endedAt = nowIso(now());
    for (const record of state.records) if (record.deliveryId === entry.id) record.state = entry.state;
  }

  /** Of `ids`, those no ping has named yet (now claimed): one ping per card, the host's or the notifier's. */
  function claimPings(state, ids) {
    state.pinged ??= {};
    for (const [id, at] of Object.entries(state.pinged)) if (now() - at > PINGED_KEEP_MS) delete state.pinged[id];
    const fresh = ids.filter((id) => typeof id === "string" && id !== "" && state.pinged[id] === undefined);
    for (const id of fresh) state.pinged[id] = now();
    return fresh;
  }

  // ---- the loop --------------------------------------------------------------------------------

  async function tickOnce() {
    const kit = await loadChannelsKit();
    const state = readHost();
    const owner = ownerOf(paths, surface);
    const config = (await readChannelsConfig(paths)).surfaces[surface];
    const before = JSON.stringify(state);
    await intake(state, kit, owner, config);
    resendDue();
    if (owner !== null && config.enabled) {
      const bound = await binding();
      await notices(state, kit, owner);
      if (bound.bot !== null && lookups !== null) {
        try {
          await deliverQueued(state, kit, owner, bound);
        } catch (error) {
          log(`channels: delivery step failed: ${error?.message ?? error}`);
        }
      }
    }
    // Finished records and deliveries go after a week.
    const horizon = now() - KEEP_MS;
    state.records = state.records.filter((record) => !["replied", "failed", "consumed", "expired", "dropped", "discarded"].includes(record.state) || Date.parse(record.seenAt) > horizon);
    state.deliveries = state.deliveries.filter((entry) => entry.endedAt === null || Date.parse(entry.endedAt) > horizon);
    if (JSON.stringify(state) !== before) writeHost(state);
    return state;
  }

  const tick = () => enqueue(tickOnce);

  function schedule() {
    if (stopping) return;
    const busy = (() => {
      try {
        const state = readHost();
        return state.deliveries.some((entry) => entry.state === "delivering" || entry.state === "started") || state.records.some((record) => record.state === "queued");
      } catch {
        return false;
      }
    })();
    timer = setTimeout(async () => {
      try {
        ticking = tick();
        await ticking;
      } catch (error) {
        log(`channels: host tick failed: ${error?.message ?? error}`);
      }
      schedule();
    }, busy ? BUSY_TICK_MS : IDLE_TICK_MS);
    timer.unref?.();
  }

  async function run() {
    const watchShell = watch ?? (await loadScriptClient()).watchShell;
    let backoff = 1000;
    let failures = 0;
    while (!stopping) {
      controller = new AbortController();
      try {
        await watchShell({ url: t3Url, token: session.token() }, {
          signal: controller.signal,
          onOpen: (open) => {
            lookups = open;
            backoff = 1000;
            failures = 0;
          },
          onItem: (item) => {
            if (item.kind === "snapshot") shellThreads = new Set(item.threads.filter((thread) => !thread.archivedAt).map((thread) => thread.id));
            else if (shellThreads !== null && item.kind === "thread") {
              if (item.thread.archivedAt) shellThreads.delete(item.thread.id);
              else shellThreads.add(item.thread.id);
            } else if (shellThreads !== null && item.kind === "thread-removed") shellThreads.delete(item.threadId);
          },
        });
      } catch (error) {
        if (stopping) break;
        if (isUnauthorized(error)) session.invalidate?.();
        failures += 1;
        if (watchFailureMatters(error, failures)) log(`channels: shell watch failed: ${error?.message ?? error}`);
      } finally {
        lookups = null;
        shellThreads = null;
      }
      if (stopping) break;
      await new Promise((resolve) => setTimeout(resolve, backoff).unref?.());
      backoff = Math.min(backoff * 2, 30_000);
    }
  }

  // ---- for the routes, the service and the limits worker -------------------------------------

  /** The channel turns of a Bot (automatic work, the 48/day): `[{ key, runId, at }]`. */
  async function automaticRuns(botId) {
    return readHost().deliveries.filter((entry) => entry.botId === botId && entry.runId && entry.startedAt).map((entry) => ({ key: `channel:${entry.id}`, runId: entry.runId, at: entry.startedAt }));
  }

  /** The channel chats (every run in one is channel-class: no saved rule, no session allow, no edit grant). */
  function channelChats() {
    const chats = readChats();
    return Object.entries(chats).filter(([, chat]) => typeof chat?.threadId === "string").map(([name, chat]) => ({ surface: name, botId: chat.botId, threadId: chat.threadId }));
  }

  /** Every chat that ever held a delivery (the current one first): bot-web's "via Slack" knows them all. */
  function allChannelChats() {
    const out = channelChats();
    for (const [threadId, chat] of Object.entries(readWords().chats)) if (!out.some((entry) => entry.threadId === threadId)) out.push({ surface: chat.surface ?? surface, botId: chat.botId, threadId });
    return out;
  }

  /** A Bot's channel chats' delivered message ids → the owner's own words (the "via Slack" bubbles; words.json, durable). */
  function messages(botId) {
    const chat = readChats()[surface];
    const words = readWords();
    const chats = new Set(Object.entries(words.chats).filter(([, entry]) => entry.botId === botId).map(([threadId]) => threadId));
    if (chat && chat.botId === botId) chats.add(chat.threadId);
    const out = Object.entries(words.messages).filter(([, entry]) => chats.has(entry.threadId)).map(([messageId, entry]) => ({ messageId, threadId: entry.threadId, text: entry.text, at: entry.at }));
    return { threadId: chat && chat.botId === botId ? chat.threadId : null, threadIds: [...chats], messages: out };
  }

  /** The held messages, oldest first (the continue page lists them before Send or Discard). */
  function held() {
    return readHost().records.filter((record) => record.state === "held").map((record) => ({ key: record.key, text: record.text, at: record.at, files: record.files.filter((file) => !file.error).map((file) => file.name ?? "file") }));
  }

  /**
   * Re-arming, with the owner's choice for what waited (they saw the list): `send` releases it
   * (subject to the stale gate), `discard` drops it. Nothing held ever runs unseen. `{ released, discarded }`.
   */
  function release(choice) {
    return enqueue(async () => {
      const kit = await loadChannelsKit();
      const state = readHost();
      let released = 0;
      let discarded = 0;
      for (const record of state.records) {
        if (record.state !== "held") continue;
        if (choice !== "send") {
          record.state = "discarded";
          discarded += 1;
        } else if (kit.isStale(Date.parse(record.at), now())) record.state = "stale";
        else {
          record.state = "queued";
          released += 1;
        }
      }
      writeHost(state);
      return { released, discarded };
    });
  }

  /** One line OpenBots posts to the owner (a test message, "Paired", a notification). */
  function postLine(text) {
    return enqueue(async () => {
      const owner = ownerOf(paths, surface);
      if (owner === null) return null;
      return line(owner, text);
    });
  }

  /** What Settings shows: counts, held, the last reply. */
  function status() {
    const state = readHost();
    const day = new Date(now()).toISOString().slice(0, 10);
    return {
      connected: lookups !== null,
      held: state.records.filter((record) => record.state === "held").length,
      stale: state.records.filter((record) => record.state === "stale").length,
      queued: state.records.filter((record) => record.state === "queued").length,
      counts: { dropped: state.counts.dropped, delivered: state.counts.delivered, queued: state.records.filter((record) => record.state === "queued").length, consumed: state.records.filter((record) => record.state === "consumed").length, repliedToday: state.deliveries.filter((entry) => entry.state === "replied" && (entry.endedAt ?? "").startsWith(day)).length },
      dropped: readOutbox().filter((item) => item.state === "dropped").length,
    };
  }

  /** Disconnect: the host's files go (the journal and the gateway's are the service's to remove). */
  function wipe() {
    return enqueue(() => {
      const wiped = [];
      for (const file of [HOST_FILE, OUTBOX_FILE, "session.json"]) if (removeChannelsEntry(paths, [file])) wiped.push(file);
      return wiped;
    });
  }

  return {
    start() {
      stopping = false;
      void run();
      schedule();
    },
    stop() {
      stopping = true;
      controller?.abort();
      if (timer) clearTimeout(timer);
    },
    tick,
    nudge: () => void tick().catch((error) => log(`channels: host tick failed: ${error?.message ?? error}`)),
    onSent,
    onGatewayRunning,
    automaticRuns,
    channelChats,
    allChannelChats,
    messages,
    held,
    release,
    /** The notifier's sink: of these card ids, those no ping named yet (claimed now). */
    claimPings: (ids) =>
      enqueue(() => {
        const state = readHost();
        const fresh = claimPings(state, ids);
        if (fresh.length > 0) writeHost(state);
        return fresh;
      }),
    postLine,
    status,
    wipe,
    /** For tests: the principal key the host would deliver for. */
    principalKey: () => principalKeyOf(ownerOf(paths, surface)),
  };
}
