// The notifier's engine, fed by the worker (worker.mjs) with T3's live shell: it keeps the
// projects and threads, finds each Bot's home thread the way bot-web does (bot-kit
// `joinBotRecords` over `GET /v1/bots`'s listing and the folders' bot.json), and for every
// change of a home thread asks bot-kit `detectPushCandidates` what is new; the limits worker's
// pauses arrive through `handleLimitEvent`. Candidates are filtered (push on, event toggles, muted
// Bots, already handled), queued and sent in one batch `batchMs` after the first; quiet hours hold
// the batch until they end. At send time each event must still be true (`stillRelevant`), a
// finished or failed run is classified by its outcome (bot-kit `classifyRun`: `[ROUTINE_FAILURE]`
// anywhere is a failure with a category, a quiet reply sends nothing, a plan-limit notice is
// "hit your plan limit", a plain finish needs a routine), its toggle must be on, and each Bot
// must be under its hourly limit. The push log (dedupe: one push per request id, per run, per
// pause; limits) is persisted after every batch.
//
// T3 is read only through the adapter's script lookups (pendingPreview, threadChat, routines);
// with "title-only" privacy the pending request's detail is never even read.
//
// Presence and reminders (phase 2, docs/hld/phone-loop.md §6.7, §8.3): `setPresence` takes the
// Bots a signed-in OpenBots tab shows now (the control API's, `[{ slug, until, attentionAt }]`).
// Nothing is sent about a watched Bot at that moment. A pending request is marked seen
// (`seen:<id>` in the push log, kept across restarts) only on evidence of attention: a visible,
// focused tab's input after the request arrived (`attentionAt >= createdAt`); a tab that merely
// stays open holds back the push of the moment, never the reminders. A request still pending gets at most two reminders (bot-kit
// `dueReminders`: 15 min and 2 h after it arrived), never once seen; the pipeline looks again
// when the next one comes due.
//
// Times in a push ("waiting since 8:32 AM", "resets Wed 4:10 PM") and quiet hours without a zone of
// their own are on the install's time zone (Settings › Routines, the owner's: the launcher's routine
// clock), never the server's (QA RQ-04: the server's clock is UTC); quiet hours keep their own zone.
//
// Handoffs (docs/hld/handoffs-rooms.md, Fable as-built r1): a handoff, or its answer, that waits
// for the owner's tap arrives through `handleHandoffEvent` and is pushed as needs-you (its toggle,
// presence on the chat the card is in, quiet hours on the owner's zone); at send time the ledger
// must still say it waits (`handoffWaiting`), so a card tapped within the batch sends nothing.
//
// A card that stops waiting (research 28 §5 item 2: T3 Tots' `request.resolved` with `answeredHere`,
// and `stale-request`): when a Bot chat's pending request leaves its row, the thread's chat view says
// how (bot-kit `requestClosure`): answered (from the app: channels answer no card) or stale (its run
// ended with it open, a Stop, a restart). One that a needs-you push or reminder named (`pinged:<id>`)
// gets one quiet follow-up on ntfy and Web Push (`composeClosedPush`/`composeClosedWebPush`: low
// priority; the Bot's tag without renotify, so it takes the needs-you notification's place, the badge
// recounted); every one goes to the channels host (`channel.closed`), which posts one line only where
// its own ping went. Its reminders are cancelled, nothing needs-you is sent for it again, and the push
// log's `closed` list keeps every stale-request (and each pinged answer): the ledger a status digest
// reads. A card still open when the row moved on to another is looked at again with that chat's
// next change. Quiet hours hold a follow-up; presence and the hourly limit never do.
//
// Channels: ntfy (the config's `enabled` with a topic) and Web Push (`webPush`: every subscribed
// browser gets the same batch as one encrypted push, bot-kit `composeWebPush`). Push is on while
// either is. A batch counts as delivered when any channel took it; it is tried again only when
// every channel failed for a passing reason, so a channel that worked never repeats a push.
import * as path from "node:path";

import { listBots } from "../control/bots.mjs";
import { closerOf } from "../control/closers.mjs";
import { seatOf } from "../control/roomSeats.mjs";
import { listRoomSlugs } from "../control/roomStore.mjs";
import { loadHandoffsKit, readLedger } from "../control/handoffs.mjs";
import { readManaged, writeManaged } from "../control/fsguard.mjs";
import { readClock } from "../limits/clock.mjs";
import { importKit } from "../kit.mjs";
import { canonicalPath } from "../paths.mjs";
import { heldChannelMessages } from "../channels/held.mjs";
import { LOG_FILE } from "./config.mjs";

// bot-kit's pure halves, through kit.mjs (the checkout's sources, or the package's bundles).
const { joinBotRecords } = await importKit("bot-kit/bots/directory");
const { needsYou } = await importKit("bot-kit/status");
const {
  allowedBots,
  classifyRun,
  closedKey,
  composeClosedPush,
  composeClosedWebPush,
  composePush,
  composeWebPush,
  dayCounts,
  dueReminders,
  decodePushLog,
  detectPushCandidates,
  handoffWaitingCandidate,
  handoffWaitingDetail,
  EMPTY_PUSH_LOG,
  encodeWebPush,
  markHandled,
  needsYouCount,
  needsYouDetail,
  modelPausedCandidate,
  pausedCandidate,
  ruleSentCandidate,
  pingedKey,
  prunePushLog,
  quietUntil,
  recordClosed,
  recordPush,
  reminderKey,
  requestClosure,
  recordSuppressed,
  seenKey,
  stillRelevant,
  wasHandled,
} = await importKit("bot-kit/notify");
const { sinceText } = await importKit("bot-kit/chat/waiting");

const MAX_BOT_JSON = 256 * 1024;
const MAX_QUEUE = 200;
const ROUTINE_TTL_MS = 60_000;
/** A send that failed for a passing reason (network, 429, 5xx) is tried again after these. */
const RETRY_DELAYS_MS = [30_000, 120_000, 600_000];
const TRANSIENT = new Set(["network", "timeout", "dns_failed"]);
/** How long a push service keeps an undelivered push: a stale "replied" is noise, a waiting card isn't. */
const WEB_PUSH_TTL_S = { replied: 60 * 60, default: 12 * 60 * 60 };
/** Cards that left their chat's row while still open (another card shown), looked at again with its next change. */
const MAX_LINGERING = 200;
const SUBSCRIPTIONS_TTL_MS = 5000;
/** How long the install's time zone is kept between reads of the routine clock. */
const ZONE_TTL_MS = 30_000;

/** Which toggles may want a candidate before its outcome is known (a finished run may turn out a failure or a limit). */
const MAY_WANT = {
  "needs-you": ["needsYou"],
  reminder: ["reminders"],
  "run-failed": ["failed", "limits"],
  "run-done": ["routineDone", "failed", "limits", "replyReady"],
  "auto-paused": ["limits"],
  // A routine the model guard paused waits for the owner: a needs-you push (QA-2 B3 review).
  "model-paused": ["needsYou"],
  // Every send a saved rule allowed in a routine is pushed while push is on (Fable round 1 change 8): no toggle.
  "rule-sent": null,
  // A handoff or an answer that waits for the owner is a needs-you push.
  "handoff-waiting": ["needsYou"],
};
/** The toggle a classified run needs (bot-kit `RunPush` kind). */
const RUN_TOGGLE = { failed: "failed", limit: "limits", done: "routineDone", replied: "replyReady" };

function transient(error) {
  if (TRANSIENT.has(error?.code)) return true;
  if (error?.code === "push_status") return error.reason === "429" || String(error.reason ?? "").startsWith("5");
  const status = /ntfy answered (\d{3})/.exec(String(error?.message ?? ""))?.[1];
  return status !== undefined && (status === "429" || status.startsWith("5"));
}

/**
 * `readConfig()` → the current config (re-read on `reload()`); `readToken()` → the token or null;
 * `send(config, token, message)` publishes (ntfy.mjs); `onDelivery({ at, ok, error, counts })`
 * reports each attempt. `webPush` (optional): `{ subscriptions() → [{ id, endpoint, keys }],
 * send(subscription, bytes, { ttl, urgency, tag }), gone(id), status(id, { ok, error }) }`
 * (worker.mjs wires webpush.mjs and subscriptions.mjs). `readInstallZone()` → the install's time
 * zone or null (the routine clock's). `now`, `setTimer`/`clearTimer` are injectable for tests.
 * `channel` (optional, docs/hld/channels.md §3.5): the third sink, `send(message)` hands the batch,
 * composed like ntfy's at the channel's own privacy, to the channels host; `setChannelSink({ on,
 * privacy })` turns it on and off ("Also send my notifications here"). `closed(event)` (optional)
 * hands it every card that stopped waiting (bot-kit `RequestClosed` plus `slug`, `botName`, `at`).
 */
export function createPushPipeline({
  paths,
  readConfig,
  readToken,
  send,
  webPush = null,
  channel = null,
  reminderDelaysMs = undefined,
  defaultClickOrigin = null,
  batchMs = 4000,
  readInstallZone = async () => (await readClock(paths)).timeZone,
  /** Whether the ledger still has this record waiting for the owner (`which`: the handoff, or its answer). */
  handoffWaiting = async (recordId, which) => {
    const kit = await loadHandoffsKit();
    const read = readLedger(paths, { problemOf: kit.handoffRecordProblem });
    const record = read.records.find((candidate) => candidate.id === recordId);
    return record !== undefined && record.state === (which === "answer" ? "answer-awaiting-owner" : "awaiting-owner");
  },
  /** The Bots (slugs) whose chat holds a handoff or an answer waiting for the owner's tap: they count in the badge (bot-kit `botsWaitingOnOwner`). */
  handoffsWaitingBots = async () => {
    const kit = await loadHandoffsKit();
    return kit.botsWaitingOnOwner(readLedger(paths, { problemOf: kit.handoffRecordProblem }).records);
  },
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  onDelivery = () => {},
  note = () => {},
  /** Epoch ms push was turned on, when that started this worker (notifier.mjs): what ended before is history. */
  pushOnSince = null,
}) {
  let config = readConfig();
  let token = readToken();
  const projects = new Map();
  const threads = new Map();
  /**
   * threadId → { slug, name, home } for every thread of a Bot's project: its home chat and its side
   * chats, routine runs in a fresh chat included (docs/hld/side-chats.md).
   */
  let homes = new Map();
  let lookups = null;
  const queue = new Map();
  let timer = null;
  let timerAt = null;
  let flushing = null;
  let routineCache = { at: 0, titles: new Map() };
  let log = loadLog();
  let subscriptionCache = { at: -Infinity, list: [] };
  let zoneCache = { at: -Infinity, zone: null };
  /** requestId → threadId: cards that left the row still open. */
  const lingering = new Map();

  /** The install's time zone (the owner's), read again at most every 30 s; null while none is set. */
  async function installZone() {
    if (now() - zoneCache.at < ZONE_TTL_MS) return zoneCache.zone;
    let zone = zoneCache.zone;
    try {
      zone = (await readInstallZone()) ?? null;
    } catch {
      // a clock that can't be read keeps the last zone
    }
    zoneCache = { at: now(), zone };
    return zone;
  }

  /** The zone a push tells time in: the install's, else the quiet hours' own, else the server's (undefined). */
  const pushZone = async () => (await installZone()) ?? config.quietHours.timeZone ?? undefined;
  /** The Bots a signed-in tab shows now: `[{ slug, until, attentionAt }]` (the control API's presence). */
  let presence = [];
  let reminderTimer = null;

  /** Whether a presence entry is about this chat of the Bot (an entry without a chat: the home chat). */
  const shows = (entry, slug, threadId) => entry.slug === slug && (entry.threadId === threadId || ((entry.threadId ?? null) === null && homes.get(threadId)?.home === true));

  /** A signed-in tab shows this chat of the Bot now (visible, in use; the report not yet lapsed). A tab on another chat of it holds back nothing. */
  const watched = (slug, threadId) => presence.some((entry) => shows(entry, slug, threadId) && entry.until > now());

  /** The newest attention a current report shows on this chat (a focused tab's input), or null. */
  const attentionOn = (slug, threadId) => {
    let latest = null;
    for (const entry of presence) if (shows(entry, slug, threadId) && entry.until > now() && entry.attentionAt !== null) latest = Math.max(latest ?? 0, entry.attentionAt);
    return latest;
  };

  /**
   * Marks a pending request seen (no push and no reminder for it, ever) when a focused tab showed
   * its Bot and had input after it arrived. A tab merely left open marks nothing.
   */
  function markSeen() {
    const keys = [];
    for (const [threadId, home] of homes) {
      const request = threads.get(threadId)?.pendingRuntimeRequest ?? null;
      if (request === null || wasHandled(log, seenKey(request.id))) continue;
      const attention = attentionOn(home.slug, threadId);
      const arrived = Date.parse(request.createdAt ?? "");
      if (attention !== null && Number.isFinite(arrived) && attention >= arrived) keys.push(seenKey(request.id), `request:${request.id}`);
    }
    if (keys.length === 0) return;
    log = markHandled(log, keys, now());
    saveLog();
  }

  /** The subscribed browsers (re-read at most every 5 s; a reload re-reads at once). */
  function subscriptions() {
    if (webPush === null) return [];
    if (now() - subscriptionCache.at > SUBSCRIPTIONS_TTL_MS) {
      try {
        subscriptionCache = { at: now(), list: webPush.subscriptions() };
      } catch (error) {
        note(`could not read the Web Push subscriptions: ${error.message}`);
        subscriptionCache = { at: now(), list: [] };
      }
    }
    return subscriptionCache.list;
  }
  /** The channels' sink ("Also send my notifications here"): on, and how much it may say. */
  let channelSink = { on: false, privacy: "title-only" };
  const channelOn = () => channel !== null && channelSink.on === true;
  /** Push is on while ntfy is (enabled with a topic), any browser is subscribed, or a channel sink is on. */
  const pushOn = () => config.enabled || subscriptions().length > 0 || channelOn();

  function loadLog() {
    try {
      const raw = readManaged(paths.notificationsDir, [LOG_FILE], { maxBytes: 2 * 1024 * 1024 });
      return raw === null ? EMPTY_PUSH_LOG : prunePushLog(decodePushLog(JSON.parse(raw.toString("utf8"))), now());
    } catch (error) {
      note(`push log unreadable, starting empty (${error.message})`);
      return EMPTY_PUSH_LOG;
    }
  }

  function saveLog() {
    log = prunePushLog(log, now());
    try {
      writeManaged(paths.notificationsDir, [LOG_FILE], `${JSON.stringify(log)}\n`, { mode: 0o600 });
    } catch (error) {
      note(`could not save the push log: ${error.message}`);
    }
  }

  function readSpecs(listing) {
    const specs = new Map();
    for (const entry of listing.bots) {
      if (!entry.folder) continue;
      try {
        const raw = readManaged(listing.root, [entry.botId, "bot.json"], { maxBytes: MAX_BOT_JSON, singleLink: true });
        specs.set(entry.botId, raw === null ? null : raw.toString("utf8"));
      } catch {
        specs.set(entry.botId, null);
      }
    }
    return specs;
  }

  /**
   * Room seats' chats (rooms phase 1, R6): `[{ threadId, slug, room }]`, read straight from each room's
   * files (names and ids only), or from `only` one room's. A room that doesn't read gives nothing: its
   * cards just don't push.
   */
  function roomSeats(only = null) {
    const seats = [];
    if (typeof paths.roomsStateDir !== "string") return seats;
    let slugs = [];
    try {
      slugs = only === null ? listRoomSlugs(paths) : [only];
    } catch {
      return seats;
    }
    for (const room of slugs) {
      try {
        const state = JSON.parse(readManaged(paths.roomsStateDir, [room, "state.json"], { maxBytes: 1024 * 1024, singleLink: true })?.toString("utf8") ?? "null");
        const spec = JSON.parse(readManaged(paths.roomsStateDir, [room, "room.json"], { maxBytes: 1024 * 1024, singleLink: true })?.toString("utf8") ?? "null");
        const name = typeof spec?.name === "string" && spec.name.trim() !== "" ? spec.name.trim().slice(0, 80) : room;
        for (const member of Array.isArray(state?.members) ? state.members : []) {
          if (typeof member?.memberThreadId === "string" && typeof member?.slug === "string") seats.push({ threadId: member.memberThreadId, slug: member.slug, room: name });
        }
      } catch {
        // unreadable: no push for its cards
      }
    }
    return seats;
  }

  /** A seat's card needs the owner like any other: "Writer (Launch crew) needs you", opening the seat's chat (bot-web sends it to its room). */
  const addSeats = (to, seats) => {
    const names = new Map([...to.values()].filter((entry) => entry.home).map((entry) => [entry.slug, entry.name]));
    for (const seat of seats) to.set(seat.threadId, { slug: seat.slug, name: `${names.get(seat.slug) ?? seat.slug} (${seat.room})`, home: false });
  };

  /** Re-joins the Bot listing with the shell: which thread is whose home, and the Bots' names. */
  function refreshBots() {
    let listing;
    try {
      listing = listBots(paths);
    } catch (error) {
      note(`could not list Bots: ${error.message}`);
      return;
    }
    const records = joinBotRecords({ listing, projects: [...projects.values()], threads: [...threads.values()], specs: readSpecs(listing) });
    const next = new Map();
    for (const record of records) {
      if (record.homeThread === null) continue;
      const name = typeof record.spec?.name === "string" && record.spec.name.trim() !== "" ? record.spec.name : record.slug;
      next.set(record.homeThread.id, { slug: record.slug, name, home: true });
      // Its side chats: every other thread of the Bot's project.
      if (record.project === null) continue;
      for (const thread of threads.values()) {
        if (thread.projectId === record.project.id && thread.id !== record.homeThread.id) next.set(thread.id, { slug: record.slug, name, home: false });
      }
    }
    addSeats(next, roomSeats());
    const before = homes;
    homes = next;
    // A card that already waits in a chat known only now is told now (once: the push log and the queue have its key).
    for (const threadId of next.keys()) {
      const thread = before.has(threadId) ? undefined : threads.get(threadId);
      if (thread?.pendingRuntimeRequest) consider(null, thread);
    }
  }

  /**
   * Looks again whose `thread` is, once it has something to tell and nobody is known to have it. One look
   * at its first sight is no answer: the server has a chat before the launcher has written whose it is (a
   * room makes a member's new chat, then names it in its file: roomHost.mjs; a new Bot's chat is pinned
   * after it is made). Its folder says where to look, so a chat of nobody's reads nothing, and a room
   * member's reads that room alone.
   */
  function lookAgain(prev, thread) {
    if (!thread.pendingRuntimeRequest && detectPushCandidates(prev, thread, { now: now(), since: pushOnSince }).length === 0) return;
    const folder = projects.get(thread.projectId)?.workspaceRoot;
    if (typeof folder !== "string") return;
    const seat = seatOf(paths, folder);
    // This chat alone: another one its room names now is told what waits in it by the next full look.
    if (seat !== null) addSeats(homes, roomSeats(seat.room).filter(({ threadId }) => threadId === thread.id));
    else if (canonicalPath(path.dirname(folder)) === canonicalPath(paths.projectsDir)) refreshBots();
  }

  /** Queues a candidate for the next batch when push, a toggle that may want it, and the Bot allow it. */
  function enqueue(candidate, slug, name, chat = null) {
    const toggles = MAY_WANT[candidate.kind];
    if (!pushOn() || (toggles !== null && !toggles.some((toggle) => config.events[toggle]))) return;
    if (candidate.kind === "reminder" && !config.events.needsYou) return;
    if (config.mutedBots.includes(slug)) return;
    // Watched now: nothing at this moment. A pending request becomes seen only with attention (markSeen).
    // A rule's send or fetch is after the fact, an audit line: watching the Bot never holds it back.
    if (candidate.threadId !== null && candidate.kind !== "rule-sent" && watched(slug, candidate.threadId)) {
      if (candidate.kind === "needs-you" || candidate.kind === "reminder") markSeen();
      if (!wasHandled(log, candidate.key)) {
        log = markHandled(log, [candidate.key], now());
        saveLog();
      }
      return;
    }
    if (wasHandled(log, candidate.key) || queue.has(candidate.key)) return;
    if (queue.size >= MAX_QUEUE) {
      note("push queue full; dropping an event");
      return;
    }
    queue.set(candidate.key, { candidate, slug, name, chat, attempts: 0 });
    schedule(now() + batchMs);
  }

  function consider(prev, thread) {
    const home = homes.get(thread.id);
    if (!home || !pushOn()) return;
    if (watched(home.slug, thread.id)) markSeen();
    // A side chat's push opens that chat (`chat`); the home chat's, the Bot.
    for (const candidate of detectPushCandidates(prev, thread, { now: now(), since: pushOnSince })) enqueue(candidate, home.slug, home.name, home.home ? null : thread.id);
    const before = prev?.pendingRuntimeRequest?.id ?? null;
    const after = thread.pendingRuntimeRequest?.id ?? null;
    if (before !== null && before !== after) enqueueClosure(before, thread.id, home);
    for (const [requestId, threadId] of lingering) if (threadId === thread.id && requestId !== after) enqueueClosure(requestId, thread.id, home);
    if (before !== after) scanReminders();
  }

  /** A card left its chat's row: find out at send time how (answered, stale, or still open behind another). */
  function enqueueClosure(requestId, threadId, home) {
    const key = closedKey(requestId);
    if (wasHandled(log, key) || queue.has(key) || queue.size >= MAX_QUEUE) return;
    queue.set(key, { closure: true, candidate: { kind: "request-closed", key, threadId, requestId, at: now() }, slug: home.slug, name: home.name, chat: home.home ? null : threadId, attempts: 0 });
    schedule(now() + batchMs);
  }

  /**
   * One card that left its row: how it closed (the chat view), its follow-up where a push named it,
   * the channels host told, its reminders cancelled, the ledger noted. Throws while T3 can't be asked.
   */
  async function closeOne(entry) {
    const { requestId, threadId, key } = entry.candidate;
    // Who closed it, when the launcher knows (closers.mjs): never "the app" by default.
    const outcome = requestClosure(await lookups.threadChat(threadId), requestId, { answeredFrom: closerOf(paths, entry.slug, requestId) });
    queue.delete(key);
    if (outcome === null) {
      lingering.set(requestId, threadId);
      if (lingering.size > MAX_LINGERING) lingering.delete(lingering.keys().next().value);
      return;
    }
    lingering.delete(requestId);
    const event = { ...outcome, threadId };
    const pinged = wasHandled(log, pingedKey(requestId));
    log = markHandled(log, [key, reminderKey(requestId, 1), reminderKey(requestId, 2), `request:${requestId}`], now());
    if (event.kind === "stale-request" || pinged) log = recordClosed(log, { event: event.kind, requestId, bot: entry.slug, threadId, answeredFrom: event.answeredFrom, how: event.how, pinged }, now());
    saveLog();
    // Anything still queued about it (a reminder) is moot.
    for (const [other, queued] of queue) if (!queued.closure && queued.candidate.requestId === requestId) queue.delete(other);
    if (pinged) await deliverClosed({ slug: entry.slug, name: entry.name, chat: entry.chat, event });
    // The channels host posts a line only where its own ping went (and stays quiet where it was answered: `answeredHere`).
    if (typeof channel?.closed === "function") {
      try {
        await channel.closed({ ...event, slug: entry.slug, botName: entry.name, at: now() });
      } catch (error) {
        note(`could not tell the channels a card closed: ${error?.message ?? error}`);
      }
    }
  }

  /** The quiet follow-up on ntfy and Web Push: best effort, once (never retried, never counted against the hourly limit). */
  async function deliverClosed(item) {
    if (config.enabled) {
      try {
        await send(config, token, composeClosedPush(item, { privacy: config.privacy, clickOrigin: config.clickOrigin ?? defaultClickOrigin }));
      } catch (error) {
        note(`a card's follow-up push failed: ${error?.message ?? error}`);
      }
    }
    const browsers = subscriptions();
    if (webPush === null || browsers.length === 0) return;
    const payload = composeClosedWebPush(item, { privacy: config.privacy, badge: await botsNeedingYou(), at: new Date(now()).toISOString() });
    const bytes = encodeWebPush(payload);
    for (const subscription of browsers) {
      try {
        await webPush.send(subscription, bytes, { ttl: WEB_PUSH_TTL_S.default, urgency: "normal", tag: payload.tag });
        webPush.status(subscription.id, { ok: true, error: null });
      } catch (error) {
        webPush.status(subscription.id, { ok: false, error: String(error?.message ?? error) });
        if (error?.code === "push_gone") {
          webPush.gone(subscription.id);
          subscriptionCache = { at: -Infinity, list: [] };
        }
      }
    }
  }

  /**
   * Queues the reminders now due for every home thread (bot-kit `dueReminders`), marks the ones
   * long past as handled, and looks again when the next comes due. Push off, needs-you off or
   * reminders off: nothing, and no timer.
   */
  function scanReminders() {
    if (reminderTimer !== null) clearTimer(reminderTimer);
    reminderTimer = null;
    if (!pushOn() || !config.events.needsYou || config.events.reminders === false) return;
    let nextAt = null;
    const stale = [];
    for (const [threadId, home] of homes) {
      const thread = threads.get(threadId);
      if (!thread?.pendingRuntimeRequest) continue;
      const found = dueReminders(thread, { now: now(), handled: (key) => wasHandled(log, key) || queue.has(key), ...(reminderDelaysMs ? { delaysMs: reminderDelaysMs } : {}) });
      stale.push(...found.stale);
      for (const candidate of found.due) enqueue(candidate, home.slug, home.name, home.home ? null : threadId);
      if (found.nextAt !== null) nextAt = nextAt === null ? found.nextAt : Math.min(nextAt, found.nextAt);
    }
    if (stale.length > 0) {
      log = markHandled(log, stale, now());
      saveLog();
    }
    if (nextAt !== null) {
      reminderTimer = setTimer(() => {
        reminderTimer = null;
        scanReminders();
      }, Math.max(1000, nextAt - now()));
    }
  }

  /** The Bot's display name by slug (its home thread's record), else the slug. */
  const nameOf = (slug) => [...homes.values()].find((home) => home.slug === slug)?.name ?? slug;

  function schedule(at) {
    if (timer !== null && timerAt !== null && timerAt <= at) return;
    if (timer !== null) clearTimer(timer);
    timerAt = at;
    timer = setTimer(() => {
      timer = null;
      timerAt = null;
      void flush();
    }, Math.max(0, at - now()));
  }

  async function routineTitle(id) {
    // Stale, or a routine made since the last read (a miss re-reads, at most every 2 s).
    const miss = !routineCache.titles.has(id) && now() - routineCache.at > 2000;
    if (miss || now() - routineCache.at > ROUTINE_TTL_MS) {
      try {
        const routines = await lookups.routines();
        routineCache = { at: now(), titles: new Map(routines.map((routine) => [routine.id, routine.title])) };
      } catch {
        // the title is a nicety
      }
    }
    return routineCache.titles.get(id) ?? null;
  }

  /** Lookups for one queued event: null to drop it, else the PushItem. Throws while T3 can't be asked. */
  async function itemFor(entry) {
    const { candidate } = entry;
    const base = { slug: entry.slug, name: entry.name, event: candidate, ...(entry.chat ? { chat: entry.chat } : {}) };
    if (candidate.kind === "needs-you" || candidate.kind === "reminder") {
      if (config.privacy === "title-only") return base;
      const preview = await lookups.pendingPreview(candidate.threadId, candidate.requestId).catch(() => null);
      const zone = candidate.kind === "reminder" ? await pushZone() : undefined;
      const since = candidate.kind === "reminder" ? sinceText(candidate.since, now(), { locale: "en-US", ...(zone ? { timeZone: zone } : {}) }) : null;
      return { ...base, detail: needsYouDetail(candidate.requestKind, preview), ...(since ? { since } : {}) };
    }
    if (candidate.kind === "auto-paused") return config.events.limits ? base : null;
    if (candidate.kind === "model-paused") return config.events.needsYou ? base : null;
    if (candidate.kind === "handoff-waiting") {
      // Tapped since (here or on another device): nothing to send.
      if (!(await handoffWaiting(candidate.recordId, candidate.which).catch(() => false))) return null;
      return config.privacy === "title-only" ? base : { ...base, detail: handoffWaitingDetail(candidate) };
    }
    if (candidate.kind === "rule-sent") return config.privacy === "title-only" ? { ...base, event: { ...candidate, detail: null } } : base;
    // What the run says (its outcome in the chat view), and whether that event is wanted.
    const chat = await lookups.threadChat(candidate.threadId);
    const zone = await pushZone();
    const { push, routineId } = classifyRun(chat, candidate.runId, {
      failedInT3: candidate.kind === "run-failed",
      replyReady: config.events.replyReady === true,
      ...(zone ? { timeZone: zone } : {}),
    });
    // A reply that hands back counts toward the badge (status needsYou) until the owner writes again.
    if (push?.asksYou === true) handBacks.set(entry.slug, now());
    if (push === null || !config.events[RUN_TOGGLE[push.kind]]) return null;
    if (routineId === null) return { ...base, run: push, routine: null };
    return { ...base, run: push, routine: { title: config.privacy === "title-only" ? null : await routineTitle(routineId) } };
  }

  /** Bot → when its newest hand-back reply came (the runs this pipeline classified). */
  const handBacks = new Map();

  /**
   * Bots that need you (the app badge), by bot-kit status `needsYou`, as bot-web counts them: one
   * each, whichever of its chats waits on a request, a handoff or answer waiting for your tap (the
   * ledger's; one it can't read adds none), a channel message held for you, or a hand-back reply of
   * the last day.
   */
  const botsNeedingYou = async () => {
    const bySlug = new Map();
    for (const [threadId, home] of homes) {
      const thread = threads.get(threadId);
      if (thread) bySlug.set(home.slug, [...(bySlug.get(home.slug) ?? []), thread]);
    }
    const known = new Set([...homes.values()].map((home) => home.slug));
    const waiting = await handoffsWaitingBots().catch(() => new Set());
    let held = new Map();
    try {
      held = heldChannelMessages(paths);
    } catch {
      // no channels here: nothing held
    }
    return [...known].filter((slug) => needsYou({ cards: needsYouCount(bySlug.get(slug) ?? []), handoffs: waiting.has(slug) ? 1 : 0, heldMessages: held.get(slug) ?? 0, handBackAt: handBacks.get(slug) ?? null }, now())).length;
  };

  /**
   * One batch to every channel that is on. `delivered`: some channel took it; `again`: none did,
   * and every failure was a passing one (network, 429, 5xx), so the batch may be tried again.
   */
  async function deliver(batch) {
    const failures = [];
    let delivered = false;
    // One needs-you count across every Bot (status needsYou): the badge, and every surface's "N Bots need you".
    const needing = await botsNeedingYou().catch(() => 0);
    if (config.enabled) {
      const message = composePush(batch, { privacy: config.privacy, clickOrigin: config.clickOrigin ?? defaultClickOrigin, needsYou: needing });
      try {
        await send(config, token, message);
        delivered = true;
      } catch (error) {
        failures.push(error);
      }
    }
    const browsers = subscriptions();
    if (webPush !== null && browsers.length > 0) {
      const newest = Math.max(...batch.map((item) => item.event.at));
      const payload = composeWebPush(batch, { privacy: config.privacy, badge: needing, at: new Date(Number.isFinite(newest) ? newest : now()).toISOString() });
      const bytes = encodeWebPush(payload);
      const options = {
        ttl: WEB_PUSH_TTL_S[payload.kind] ?? WEB_PUSH_TTL_S.default,
        urgency: payload.renotify ? "high" : "normal",
        // The worker keys the Topic with the install's secret (webpush.mjs pushTopic).
        tag: payload.tag,
      };
      for (const subscription of browsers) {
        try {
          await webPush.send(subscription, bytes, options);
          delivered = true;
          webPush.status(subscription.id, { ok: true, error: null });
        } catch (error) {
          failures.push(error);
          webPush.status(subscription.id, { ok: false, error: String(error?.message ?? error) });
          if (error?.code === "push_gone") {
            webPush.gone(subscription.id);
            subscriptionCache = { at: -Infinity, list: [] };
          }
        }
      }
    }
    if (channelOn()) {
      try {
        // Its own privacy (title-only unless the owner chose more); the host posts it to the paired DM only.
        // The cards it names, so the channels host posts each card once (it pings a channel run's cards itself).
        const requestIds = batch.map((item) => item.event?.requestId).filter((id) => typeof id === "string");
        await channel.send(composePush(batch, { privacy: channelSink.privacy === "full" ? "summary" : channelSink.privacy, clickOrigin: config.clickOrigin ?? defaultClickOrigin, needsYou: needing }), requestIds);
        delivered = true;
      } catch (error) {
        failures.push(error);
      }
    }
    if (!delivered && failures.length === 0) return { delivered: false, error: new Error("no channel is on"), again: false };
    return { delivered, error: failures[0] ?? null, again: !delivered && failures.every(transient) };
  }

  async function flush() {
    if (flushing) return flushing;
    flushing = flushOnce().finally(() => {
      flushing = null;
    });
    return flushing;
  }

  async function flushOnce() {
    if (queue.size === 0) return;
    const at = now();
    if (!pushOn()) {
      queue.clear();
      return;
    }
    // Quiet hours set without a zone are the owner's, not the server's.
    const quietEnd = quietUntil(at, config.quietHours, (await installZone()) ?? undefined);
    if (quietEnd !== null) return schedule(quietEnd + 1000);
    const due = [...queue.values()].filter((entry) => (entry.retryAt ?? 0) <= at);
    if (due.length === 0) return;
    if (lookups === null) return schedule(at + 5000);
    const items = [];
    const done = [];
    // Cards that stopped waiting first: what is still queued about them goes with them.
    for (const entry of due.filter((candidate) => candidate.closure === true)) {
      try {
        await closeOne(entry);
      } catch (error) {
        note(`lookup failed (${error?.message ?? error}); retrying`);
        return schedule(now() + 5000);
      }
    }
    for (const entry of due) {
      if (entry.closure === true || !queue.has(entry.candidate.key)) continue;
      const key = entry.candidate.key;
      const current = threads.get(entry.candidate.threadId) ?? null;
      if (!stillRelevant(entry.candidate, current) || config.mutedBots.includes(entry.slug)) {
        queue.delete(key);
        done.push(key);
        continue;
      }
      // Watched since it was queued: nothing to send now (seen only with attention: markSeen). Never a rule's use.
      if (entry.candidate.threadId !== null && entry.candidate.kind !== "rule-sent" && watched(entry.slug, entry.candidate.threadId)) {
        if (entry.candidate.kind === "needs-you" || entry.candidate.kind === "reminder") markSeen();
        queue.delete(key);
        done.push(key);
        continue;
      }
      let item;
      try {
        item = await itemFor(entry);
      } catch (error) {
        // T3 could not be asked (a reconnect): try again shortly.
        note(`lookup failed (${error?.message ?? error}); retrying`);
        log = markHandled(log, done, now());
        return schedule(now() + 5000);
      }
      if (item === null) {
        queue.delete(key);
        done.push(key);
        continue;
      }
      items.push({ entry, item });
    }
    const allowed = allowedBots(log, [...new Set(items.map(({ item }) => item.slug))], now(), config.maxPerBotPerHour);
    // A rule's send or fetch is never dropped by the hourly limit (each rule is capped at 20 a day
    // already); quiet hours hold it, like everything, until they end (above).
    const exempt = (item) => item.event.kind === "rule-sent";
    const held = items.filter(({ item }) => !allowed.has(item.slug) && !exempt(item));
    const sending = items.filter(({ item }) => allowed.has(item.slug) || exempt(item));
    for (const { entry } of held) queue.delete(entry.candidate.key);
    log = recordSuppressed(log, held.map(({ item, entry }) => ({ bot: item.slug, key: entry.candidate.key })), now());
    log = markHandled(log, [...done, ...held.map(({ entry }) => entry.candidate.key)], now());
    if (sending.length === 0) return saveLog();
    const batch = sending.map(({ item }) => item);
    const { delivered, error, again } = await deliver(batch);
    if (delivered) {
      for (const { entry } of sending) queue.delete(entry.candidate.key);
      log = recordPush(log, sending.map(({ item }) => item.slug), now());
      log = markHandled(log, sending.map(({ entry }) => entry.candidate.key), now());
      // The cards a push named: their follow-up goes where this went once they stop waiting.
      log = markHandled(log, sending.flatMap(({ item }) => (item.event.kind === "needs-you" || item.event.kind === "reminder" ? [pingedKey(item.event.requestId)] : [])), now());
      saveLog();
      onDelivery({ at: now(), ok: true, error: null, counts: dayCounts(log, now()) });
    } else {
      for (const { entry } of sending) {
        entry.attempts += 1;
        if (!again || entry.attempts > RETRY_DELAYS_MS.length) {
          queue.delete(entry.candidate.key);
          log = markHandled(log, [entry.candidate.key], now());
        } else {
          entry.retryAt = now() + RETRY_DELAYS_MS[entry.attempts - 1];
        }
      }
      saveLog();
      note(`push failed: ${error?.message ?? error}`);
      onDelivery({ at: now(), ok: false, error: String(error?.message ?? error), counts: dayCounts(log, now()) });
    }
    const next = [...queue.values()].map((entry) => entry.retryAt ?? now()).toSorted((a, b) => a - b)[0];
    if (next !== undefined) schedule(next);
  }

  return {
    /** One shell item (adapter `ShellItemView`). */
    handleItem(item) {
      switch (item.kind) {
        case "snapshot": {
          const previous = new Map(threads);
          projects.clear();
          for (const project of item.projects) projects.set(project.id, project);
          threads.clear();
          for (const thread of item.threads) threads.set(thread.id, thread);
          refreshBots();
          // After a reconnect the last known summaries are the baseline; the first time, nothing is.
          for (const thread of item.threads) consider(previous.get(thread.id) ?? null, thread);
          scanReminders();
          return;
        }
        case "project":
          projects.set(item.project.id, item.project);
          refreshBots();
          return;
        case "project-removed":
          projects.delete(item.projectId);
          refreshBots();
          return;
        case "thread": {
          const prev = threads.get(item.thread.id) ?? null;
          threads.set(item.thread.id, item.thread);
          // The owner wrote since a hand-back: it no longer waits on them.
          const owner = homes.get(item.thread.id)?.slug;
          const since = owner === undefined ? undefined : handBacks.get(owner);
          if (since !== undefined && Date.parse(item.thread.latestUserMessageAt ?? "") > since) handBacks.delete(owner);
          // A new home thread (a Bot just made) is found once its project is a Bot's.
          if (!homes.has(item.thread.id)) {
            if (prev === null) refreshBots();
            else lookAgain(prev, item.thread);
          }
          consider(prev, item.thread);
          return;
        }
        case "thread-removed":
          threads.delete(item.threadId);
          return;
        default:
          return;
      }
    },
    /**
     * One event of the limits worker (events.mjs `onLimitEvent`, forwarded by the notifier): a
     * pause becomes one push ("<Bot> paused automatic work: 48 runs today"); resumes push nothing.
     * A routine the model guard paused is one needs-you push per routine and model.
     */
    handleLimitEvent(event) {
      const candidate = pausedCandidate(event ?? {}, now()) ?? modelPausedCandidate(event ?? {}, now());
      if (candidate === null) return;
      enqueue(candidate, event.botId, nameOf(event.botId));
    },
    /**
     * One send or fetch a saved rule allowed in a routine's run (control/ruleEvents.mjs, forwarded
     * by the notifier): one push each ("<Bot> used a saved rule — send to sam@acme.example in a
     * routine"). No toggle, presence or hourly limit holds it back; quiet hours delay it.
     */
    handleRuleEvent(event) {
      const candidate = ruleSentCandidate(event ?? {}, now());
      if (candidate === null) return;
      enqueue(candidate, event.botId, nameOf(event.botId));
    },
    /**
     * A card the handoff worker made wait for the owner (control/handoffEvents.mjs, forwarded by the
     * notifier): "<Bot> needs you — a handoff to <other> waits for you", opening that Bot's chat.
     */
    handleHandoffEvent(event) {
      const candidate = handoffWaitingCandidate(event ?? {}, now());
      if (candidate === null) return;
      const home = homes.get(candidate.threadId);
      enqueue(candidate, event.botId, nameOf(event.botId), home && !home.home ? candidate.threadId : null);
    },
    /** The Bots a signed-in tab shows now (`[{ slug, until, attentionAt }]`, from the control API through the notifier). */
    /** The channels' sink switched (the notifier, from channels/service.mjs `pushSink`). */
    setChannelSink(next) {
      channelSink = { on: next?.on === true, privacy: ["title-only", "summary", "full"].includes(next?.privacy) ? next.privacy : "title-only" };
    },
    setPresence(list) {
      presence = (Array.isArray(list) ? list : [])
        .filter((entry) => typeof entry?.slug === "string" && Number.isFinite(entry?.until))
        .map((entry) => ({ slug: entry.slug, threadId: typeof entry.threadId === "string" ? entry.threadId : null, until: entry.until, attentionAt: Number.isFinite(entry.attentionAt) ? entry.attentionAt : null }));
      markSeen();
    },
    /** Looks for due reminders now (the timer does this by itself; tests call it). */
    scanReminders,
    /** The open session's lookups (watchShell `onOpen`), or null while disconnected. */
    setLookups(next) {
      lookups = next;
      if (next !== null && queue.size > 0) schedule(now());
    },
    /** Re-reads the config and token (after a PUT); a disabled config drops the queue. */
    reload() {
      config = readConfig();
      token = readToken();
      subscriptionCache = { at: -Infinity, list: [] };
      if (!pushOn()) queue.clear();
      refreshBots();
      scanReminders();
    },
    /** Sends what is due now (tests). */
    flush,
    /** Bots whose home thread is watched (tests, status). */
    homes: () => new Map([...homes].filter(([, entry]) => entry.home).map(([threadId, entry]) => [threadId, { slug: entry.slug, name: entry.name }])),
    /** Every Bot thread the pipeline watches, side chats included (tests). */
    botThreads: () => new Map(homes),
    queued: () => [...queue.keys()],
    stop() {
      if (timer !== null) clearTimer(timer);
      timer = null;
      if (reminderTimer !== null) clearTimer(reminderTimer);
      reminderTimer = null;
      saveLog();
    },
    logPath: () => path.join(paths.notificationsDir, LOG_FILE),
  };
}
