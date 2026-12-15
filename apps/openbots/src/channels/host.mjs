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
//             the ⏳ reaction removed. A pinged card that stops waiting (answered, or left
//             open by the run's end: research 28's `stale-request`) gets one short line (`cardClosed`,
//             also the notifier's for the cards its sink pinged here), never a second ping.
//   outbox    every post persisted first (outbox.json), handed to the gateway, retried on
//             Retry-After, dropped after an hour.
//   router    `switch to <name>` / `/bot <name>` moves this surface's pointer among the Bots
//             the owner made reachable in the app (config `reachable`, plus the bound Bot); `/bot`
//             alone lists them; one line confirms. Each message is delivered to the Bot that was
//             current when it arrived, each Bot in its own channel chat; replies carry the Bot's
//             name while more than one is reachable. With nothing reachable but the bound Bot (and
//             no switch ever sent) it is the one-bound-Bot path.
// One host per surface (service.mjs): Slack's files keep their plain names, another surface's are its own
// (`host-telegram.json`, `outbox-telegram.json`: journal.mjs `surfaceFile`); chats.json and
// words.json are shared, each entry naming its surface.
// The ONLY T3 commands this file makes are `deliver` into the binding's chat and `launchThread`
// of that chat in the bound Bot's project (test/channels-routes.test.mjs proves it against a stub).
// It never answers a card, makes a rule or grant, touches a routine or a handoff.
import * as crypto from "node:crypto";

import * as Bots from "../control/bots.mjs";
import { readManaged, writeManaged } from "../control/fsguard.mjs";
import { sniffMime } from "../control/sniff.mjs";
import { modelChoiceOf } from "../limits/models.mjs";
import { loadScriptClient } from "../limits/kit.mjs";
import { modelBlocked } from "../limits/models.mjs";
import { isUnauthorized, watchFailureMatters } from "../serverGuard.mjs";
import { channelsDirOf, orgWideEnterprise, readChannelsConfig, readChannelsJson, removeChannelsEntry, removeSurfaceEntry, SURFACE_NAMES, writeChannelsJson } from "./config.mjs";
import { MAX_FILE_BYTES } from "./egress.mjs";
import { applyRedaction, readJournal, requestRedaction, surfaceFile } from "./journal.mjs";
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
/** The chats.json key of a Bot's chat on a surface: the plain `<surface>` for the first, `<surface>:<botId>` for the router's others. */
export const chatKeyOf = (surface, botId) => `${surface}:${botId}`;
const HOURGLASS = "hourglass_flowing_sand";
/** Records and deliveries kept this long after they finish. */
const KEEP_MS = 7 * 24 * 60 * 60_000;
/**
 * The most a host, outbox or words file is written with: three quarters of what its reader takes
 * (config.mjs MAX_FILE, 1 MB), so a write never leaves a file the next read refuses. Past it the
 * oldest finished entries go first (the soak: at about 1.4 KB a message, host.json passes 1 MB
 * within the week's keep at about 100 messages a day, and every tick after that failed).
 */
export const FILE_BUDGET_BYTES = 768 * 1024;
/** A record in one of these states is done with (the week's prune and the budget take only these). */
const FINISHED_RECORD_STATES = ["replied", "failed", "consumed", "expired", "dropped", "discarded"];

/**
 * `entries` without their oldest `removable` ones, until the file they are part of (`fileBytes`
 * long now, pretty-printed) fits `budget`. An entry is counted at its own pretty length, less than
 * its nested length in the file, so a little more than needed goes, never less.
 */
export function trimToBudget(entries, removable, fileBytes, budget) {
  let over = fileBytes - budget;
  if (over <= 0) return entries;
  const drop = new Set();
  for (const entry of entries) {
    if (over <= 0) break;
    if (!removable(entry)) continue;
    drop.add(entry);
    over -= JSON.stringify(entry, null, 2).length;
  }
  return entries.filter((entry) => !drop.has(entry));
}

/** A value's pretty-printed length (writeChannelsJson's), read only when its compact one could pass `budget`. */
const prettyBytes = (value, compactLength, budget) => (compactLength * 4 <= budget ? compactLength : JSON.stringify(value, null, 2).length);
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
/** Files out: at most this many documents with one reply. */
export const MAX_DOCUMENTS = 3;
/** A file the gateway downloaded: exactly `incoming/<dir>/<name>`, plain segments (never another file of channels/). */
/** What a held file's type is read from (sniff.mjs looks at no more). */
const SNIFF_HEAD = 64 * 1024;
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

const boundable = (bot) => bot.state && typeof bot.state.projectId === "string" && typeof bot.state.homeThreadId === "string";
const channelBot = (paths, bot) => ({ botId: bot.botId, projectId: bot.state.projectId, homeThreadId: bot.state.homeThreadId, identity: Bots.botIdentityOf(bot.state), name: Bots.botDisplayName(paths, bot.botId) });

/** The Bots a channel may be bound to: a stored state with its project, home chat and identity. */
export function channelBots(paths) {
  return Bots.listBots(paths)
    .bots.filter(boundable)
    .map((bot) => channelBot(paths, bot))
    .filter((bot) => bot.identity !== null);
}

const NAMES_PER_TURN = 8;
/**
 * `channelBots`, giving the launcher's one thread back after the Bot list and after every few
 * names (each is a guarded read of a bot.json): what Settings shows, read whenever channels change.
 */
export async function channelBotsInTurns(paths) {
  const listed = (await Bots.listBotsInTurns(paths)).bots.filter(boundable);
  const bots = [];
  for (const [index, bot] of listed.entries()) {
    if (index % NAMES_PER_TURN === 0) await new Promise((resolve) => setImmediate(resolve));
    bots.push(channelBot(paths, bot));
  }
  return bots.filter((bot) => bot.identity !== null);
}

/** Whether a reachable entry still names the Bot the owner added (its identity then; an entry saved without one holds no Bot). */
export const reachableHolds = (config, bot) => typeof config.reachableIdentity?.[bot.botId] === "string" && config.reachableIdentity[bot.botId] === bot.identity;

/** Removes a deleted Bot's channel chat binding and the owner's words in its chats; what went: `{ chats, messages }`. */
export function forgetChannelBot(paths, botId) {
  const removed = { chats: 0, messages: 0 };
  const chats = readChannelsJson(paths, [CHATS_FILE]);
  if (chats !== null && typeof chats === "object") {
    const kept = Object.fromEntries(Object.entries(chats).filter(([, chat]) => chat?.botId !== botId));
    removed.chats = Object.keys(chats).length - Object.keys(kept).length;
    if (removed.chats > 0) writeChannelsJson(paths, [CHATS_FILE], kept);
  }
  const words = readChannelsJson(paths, [WORDS_FILE]);
  if (words !== null && typeof words === "object") {
    const gone = new Set(Object.entries(words.chats ?? {}).filter(([, chat]) => chat?.botId === botId).map(([threadId]) => threadId));
    if (gone.size > 0) {
      const messages = Object.fromEntries(Object.entries(words.messages ?? {}).filter(([, entry]) => !gone.has(entry?.threadId)));
      removed.messages = Object.keys(words.messages ?? {}).length - Object.keys(messages).length;
      writeChannelsJson(paths, [WORDS_FILE], { version: 1, chats: Object.fromEntries(Object.entries(words.chats).filter(([threadId]) => !gone.has(threadId))), messages });
    }
  }
  return removed;
}

/** The empty host state (`active`: the router's pointer, null = the bound Bot). */
const EMPTY_HOST = (surface = "slack") => ({ version: 1, cursors: { [surface]: 0 }, records: [], deliveries: [], counts: { dropped: 0, ignored: 0, delivered: 0 }, notices: {}, lastGap: null, active: null });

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
  /** `(botId, segments)` → `{ bytes, name }` of a file in the Bot's out/ (control/files.mjs `readOutFile`, from the supervisor). */
  readOut = () => {
    throw new Error("no out/ here");
  },
  surface = "slack",
  burstMs = null,
  /** A dev launcher's QA only (OPEN_BOTS_DEV_CHANNEL_LOOPBACK_LINKS): links to this computer's loopback web app. */
  allowLoopbackLinks = false,
  deliveringDeadlineMs = DELIVERING_DEADLINE_MS,
  runDeadlineMs = RUN_DEADLINE_MS,
  /** Applies redact.json: the gateway when one runs (the journal's writer; service.mjs), else here. */
  redactJournal = () => applyRedaction(channelsDirOf(paths), surface),
  /** Every surface's channel turns for a Bot (the hub's `automaticRuns`): the cap line counts them all. */
  allChannelRuns = null,
  /** The most each of its files is written with (FILE_BUDGET_BYTES; smaller in tests). */
  fileBudgetBytes = FILE_BUDGET_BYTES,
  /**
   * `(botId, threadId, runId)` → the cards the launcher declined while nobody was there (control/awayDecline.mjs
   * `awayDeclinesOf`, from the supervisor: read only, so nothing here reaches the rules store): the reply names them.
   */
  awayDeclines = () => [],
  /** Who closed a card (control/closers.mjs `closerOf`, from the supervisor: read only), or null. */
  closerOf = () => null,
}) {
  let stopping = false;
  let controller = null;
  let lookups = null;
  let timer = null;
  let ticking = null;
  /** botId → when its cap is read again. */
  const cappedUntil = new Map();
  let queue = Promise.resolve();
  const surfaceName = SURFACE_NAMES[surface] ?? surface;
  const hostFile = surfaceFile(HOST_FILE, surface);
  const outboxFile = surfaceFile(OUTBOX_FILE, surface);
  /** One step at a time: the host is its files' only writer. */
  const enqueue = (task) => {
    const result = queue.then(task, task);
    queue = result.catch(() => {});
    return result;
  };

  const readHost = () => {
    const stored = readChannelsJson(paths, [hostFile]);
    return stored === null ? EMPTY_HOST(surface) : { ...EMPTY_HOST(surface), ...stored, counts: { ...EMPTY_HOST(surface).counts, ...(stored.counts ?? {}) } };
  };
  const writeHost = (state) => writeChannelsJson(paths, [hostFile], state);
  const readOutbox = () => readChannelsJson(paths, [outboxFile])?.items ?? [];
  // What was posted (or dropped) goes first when the outbox outgrows its budget; a pending post never does.
  const writeOutbox = (items) => {
    const whole = { version: 1, items };
    const compact = JSON.stringify(whole).length;
    writeChannelsJson(paths, [outboxFile], { version: 1, items: trimToBudget(items, (item) => item.state !== "pending", prettyBytes(whole, compact, fileBudgetBytes), fileBudgetBytes) });
  };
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
    // And no more than the file's budget: the oldest words go first (their bubbles show the frame, as past MAX_WORDS).
    const bytes = prettyBytes(words, JSON.stringify(words).length, fileBudgetBytes);
    if (bytes > fileBudgetBytes) words.messages = Object.fromEntries(trimToBudget(Object.entries(words.messages), () => true, bytes, fileBudgetBytes));
    writeChannelsJson(paths, [WORDS_FILE], words);
  }
  /** Where links in Slack open: the remote web app; never this computer's loopback address (useless on a phone). */
  const linkOrigin = () => phoneOrigin(webOrigin(), { allowLoopback: allowLoopbackLinks })?.replace(/\/+$/, "") ?? null;
  /** The shell's chats (null until its snapshot): an archived or deleted chat isn't in it. */
  let shellThreads = null;

  // ---- the outbox ----------------------------------------------------------------------------

  /**
   * Persists an item, then hands it to the gateway. Only ever to the owner's conversation. `key`: what
   * this post is for a delivery (`<delivery id>:reply`, `:ping:<card>`…): its id derives from it, so a
   * crash between the post and the host's record of it posts it once (the outbox has it, and the
   * gateway's sent.json posts an id once); without one (a one-off line) the id is random. `forBot`:
   * the Bot it is about (its reply, a card ping, "Now talking to …"), so its delete takes the item too.
   */
  function post(item, key = null, forBot = null) {
    const owner = ownerOf(paths, surface);
    if (owner === null || item.channel !== owner.convId) return null;
    const id = key === null ? `ob_${crypto.randomBytes(8).toString("hex")}` : `ob_${sha(`${surface}\n${key}`).slice(0, 16)}`;
    const items = readOutbox();
    if (key !== null && items.some((old) => old.id === id)) return id;
    const entry = { id, state: "pending", createdAt: nowIso(now()), nextAt: 0, attempts: 0, error: null, ...item, ...(forBot !== null ? { for: forBot } : {}) };
    writeOutbox([...items.filter((old) => old.state === "pending" || now() - Date.parse(old.createdAt) < KEEP_MS), entry]);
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

  /** A line OpenBots posts, as this surface's gateway sends it: Slack blocks, or Telegram's safe HTML. */
  const lineBody = (kit, text) => (surface === "telegram" ? { text: kit.plainFallback(text), ...kit.telegramLine(text) } : { text: kit.plainFallback(text), blocks: kit.slackLineBlocks(text, "ob") });
  const line = async (owner, text, key = null, forBot = null) => {
    const kit = await loadChannelsKit();
    // Marked as OpenBots' own (a Bot's reply can't wear the mark: renderReply quotes it), and Telegram's is a chat, not a DM.
    const words = kit.markLine(surface === "telegram" ? text.replace(/\bDM\b/gu, "chat") : text);
    return post({ op: "post", channel: owner.convId, ...lineBody(kit, words) }, key, forBot);
  };

  /** The gateway's answer for an item: sent, retried later, or dropped. */
  function onSent(message) {
    return enqueue(() => {
      const items = readOutbox();
      const index = items.findIndex((item) => item.id === message.id);
      if (index === -1) return;
      const item = items[index];
      if (message.ok) items[index] = { ...item, state: "sent", sentTs: message.ts ?? null, error: null };
      else if (message.permanent || now() - Date.parse(item.createdAt) > OUTBOX_DROP_MS) {
        items[index] = { ...item, state: "dropped", error: String(message.error ?? "not posted") };
        unstage(item);
      }
      else items[index] = { ...item, attempts: item.attempts + 1, nextAt: now() + Math.max(1_000, Number(message.retryAfterMs) || 5_000), error: String(message.error ?? "") };
      writeOutbox(items);
    });
  }

  /** A dropped document's staged copy goes (files out: nothing waits in outgoing/ for a send that won't come). */
  function unstage(item) {
    if (item.op !== "document" || typeof item.path !== "string" || !/^outgoing\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\//.test(item.path)) return;
    try {
      removeChannelsEntry(paths, item.path.split("/").slice(0, 2), { recursive: true });
    } catch {
      // gone already
    }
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
        unstage(item);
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

  /**
   * The binding: `bot` the Bot this surface talks to now (the router's pointer, else the bound
   * Bot), `bound` the bound one, `reachable` the bound one and the others the owner made reachable
   * in the app (saved Bots only); or `bot: null` with why.
   */
  async function binding(state = null) {
    const config = (await readChannelsConfig(paths)).surfaces[surface];
    if (!config.enabled || config.botId === null) return { bot: null, bound: null, reachable: [], config, problem: config.enabled ? "no Bot is chosen" : null, gone: false };
    const bots = channelBots(paths);
    const bound = bots.find((candidate) => candidate.botId === config.botId) ?? null;
    if (bound === null) return { bot: null, bound: null, reachable: [], config, problem: "the Bot this DM talks to is gone", gone: true };
    if (config.botIdentity !== null && bound.identity !== config.botIdentity) return { bot: null, bound: null, reachable: [], config, problem: "the Bot this DM talked to was deleted (a new one has its name)", gone: true };
    const reachable = [bound, ...(config.reachable ?? []).filter((botId) => botId !== bound.botId).flatMap((botId) => bots.filter((candidate) => candidate.botId === botId && reachableHolds(config, candidate)))];
    const pointer = (state ?? readHost()).active ?? null;
    // A pointer holds only for the binding it was made in: a rebind in the app, or the Bot taken off
    // the reachable list (or deleted), sends the surface back to the bound Bot (tickOnce clears it).
    const pointed = pointer === null || pointer.bound !== bound.botId ? null : (reachable.find((candidate) => candidate.botId === pointer.botId && candidate.identity === pointer.identity) ?? null);
    return { bot: pointed ?? bound, bound, reachable, config, problem: null, gone: false, stalePointer: pointer !== null && pointed === null };
  }

  /** This surface's chat for a Bot in chats.json: `[key, entry]` (the plain `<surface>` key, or `<surface>:<botId>`), or null. */
  function chatEntryOf(chats, botId) {
    const own = chats[chatKeyOf(surface, botId)];
    if (own && own.botId === botId) return [chatKeyOf(surface, botId), own];
    const first = chats[surface];
    return first && first.botId === botId ? [surface, first] : null;
  }

  /** A Bot's chat id on this surface, made (in the Bot's project, on its home chat's model) when there is none or it's gone. `reachable`: the binding's Bots (whose chats stay theirs). */
  async function ensureChat(bot, reachable = []) {
    const chats = readChats();
    const found = chatEntryOf(chats, bot.botId);
    const known = found?.[1];
    const gone = shellThreads !== null && known && !shellThreads.has(known.threadId);
    if (gone) log(`channels: ${bot.botId}'s ${surfaceName} chat was archived or deleted; making a new one`);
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
    const threadId = await connect((t3) => t3.launchThread({ projectId: bot.projectId, title: surfaceName, model: modelChoiceOf(model) }));
    // The plain key while it is this Bot's or free (a rebind replaces it); a router's other Bot gets its own.
    const first = readChats()[surface];
    const key = found?.[0] ?? (!first || first.botId === bot.botId || !reachable.some((other) => other.botId === first.botId) ? surface : chatKeyOf(surface, bot.botId));
    writeChannelsJson(paths, [CHATS_FILE], { ...readChats(), [key]: { surface, botId: bot.botId, identity: bot.identity, threadId, projectId: bot.projectId, createdAt: nowIso(now()) } });
    log(`channels: made ${bot.botId}'s ${surfaceName} chat (${threadId})`);
    return threadId;
  }

  // ---- intake ----------------------------------------------------------------------------------

  async function intake(state, kit, owner, config) {
    const lines = readJournal(channelsDirOf(paths), surface, { afterSeq: state.cursors[surface] ?? 0 });
    if (lines.length === 0) return false;
    const limits = config.session;
    let openCard = null;
    // The Bot a message is for: the one current when it arrived (a switch later in the same batch moves it for what follows).
    let current;
    const currentBot = async () => (current ??= (await binding(state)).bot?.botId ?? null);
    for (const entry of lines) {
      state.cursors[surface] = entry.seq;
      if (entry.kind === "dropped") state.counts.dropped += 1;
      else if (entry.kind === "ignored") state.counts.ignored += 1;
      else if (entry.kind === "gap") state.lastGap = entry.gap ? { ...entry.gap, seq: entry.seq } : null;
      else if (entry.kind === "pairing" || entry.kind === "foreign-code") {
        const phase = await applyPairingLine(paths, surface, entry, { teamId: config.team?.id ?? null, teamName: config.team?.name ?? null, enterpriseId: orgWideEnterprise(config.team), nowMs: now() });
        log(entry.kind === "foreign-code" ? "channels: a pairing code came from another workspace (not counted)" : `channels: a pairing code arrived (${phase})`);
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
        const record = { key: entry.key, seq: entry.seq, source: entry.source ?? "socket", ts: envelope.ts, channel: envelope.channel, text: String(envelope.text ?? ""), quoted: envelope.quoted ?? [], files: envelope.files ?? [], at: nowIso(atMs), seenAt: nowIso(seenMs), state: "queued", deliveryId: null, botId: await currentBot() };
        const sessionNow = await sessionFor(paths, surface, owner, limits, now());
        const command = record.files.length === 0 ? await routerCommandOf(state, kit, record.text, record.quoted) : null;
        if (!sessionNow.armed) record.state = "held";
        else if (kit.isStale(atMs, seenMs)) record.state = "stale";
        else if (kit.isGo(record.text) && state.records.some((other) => other.state === "stale")) {
          record.state = "consumed";
          await replay(state, kit, owner, state.records.filter((other) => other.state === "stale"));
          current = undefined;
          touchSession(paths, surface, now());
        } else if (command !== null) {
          // The router (and Telegram's /start once paired): OpenBots' own answer, never the Bot's turn.
          record.state = "consumed";
          touchSession(paths, surface, now());
          await route(state, kit, owner, command);
          // The Bot it switched to: its delete redacts this line too (QA M2 P3-4).
          if (command.target) record.switchedTo = command.target;
          current = undefined;
        } else if (kit.asksForAccessChange(record.text)) {
          record.state = "consumed";
          await line(owner, kit.CHANNEL_LINES.accessChange);
        } else {
          openCard ??= await openCardIn(state);
          // Older messages waiting for the session (one left after a Continue): this one waits behind them, so they go first and in order.
          const heldBefore = state.records.some((other) => other.state === "held" && other.heldFor === undefined);
          // Those that came while no Bot was there (or were for a Bot since deleted) wait for Review alone:
          // once a Bot is picked, what's sent now goes straight to it (QA M2 P2-2).
          const forReview = state.records.filter((other) => other.state === "held" && other.heldFor !== undefined);
          const picked = forReview.length > 0 && !heldBefore ? await binding(state) : null;
          if (openCard !== null && kit.looksLikeCardAnswer(record.text, openCard.requestIds)) {
            record.state = "consumed";
            await line(owner, kit.CHANNEL_LINES.waitingInApp(openCard.botName));
          } else if (heldBefore || (picked !== null && picked.bot === null)) {
            record.state = "held";
            if (!heldBefore) record.heldFor = "bot";
          } else {
            touchSession(paths, surface, now());
            // What still waits for Review is said once (per set of waiting messages), so the silence isn't a mystery.
            const reviewKey = reviewKeyOf(state);
            if (reviewKey !== null && state.notices.reviewWaits !== reviewKey) {
              state.notices.reviewWaits = reviewKey;
              await line(owner, kit.CHANNEL_LINES.reviewWaits(forReview.length, picked?.bot?.name ?? "your Bot"));
            }
            // A message while a card waits goes after it's answered: one line says so, once per card.
            const cards = openCard?.requestIds.toSorted().join(",") ?? null;
            if (cards !== null && state.notices.ackedCards !== cards) {
              state.notices.ackedCards = cards;
              await line(owner, kit.CHANNEL_LINES.waitingAck(openCard.botName));
            }
          }
        }
        state.records.push(record);
      }
    }
    return true;
  }

  /** The set of messages waiting for Review alone (no Bot, or a deleted one's), as one key: its line is said once per set. */
  const reviewKeyOf = (state) => {
    const waiting = state.records.filter((record) => record.state === "held" && record.heldFor !== undefined);
    return waiting.length === 0 ? null : sha(waiting.map((record) => record.key).join("\n")).slice(0, 16);
  };

  /**
   * Whether a message is the router's: `/bot` (alone or with a name), Telegram's `/start` once
   * paired, or `switch to <name>` naming one of the owner's Bots (reachable or not). A plain
   * `switch to <anything else>` is an ordinary message for the Bot (M1 delivered it).
   */
  async function routerCommandOf(state, kit, text, quoted) {
    const command = kit.routerCommand(text) ?? (surface === "telegram" && quoted.length === 0 && kit.startCommand(text) !== null ? { kind: "list" } : null);
    if (command === null || command.kind === "list" || command.slash) return command;
    return kit.matchReachableBots(command.name, channelBots(paths)).length === 0 ? null : command;
  }

  /**
   * `switch to <name>` / `/bot <name>` / `/bot`: the pointer moves among the reachable Bots only
   * (the bound one and those the owner added in the app), one line says so. Never an access change.
   */
  async function route(state, kit, owner, command) {
    const bound = await binding(state);
    if (bound.bot === null) return line(owner, bound.gone ? kit.CHANNEL_LINES.botGone : kit.ROUTER_LINES.none);
    const others = bound.reachable.filter((bot) => bot.botId !== bound.bot.botId).map((bot) => bot.name);
    if (command.kind === "list") return line(owner, others.length === 0 ? kit.ROUTER_LINES.only(bound.bot.name) : kit.ROUTER_LINES.list(bound.bot.name, others));
    // Two reachable Bots with that name: neither, and the slugs that tell them apart (security review M2).
    const matches = kit.matchReachableBots(command.name, bound.reachable);
    if (matches.length > 1) return line(owner, kit.ROUTER_LINES.ambiguous(command.name, matches.map((bot) => bot.botId)));
    const target = matches[0] ?? null;
    if (target === null) return line(owner, bound.reachable.length > 1 ? kit.ROUTER_LINES.unknown(command.name, bound.reachable.map((bot) => bot.name)) : kit.ROUTER_LINES.only(bound.bot.name));
    if (target.botId === bound.bot.botId) return line(owner, kit.ROUTER_LINES.already(target.name));
    state.active = target.botId === bound.bound.botId ? null : { botId: target.botId, identity: target.identity, name: target.name, bound: bound.bound.botId, at: nowIso(now()) };
    log(`channels: ${surface} switched to ${target.botId}`);
    command.target = target.botId;
    // A run still going for the Bot left behind: the next messages wait for it (no steer); say so.
    const running = state.deliveries.find((entry) => (entry.state === "delivering" || entry.state === "started") && entry.botId !== target.botId);
    const runningFor = running ? (bound.reachable.find((bot) => bot.botId === running.botId)?.name ?? null) : null;
    return line(owner, runningFor ? kit.ROUTER_LINES.switchedAfter(target.name, runningFor) : kit.ROUTER_LINES.switched(target.name), null, target.botId);
  }

  /**
   * Messages that waited (held while the session was off, or stale until "go") now go, in order:
   * a router command among them switches then (and is OpenBots' answer, not a turn), and each other
   * message goes to the Bot current at its place in the line.
   */
  async function replay(state, kit, owner, records) {
    // A message keeps the Bot it was sent to, unless a switch replayed before it in this line moved it
    // (a live switch made since doesn't: "go" never moves stale messages; security review M2).
    let switched = false;
    for (const record of records) {
      const command = record.files.length === 0 ? await routerCommandOf(state, kit, record.text, record.quoted) : null;
      if (command !== null) {
        record.state = "consumed";
        await route(state, kit, owner, command);
        if (command.target) record.switchedTo = command.target;
        switched = true;
      } else {
        if (switched || record.botId === null || record.botId === undefined) record.botId = (await binding(state)).bot?.botId ?? record.botId ?? null;
        record.state = "queued";
      }
    }
  }

  /** The current Bot's chat when a card waits in it: `{ requestIds, botName }`, else null. */
  async function openCardIn(state) {
    if (lookups === null) return null;
    const { bot } = await binding(state);
    const threadId = bot === null ? undefined : chatEntryOf(readChats(), bot.botId)?.[1]?.threadId;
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
  async function notices(state, kit, owner, bound) {
    // No Bot to talk to (deleted, or none chosen): what came in waits for one, and Slack hears that once.
    if (bound.bot === null && bound.problem !== null) {
      // A delivery into the deleted Bot's chat never finishes: it fails, and its messages wait with the rest.
      for (const entry of state.deliveries) {
        if (entry.state !== "delivering" && entry.state !== "started") continue;
        entry.state = "failed";
        entry.endedAt = nowIso(now());
        post({ op: "unreact", channel: owner.convId, ts: entry.reactTs, name: HOURGLASS }, `${entry.id}:unreact`);
        for (const record of state.records) if (record.deliveryId === entry.id) record.state = "queued";
      }
      const waiting = state.records.filter((record) => record.state === "queued" || (record.state === "held" && record.heldFor !== "bot"));
      for (const record of waiting) {
        record.state = "held";
        record.heldFor = "bot";
      }
      const notice = `${bound.config.botId ?? ""}:${bound.config.botIdentity ?? ""}`;
      if (state.records.some((record) => record.state === "held") && state.notices.botGone !== notice) {
        state.notices.botGone = notice;
        await line(owner, bound.gone ? kit.CHANNEL_LINES.botGone : kit.CHANNEL_LINES.noBot);
      }
      return;
    }
    if (bound.bot !== null) delete state.notices.botGone;
    const held = state.records.filter((record) => record.state === "held" && record.heldFor === undefined);
    // While the session is armed (a Continue left one held: it came in after the list was read) no
    // link: the app lists it for Review.
    if (held.length > 0 && !(await sessionFor(paths, surface, owner, bound.config.session, now())).armed) {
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
        const bytes = readManaged(channelsDirOf(paths), segments, { maxBytes: MAX_FILE_BYTES });
        if (bytes !== null) {
          // What the bytes are, never the platform's claim (security review 1, S2).
          file.mime = sniffMime(bytes, file.name ?? "");
          saved.push(saveToInbox(bot.botId, `from-${surface}-${day}-${file.name ?? "file"}`, bytes).path);
        }
      } catch (error) {
        log(`channels: a file from ${surfaceName} couldn't be saved to ${bot.botId}'s inbox: ${error?.message ?? error}`);
      }
      try {
        removeChannelsEntry(paths, segments.slice(0, 2), { recursive: true });
      } catch {
        // already gone
      }
    }
    return saved;
  }

  /**
   * Whether `bot` can take a turn now: its chat's id, or null (capped or paused today, its model not on
   * this computer, its chat busy). A cap or pause is noticed once per Bot and day, and read again only
   * every CAPPED_RECHECK_MS per Bot; the line names who used the cap up, counting every surface's turns.
   */
  async function readyFor(state, kit, owner, bot, bound, delivery) {
    if (now() < (cappedUntil.get(bot.botId) ?? 0)) return null;
    if (limits !== null) {
      try {
        const status = await limits.botStatus(bot.botId);
        const over = status.today.automaticRuns >= status.limits.runsPerDay;
        if (over || status.pause !== null) {
          cappedUntil.set(bot.botId, now() + CAPPED_RECHECK_MS);
          const day = nowIso(now()).slice(0, 10);
          // One cap for all automatic work: say which way it was met (channel turns on any surface, the Bot's other work, a pause).
          const runs = allChannelRuns ? await allChannelRuns(bot.botId) : await automaticRuns(bot.botId);
          const mine = runs.filter((run) => String(run.at ?? "").startsWith(day)).length;
          const why = !over ? "paused" : mine * 2 >= status.today.automaticRuns ? "slack" : "other";
          state.notices.capDays ??= {};
          if (state.notices.capDays[bot.botId] !== `${day}:${why}`) {
            state.notices.capDays[bot.botId] = `${day}:${why}`;
            await line(owner, why === "paused" ? kit.CHANNEL_LINES.paused(bot.name, surfaceName) : why === "slack" ? kit.CHANNEL_LINES.capBySlack(bot.name, surfaceName) : kit.CHANNEL_LINES.capByOther(bot.name, surfaceName));
          }
          return null;
        }
      } catch (error) {
        log(`channels: couldn't read ${bot.botId}'s cap (${error?.message ?? error}); waiting`);
        return null;
      }
    }
    const threadId = await ensureChat(bot, bound.reachable);
    const chat = await lookups.threadChat(threadId);
    if (modelBlocked(chat?.model ?? null, readModels())) {
      state.notices.noModels ??= {};
      if (state.notices.noModels[bot.botId] !== (chat?.model?.model ?? "?")) {
        state.notices.noModels[bot.botId] = chat?.model?.model ?? "?";
        await line(owner, kit.CHANNEL_LINES.noModel(bot.name));
      }
      return null;
    }
    // Busy (a run, a queued run, background work): no steer, no interrupt; at idle as one delivery.
    if (delivery.deliveryReadiness(await lookups.projection(threadId)).kind !== "ready") return null;
    return threadId;
  }

  async function deliverQueued(state, kit, owner, bound) {
    const delivery = await loadDeliveryKit();
    const inflight = state.deliveries.find((candidate) => candidate.state === "delivering" || candidate.state === "started");
    if (inflight) return track(state, kit, owner, bound, inflight, delivery);
    const waiting = state.records.filter((record) => record.state === "queued");
    if (waiting.length === 0) return;
    const settle = burstMs ?? kit.BURST_SETTLE_MS;
    if (now() - Math.max(...waiting.map((record) => Date.parse(record.seenAt))) < settle) return;
    // Each message goes to the Bot that was current when it arrived (one no longer reachable: the current one).
    // The Bots in the order their first message waits; a Bot that can't take a turn now (capped, paused,
    // its model not on this computer, its chat busy) is skipped, so the Bot switched to still answers
    // (review M2, R1). The leading run of the first Bot that can go is this turn.
    const botOf = (record) => bound.reachable.find((candidate) => candidate.botId === record.botId) ?? bound.bot;
    const order = [];
    for (const record of waiting) if (!order.some((bot) => bot.botId === botOf(record).botId)) order.push(botOf(record));
    let bot = null;
    let threadId = null;
    for (const candidate of order) {
      const ready = await readyFor(state, kit, owner, candidate, bound, delivery);
      if (ready !== null) {
        bot = candidate;
        threadId = ready;
        break;
      }
    }
    if (bot === null) return;
    const mine = waiting.filter((record) => botOf(record).botId === bot.botId);
    const cut = waiting.findIndex((record) => botOf(record).botId === bot.botId);
    const after = waiting.slice(cut).findIndex((record) => botOf(record).botId !== bot.botId);
    const queued = after === -1 ? mine : waiting.slice(cut, cut + after);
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
    // The chat and the attempt are in the id (so in the commandId and the outbox keys): T3 refuses one
    // commandId on a second chat, and a run the Bot's delete cut off goes again into the next Bot's.
    // One delivery keeps its id, so a crash's resend still upserts.
    const attempt = state.deliveries.filter((other) => other.keys.some((key) => keys.includes(key))).length;
    const id = `chd_${sha([threadId, String(attempt), ...keys].join("\n")).slice(0, 20)}`;
    const files = new Map(queued.map((record) => [record.key, copyFiles(bot, record)]));
    // A file that didn't come in is named, once (Telegram's bot downloads stop at 20 MB).
    for (const record of queued) {
      for (const [index, file] of record.files.entries()) {
        if (!file.error || file.error === "unavailable") continue;
        const name = String(file.name ?? "A file").slice(0, 120);
        await line(owner, file.error === "too_large" ? kit.CHANNEL_LINES.fileTooLarge(name, surfaceName, surface === "telegram" ? 20 : 25) : kit.CHANNEL_LINES.fileFailed(name), `${record.key}:file:${index}:error`);
      }
    }
    const zone = await timeZone();
    const text = kit.channelFrame({
      nonce: crypto.randomBytes(4).toString("hex"),
      surface: surfaceName,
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
    post({ op: "react", channel: owner.convId, ts: entry.reactTs, name: HOURGLASS }, `${entry.id}:react`);
    await sendDelivery(entry);
  }

  async function sendDelivery(entry) {
    try {
      await lookups.deliver({ threadId: entry.threadId, messageId: entry.messageId, commandId: `${entry.messageId}:start`, text: entry.text, mode: "start" });
      log(`channels: delivered ${entry.keys.length} message(s) into ${entry.botId}'s ${surfaceName} chat`);
    } catch (error) {
      log(`channels: the server refused a delivery into ${entry.threadId} (${error?.message ?? error}); trying again`);
    }
  }

  /** Whether a delivery's Bot was deleted (or another took its slug): its cut-off run has nothing to see in the app. */
  const botLeft = (entry) => !channelBots(paths).some((bot) => bot.botId === entry.botId && (entry.identity === undefined || bot.identity === entry.identity));

  /** Gives a delivery up: failed, one line (none for a deleted Bot's: "… isn't here any more" said it), the ⏳ off; the next queued messages go (a new chat when this one is gone). */
  async function giveUp(state, kit, owner, entry, why) {
    log(`channels: gave up a delivery into ${entry.threadId} (${why})`);
    entry.state = "failed";
    entry.endedAt = nowIso(now());
    for (const record of state.records) if (record.deliveryId === entry.id) record.state = "failed";
    if (!botLeft(entry)) await line(owner, kit.CHANNEL_LINES.failed, `${entry.id}:failed`);
    post({ op: "unreact", channel: owner.convId, ts: entry.reactTs, name: HOURGLASS }, `${entry.id}:unreact`);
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
    // The Bot this delivery went to (the router may have moved on since).
    const bot = bound.reachable.find((candidate) => candidate.botId === entry.botId) ?? channelBots(paths).find((candidate) => candidate.botId === entry.botId) ?? bound.bot;
    const notify = await loadNotifyKit();
    // A card this run raised: the channel hears at once, always (the owner asked from here), once per card
    // whoever pings first (this host or the notifier's sink): never what it says, only what kind of thing.
    for (const request of [...chat.pending.approvals, ...chat.pending.questions]) {
      if (request.runId !== entry.runId || entry.pinged.includes(request.requestId)) continue;
      entry.pinged.push(request.requestId);
      if (claimPings(state, [request.requestId]).length === 0) continue;
      const link = origin ? `${origin}/bots/${notify.botSegment(bot.botId)}/chats/${encodeURIComponent(entry.threadId)}?card=${encodeURIComponent(request.requestId)}` : null;
      const kind = "requestKind" in request ? request.requestKind : "user-input";
      const privacy = bound.config.notify.privacy;
      // Title-only never reads the card at all (as the notifier does).
      const preview = privacy === "title-only" ? null : await lookups.pendingPreview(entry.threadId, request.requestId).catch(() => null);
      // What it would have done, kept for the reply's "I didn't …" line (the card is closed by then).
      entry.actions = { ...(entry.actions ?? {}), [request.requestId]: kit.cardAction(kind, preview) };
      await line(owner, kit.cardPing({ botName: bot.name, privacy, summary: notify.needsYouDetail(kind, preview), link }), `${entry.id}:ping:${request.requestId}`, entry.botId);
      working(owner, entry);
    }
    // A card it pinged that stopped waiting (answered, saying who when the launcher knows; or the run ended with it open): one line.
    for (const requestId of entry.pinged) {
      if (state.closedCards?.[requestId] !== undefined) continue;
      const outcome = notify.requestClosure(chat, requestId, { answeredFrom: closerOf(entry.botId, requestId) });
      if (outcome !== null) await closeCard(state, kit, notify, owner, { ...outcome, threadId: entry.threadId }, bot.name, entry.botId);
    }
    if (current === null || !ENDED.has(current.status)) {
      if (entry.startedAt && now() - Date.parse(entry.startedAt) > runDeadlineMs) return giveUp(state, kit, owner, entry, "its run never ended");
      if (!entry.stillWorking && entry.startedAt && now() - Date.parse(entry.startedAt) > kit.STILL_WORKING_MS) {
        entry.stillWorking = true;
        await line(owner, kit.CHANNEL_LINES.stillWorking, `${entry.id}:still`, entry.botId);
        working(owner, entry);
      }
      return;
    }
    // The run ended: the final reply only. A card is "declined" by its decision, never by how it closed.
    const reply = chat.items.findLast((item) => item.kind === "assistant" && item.runId === entry.runId && !item.streaming) ?? null;
    // Declined while nobody was there (after the channel session's idle limit): one line names them, with why.
    let awayLedger = [];
    try {
      awayLedger = awayDeclines(entry.botId, entry.threadId, entry.runId);
    } catch {
      awayLedger = [];
    }
    const awayCards = kit.awayDeclines(chat, entry.runId, awayLedger);
    const declined = chat.requests.filter((request) => entry.pinged.includes(request.id) && /^(decline|deny)/i.test(String(request.decision ?? "")) && !awayCards.some((card) => card.requestId === request.id));
    const cards = declined.map((request) => ({ action: entry.actions?.[request.id] ?? kit.cardAction(request.kind, null), state: "declined" }));
    const remote = phoneOrigin(remoteWeb());
    const link = remote ? `${remote}/bots/${notify.botSegment(bot.botId)}/chats/${encodeURIComponent(entry.threadId)}` : null;
    const completed = current.status === "completed";
    if (completed || (reply !== null && reply.text.trim() !== "")) {
      // Files out (Telegram, when the owner turned it on): what the reply links to in out/ that this run wrote.
      // Never while the session is off (it expired mid-run): the reply names them as in the app (security review M2).
      const armed = (await sessionFor(paths, surface, owner, bound.config.session, now())).armed;
      const documents = surface === "telegram" && bound.config.files === true && reply !== null && armed ? stageDocuments(kit, bot, entry, chat, reply.text) : [];
      // What kind of thing only, as a ping says it: never a card's own words in the channel.
      const away = kit.awayDeclinedLine(awayCards, { detail: false });
      const rendered = kit.renderReply(reply?.text ?? "NO_REPLY", { botName: bot.name, disclaimer: bound.config.disclaimer || bound.config.profile === "locked-down", cards, link, failed: !completed, attached: documents.map((document) => document.target), away });
      // While more than one Bot is reachable here, a reply says whose it is.
      // (Then the AI-generated line needn't name it again.)
      const named = bound.reachable.length > 1 && !rendered.skip ? { ...rendered, text: `**${bot.name}**\n\n${rendered.text}`, disclaimer: rendered.disclaimer === null ? null : "AI-generated · OpenBots" } : rendered;
      if (!rendered.skip) post({ op: "post", channel: owner.convId, ...replyBody(kit, named) }, `${entry.id}:reply`, entry.botId);
      for (const document of documents) post({ op: "document", channel: owner.convId, path: document.path, name: document.name }, `${entry.id}:doc:${document.path}`, entry.botId);
    } else if (!botLeft(entry)) {
      await line(owner, kit.CHANNEL_LINES.failed, `${entry.id}:failed`);
    }
    post({ op: "unreact", channel: owner.convId, ts: entry.reactTs, name: HOURGLASS }, `${entry.id}:unreact`);
    // The Bot answering counts as the conversation being active, as the owner's message does (UX review);
    // a session that ended meanwhile stays ended (only a continue link re-arms it).
    if ((await sessionFor(paths, surface, owner, bound.config.session, now())).armed) touchSession(paths, surface, now());
    entry.state = completed ? "replied" : "failed";
    entry.endedAt = nowIso(now());
    for (const record of state.records) if (record.deliveryId === entry.id) record.state = entry.state;
  }

  /** Telegram's "typing…" ends with any post: a line in the middle of a run starts it again (Slack's ⏳ stays by itself). */
  function working(owner, entry) {
    if (surface === "telegram") post({ op: "react", channel: owner.convId, ts: entry.reactTs, name: HOURGLASS });
  }

  /** A reply as this surface's gateway sends it. */
  function replyBody(kit, rendered) {
    return surface === "telegram" ? { text: kit.plainFallback(rendered.text), ...kit.telegramReply(rendered) } : { text: kit.plainFallback(rendered.text), blocks: kit.slackReplyBlocks(rendered, "ob") };
  }

  /**
   * Files out (Telegram only, the owner's "Send files here" on): of the links in the reply, those
   * to a file in the Bot's out/ folder that THIS run wrote (a file change of the run names it): at
   * most MAX_DOCUMENTS, each at most 25 MB, read with the files route's guards (`readOut`: a
   * regular file with one link, no link on the way), copied to outgoing/<id>/ for the gateway.
   * Nothing else of the Bot folder ever leaves: not a file the reply doesn't link, not one an
   * earlier run (or anyone else) wrote, not a persona file or anything outside out/.
   */
  function stageDocuments(kit, bot, entry, chat, text) {
    let folder;
    try {
      folder = Bots.botFolder(paths, bot.botId).folder;
    } catch {
      return [];
    }
    const relative = (value) => {
      const raw = String(value ?? "").replace(/^\.\//, "");
      if (raw.startsWith(`${folder}/`)) return raw.slice(folder.length + 1);
      return raw.startsWith("/") ? null : raw;
    };
    const written = new Set(chat.items.filter((item) => item.kind === "file_change" && item.runId === entry.runId).flatMap((item) => item.paths.map(relative)).filter((value) => typeof value === "string"));
    const out = [];
    for (const target of kit.replyFileLinks(text)) {
      if (out.length >= MAX_DOCUMENTS) break;
      const rel = relative(target);
      if (rel === null || !rel.startsWith("out/") || !written.has(rel) || out.some((document) => document.target === target)) continue;
      try {
        const { bytes, name } = readOut(bot.botId, rel.split("/").slice(1));
        const id = `doc_${sha(`${entry.id}\n${rel}`).slice(0, 16)}`;
        // Staged under a plain name (the gateway takes only outgoing/<id>/<plain>); Telegram shows the real one.
        const staged = name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[^A-Za-z0-9]+/, "").slice(0, 120) || "file";
        stageBytes(["outgoing", id, staged], bytes);
        out.push({ target, path: `outgoing/${id}/${staged}`, name });
      } catch (error) {
        log(`channels: ${bot.botId}'s ${rel} wasn't sent (${error?.message ?? error})`);
      }
    }
    return out;
  }
  const stageBytes = (segments, bytes) => writeManaged(channelsDirOf(paths), segments, bytes, { mode: 0o600 });

  /** Of `ids`, those no ping has named yet (now claimed): one ping per card, the host's or the notifier's. */
  function claimPings(state, ids) {
    state.pinged ??= {};
    for (const [id, at] of Object.entries(state.pinged)) if (now() - at > PINGED_KEEP_MS) delete state.pinged[id];
    const fresh = ids.filter((id) => typeof id === "string" && id !== "" && state.pinged[id] === undefined);
    for (const id of fresh) state.pinged[id] = now();
    return fresh;
  }

  /**
   * A card that stopped waiting (bot-kit `RequestClosed`): one line, once, only if a ping for it went
   * here (`state.pinged`), and none on the surface that answered it (`answeredHere`). True when posted.
   */
  async function closeCard(state, kit, notify, owner, event, botName, forBot = null) {
    if (owner === null || typeof event?.requestId !== "string" || state.pinged?.[event.requestId] === undefined) return false;
    state.closedCards ??= {};
    for (const [id, at] of Object.entries(state.closedCards)) if (now() - at > PINGED_KEEP_MS) delete state.closedCards[id];
    if (state.closedCards[event.requestId] !== undefined) return false;
    state.closedCards[event.requestId] = now();
    if (notify.answeredHere(event, surface)) return false;
    return (await line(owner, kit.cardClosedLine({ botName, event }), `close:${event.requestId}`, forBot)) !== null;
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
      const bound = await binding(state);
      if (bound.stalePointer) {
        // The Bot switched to was deleted, taken off the list, or the surface rebound: say so, and hold
        // what was sent to it (listed in the app: Review sends it on) rather than hand it to another Bot (review M2, R2).
        const left = state.active;
        log(`channels: ${surface}'s switch to ${left?.botId} no longer holds (deleted, not reachable now, or rebound); back to the bound Bot`);
        state.active = null;
        const waitingFor = state.records.filter((record) => record.state === "queued" && record.botId === left?.botId);
        // Review says whose they were and who they go to (QA M2 P3-3).
        for (const record of waitingFor) Object.assign(record, { state: "held", heldFor: "left", leftBot: left?.name ?? left?.botId ?? null, nextBot: bound.bot?.name ?? null });
        // The line below already says they wait in the app: the next DM doesn't say it again (review r2).
        if (waitingFor.length > 0) state.notices.reviewWaits = reviewKeyOf(state);
        if (bound.bot !== null) await line(owner, kit.ROUTER_LINES.back(left?.name ?? left?.botId ?? "That Bot", bound.bot.name, waitingFor.length));
      }
      await notices(state, kit, owner, bound);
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
    state.records = state.records.filter((record) => !FINISHED_RECORD_STATES.includes(record.state) || Date.parse(record.seenAt) > horizon);
    state.deliveries = state.deliveries.filter((entry) => entry.endedAt === null || Date.parse(entry.endedAt) > horizon);
    // And within the file's budget: the oldest finished deliveries, then records, go before the week is out.
    let after = JSON.stringify(state);
    const bytes = prettyBytes(state, after.length, fileBudgetBytes);
    if (bytes > fileBudgetBytes) {
      const finished = (record) => FINISHED_RECORD_STATES.includes(record.state);
      state.deliveries = trimToBudget(state.deliveries, (entry) => entry.endedAt !== null, bytes, fileBudgetBytes);
      const left = JSON.stringify(state, null, 2).length;
      state.records = trimToBudget(state.records, finished, left, fileBudgetBytes);
      after = JSON.stringify(state);
    }
    if (after !== before) writeHost(state);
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

  /** This surface's channel chats, one per Bot (every run in one is channel-class: no saved rule, no session allow, no edit grant). */
  function channelChats() {
    const chats = readChats();
    return Object.entries(chats)
      .filter(([key, chat]) => typeof chat?.threadId === "string" && (key === surface || key.startsWith(`${surface}:`)))
      .map(([, chat]) => ({ surface, botId: chat.botId, threadId: chat.threadId }));
  }

  /** Every chat that ever held a delivery (the current one first): bot-web's "via Slack" knows them all. */
  function allChannelChats() {
    const out = channelChats();
    for (const [threadId, chat] of Object.entries(readWords().chats)) if ((chat.surface ?? "slack") === surface && !out.some((entry) => entry.threadId === threadId)) out.push({ surface, botId: chat.botId, threadId });
    return out;
  }

  /** A Bot's channel chats' delivered message ids → the owner's own words (the "via Slack" bubbles; words.json, durable). */
  function messages(botId) {
    const chat = chatEntryOf(readChats(), botId)?.[1];
    const words = readWords();
    const chats = new Set(Object.entries(words.chats).filter(([, entry]) => entry.botId === botId && (entry.surface ?? "slack") === surface).map(([threadId]) => threadId));
    if (chat && chat.botId === botId) chats.add(chat.threadId);
    const out = Object.entries(words.messages).filter(([, entry]) => chats.has(entry.threadId)).map(([messageId, entry]) => ({ messageId, threadId: entry.threadId, text: entry.text, at: entry.at }));
    return { threadId: chat && chat.botId === botId ? chat.threadId : null, threadIds: [...chats], messages: out };
  }

  /** The held messages, oldest first (the continue page lists them before Send or Discard). */
  function held() {
    return readHost().records.filter((record) => record.state === "held").map((record) => ({ key: record.key, text: record.text, at: record.at, files: record.files.filter((file) => !file.error).map((file) => ({ name: file.name ?? "file", type: fileType(file) })), waitingFor: record.heldFor === "bot" || record.heldFor === "left" ? record.heldFor : "session", ...(record.heldFor === "left" ? { leftBot: record.leftBot ?? null, nextBot: record.nextBot ?? null } : {}) }));
  }

  /** A downloaded file's type from its first bytes (security review 1, S2: never Slack's `mimetype`), or null. */
  function fileType(file) {
    if (typeof file.path !== "string" || !INCOMING_PATH.test(file.path)) return null;
    try {
      // The head is enough to sniff (sniff.mjs reads 64 KB): never the whole file on every list.
      const bytes = readManaged(channelsDirOf(paths), file.path.split("/"), { maxBytes: MAX_FILE_BYTES, head: SNIFF_HEAD + 1 });
      return bytes === null ? null : sniffMime(bytes.subarray(0, SNIFF_HEAD), file.name ?? "", { complete: bytes.length <= SNIFF_HEAD });
    } catch {
      return null;
    }
  }

  /**
   * Re-arming, with the owner's choice for what waited (they saw the list): `send` releases it
   * (subject to the stale gate), `discard` drops it. Nothing held ever runs unseen: with `keys` (the
   * ones the owner was shown) only those move, and one held since stays listed. `{ released, discarded, remaining }`.
   */
  function release(choice, keys = null) {
    return enqueue(async () => {
      const kit = await loadChannelsKit();
      const state = readHost();
      const shown = Array.isArray(keys) ? new Set(keys) : null;
      let released = 0;
      let discarded = 0;
      const going = [];
      for (const record of state.records) {
        if (record.state !== "held") continue;
        if (shown !== null && !shown.has(record.key)) continue;
        delete record.heldFor;
        delete record.leftBot;
        delete record.nextBot;
        if (choice !== "send") {
          record.state = "discarded";
          discarded += 1;
        } else if (kit.isStale(Date.parse(record.at), now())) record.state = "stale";
        else {
          going.push(record);
          released += 1;
        }
      }
      // In order, a router command among them switching as it goes (replay).
      const owner = ownerOf(paths, surface);
      if (going.length > 0 && owner !== null) await replay(state, kit, owner, going);
      else for (const record of going) record.state = "queued";
      writeHost(state);
      return { released, discarded, remaining: state.records.filter((record) => record.state === "held").length };
    });
  }

  /**
   * A Bot was deleted (the folder route): its Slack chat's binding (chats.json), the owner's words in
   * its chats (words.json), and this computer's other copies of what was sent it go with it, as the
   * delete dialog says: the text of its records and deliveries' frames in host.json, and their journal
   * lines (cut to their keys). What waited in the DM, and a run the delete cut off, stays for the next
   * Bot (the config still names the deleted one, so Settings says it is gone).
   */
  function botDeleted(botId) {
    return enqueue(() => {
      const removed = forgetChannelBot(paths, botId);
      const state = readHost();
      const theirs = new Set(state.deliveries.filter((entry) => entry.botId === botId).map((entry) => entry.id));
      // Its replies, pings and "Now talking to …" lines leave the outbox now, sent or not: one still pending is
      // never retried (its documents' staged copies go too), and the "switch to" messages that pointed here
      // are cut like its own (QA M2 P3-4; review r2: a pending one kept its text and could still post).
      const items = readOutbox();
      const kept = items.filter((item) => item.for !== botId);
      if (kept.length !== items.length) {
        for (const item of items) if (item.for === botId) unstage(item);
        writeOutbox(kept);
      }
      const switches = state.records.filter((record) => record.switchedTo === botId);
      if (theirs.size === 0 && switches.length === 0) return removed;
      const waiting = new Set(["held", "queued", "stale", "delivering", "started"]);
      for (const entry of state.deliveries) if (theirs.has(entry.id)) entry.text = "";
      const keys = [];
      for (const record of state.records) {
        if (!theirs.has(record.deliveryId) && record.switchedTo !== botId) continue;
        keys.push(record.key);
        if (waiting.has(record.state)) continue;
        Object.assign(record, { text: "", quoted: [], files: [], redacted: true });
      }
      writeHost(state);
      if (keys.length > 0) {
        try {
          requestRedaction(channelsDirOf(paths), surface, keys);
          redactJournal();
        } catch (error) {
          log(`channels: couldn't redact the journal for ${botId}: ${error?.message ?? error}`);
        }
      }
      return removed;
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
      // The router's pointer (null: the bound Bot).
      activeBotId: state.active?.botId ?? null,
    };
  }

  /** Disconnect: the host's files go (the journal and the gateway's are the service's to remove). */
  function wipe() {
    return enqueue(() => {
      const wiped = [];
      for (const file of [hostFile, outboxFile]) if (removeChannelsEntry(paths, [file])) wiped.push(file);
      // session.json is every surface's: only this one's goes.
      if (removeSurfaceEntry(paths, "session.json", surface)) wiped.push(`session.json ${surface}`);
      try {
        if (surface === "telegram" && removeChannelsEntry(paths, ["outgoing"], { recursive: true })) wiped.push("outgoing/");
      } catch {
        // nothing staged
      }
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
    botDeleted,
    /** The notifier's sink: of these card ids, those no ping named yet (claimed now). */
    claimPings: (ids) =>
      enqueue(() => {
        const state = readHost();
        const fresh = claimPings(state, ids);
        if (fresh.length > 0) writeHost(state);
        return fresh;
      }),
    /** The notifier's: a card that stopped waiting (`{ kind, requestId, answeredFrom, botName, slug, … }`). True when a line was posted. */
    cardClosed: (event) =>
      enqueue(async () => {
        const state = readHost();
        const before = JSON.stringify(state);
        const posted = await closeCard(state, await loadChannelsKit(), await loadNotifyKit(), ownerOf(paths, surface), event, typeof event?.botName === "string" ? event.botName : String(event?.slug ?? "Your Bot"), typeof event?.slug === "string" ? event.slug : null);
        if (JSON.stringify(state) !== before) writeHost(state);
        return posted;
      }),
    postLine,
    status,
    wipe,
    /** For tests: the principal key the host would deliver for. */
    principalKey: () => principalKeyOf(ownerOf(paths, surface)),
  };
}
