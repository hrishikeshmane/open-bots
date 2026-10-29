// Handoffs, phase 1: the worker (docs/hld/handoffs-rooms.md §2.4-§2.11 and "Phase 1 measurements";
// Fable r1). It runs in the launcher with the launcher's own T3 session (limits/t3.mjs, the
// rules answerer's: `orchestration:read` + `orchestration:operate`) and keeps working with every
// tab closed. It is the ledger's only writer.
//
//   watch     T3's shell; when a Bot's home chat finishes a run, read it and take every NEW
//             `openbots-handoff` block of a finished reply (bot-kit handoffs `parseHandoffBlock`),
//             never one from a user message, a tool result or an envelope's text, never one in a
//             reply from before this install enabled handoffs (the backfill bound);
//   admit     bot-kit `admitHandoff`: depth 1, caps, the pair-loop guard, one open per pair, the
//             sender's identity-bound pair rule (owner-started chains only), else the owner's tap;
//   deliver   reserve (T3 `defer_start`), restart (detach every live session while the
//             reservation holds the chat), verify, release, verify (adapter delivery.ts): the
//             handoff run starts fresh or not at all ("couldn't start it fresh"); the same for an
//             answer into the sender's chat. A reservation not released within 30 s is cut;
//   track     the target's handoff run: when it ends, its final reply waits for the owner's tap
//             (every answer, Fable r1 change 3);
//   sweep     expiry, deleted Bots, and reservations the ledger doesn't hold (a launcher that died
//             mid-delivery): interrupted, recorded.
// Files are copied, never shared by path: each one read from the sender's `out/` and uploaded
// into the target's `inbox/` as `from-<sender>-<name>` through files.mjs (the upload guards and
// quota). Nothing here answers an approval card.
import * as crypto from "node:crypto";

import { channelChatEntries } from "../channels/config.mjs";
import { importKit } from "../kit.mjs";
import { loadScriptClient } from "../limits/kit.mjs";
import { modelBlocked } from "../limits/models.mjs";
import { readBotsModels } from "./botsSettings.mjs";
import * as Bots from "./bots.mjs";
import { deleteBotChat } from "./chatsApi.mjs";
import { readOutFile, uploadFile } from "./files.mjs";
import { deliverFresh } from "./freshDelivery.mjs";
import { underRoomsRoot } from "./roomSeats.mjs";
import { emitHandoffEvent } from "./handoffEvents.mjs";
import { ledgerAttribution, ledgerNearLimit, loadHandoffsKit, namedChatIds, readHandoffSettings, readLedger, repairLedger, writeHandoffSettings, writeLedger } from "./handoffs.mjs";
import { addRule, HANDOFF_RULE_SCOPE, recordRuleUse, usableRules } from "./rules.mjs";
import { isUnauthorized, watchFailureMatters } from "../serverGuard.mjs";

let deliveryKit = null;
const loadDeliveryKit = () => (deliveryKit ??= importKit("t3-adapter/delivery"));

/** How often open records are looked at (and the sweep runs), and the longest a delivery's checks wait. */
export const HANDOFF_TICK_MS = 2_000;
/** Run statuses after which a reply's block may be read (a held queue doesn't wait for it). */
const SCAN_SETTLED = new Set(["completed", "failed", "cancelled", "interrupted", "rolled_back", "queued"]);
/** How many ticks a chat is read again while its view catches up with the shell (~30 s). */
const RESCAN_TRIES = 15;
export const HANDOFF_SWEEP_MS = 15_000;
/** A reply older than this when first seen becomes an expired record, never a card that waits. */
export const BACKFILL_WINDOW_MS = 24 * 60 * 60_000;
/** A Bot keeps the chats of its newest this many closed handoffs (archived); older ones are deleted (Fable side chats change 3). */
export const KEEP_CLOSED_HANDOFF_CHATS = 20;
/** And none older than this: a day before the ledger forgets a finished record (30 days), so no chat outlives its record. */
export const CLOSED_HANDOFF_CHAT_MS = 29 * 24 * 60 * 60_000;

const nowIso = (ms) => new Date(ms).toISOString();
const newRecordId = () => `ho_${crypto.randomBytes(8).toString("hex")}`;
const newNonce = () => crypto.randomBytes(4).toString("hex");

/** A Bot's display name: its bot.json `name`, else its project's title, else the slug (bots.mjs, shared with channels). */
export const botName = (paths, botId, fallback = null) => Bots.botDisplayName(paths, botId, fallback);

/** The Bots that may send or receive: a stored state with its project, home chat and identity. */
export function handoffBots(paths, titles = new Map()) {
  return Bots.listBots(paths)
    .bots.filter((bot) => bot.state && typeof bot.state.projectId === "string" && typeof bot.state.homeThreadId === "string")
    .map((bot) => ({
      botId: bot.botId,
      projectId: bot.state.projectId,
      homeThreadId: bot.state.homeThreadId,
      identity: Bots.botIdentityOf(bot.state),
      name: botName(paths, bot.botId, titles.get(bot.state.projectId) ?? null),
    }))
    .filter((bot) => bot.identity !== null);
}

/** The sender's active pair rule for `to` (bound to `to`'s identity now), or null. Broken store: null (the card asks). */
export function pairRule(paths, from, to) {
  const usable = usableRules(paths, from.botId, { identity: from.identity });
  if (!usable.ok) return null;
  return usable.rules.find((rule) => rule.kind === "handoff" && rule.suspended === undefined && rule.match.to === to.botId && rule.match.toIdentity === to.identity && rule.match.scope === HANDOFF_RULE_SCOPE) ?? null;
}

/** Connector apps a run called (card copy only): `connectors.gmail_…`, `mcp__connectors__gmail_…`. */
export function usedApps(items, runId) {
  const apps = new Set();
  for (const item of items) {
    if (item.runId !== runId || item.kind !== "tool") continue;
    const raw = String(item.toolName ?? "");
    const source = item.toolSource?.key ?? null;
    const tool = /^mcp__connectors__(.+)$/.exec(raw)?.[1] ?? /^connectors[.:/](.+)$/.exec(raw)?.[1] ?? (source === "mcp:connectors" ? raw : null);
    if (tool) apps.add(tool.split("_")[0]);
  }
  return [...apps].sort();
}

/**
 * The worker. `session`: the launcher's cached T3 session; `watch` (tests): replaces the adapter's
 * `watchShell`; `limits` (optional): the limits service (`botStatus`), so a Bot at its cap on
 * automatic work receives nothing; `timeZone`: the install's (the owner's) zone, for the daily caps.
 */
export function createHandoffWorker({
  paths,
  t3Url,
  session,
  log = () => {},
  watch = null,
  now = () => Date.now(),
  /** The owner's zone: a string, or `async () => zone` (the routine clock's, read when needed). */
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  limits = null,
  tickMs = HANDOFF_TICK_MS,
  sweepMs = HANDOFF_SWEEP_MS,
  reservationTimeoutMs = null,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref?.()),
  /** A card that now waits for the owner (handoffEvents.mjs): the notifier pushes it, the needs-you class. */
  onEvent = (event) => emitHandoffEvent(event, log),
  /** The host's models now (botsSettings `readBotsModels`): a chat on a model this host can't run receives nothing (limits/models.mjs). */
  readModels = () => readBotsModels(paths),
  /**
   * The launcher's one-off T3 session (limits/t3.mjs t3Connector): each delivery goes into a new
   * side chat of the receiving Bot made through it (as built, below). Null (tests of the older
   * behavior): into the home chat.
   */
  connect = null,
}) {
  let stopping = false;
  let controller = null;
  let lookups = null;
  let timer = null;
  let lastSweep = 0;
  /** The ledger's problem while it can't be read (nothing is delivered then). */
  let problem = null;
  const projects = new Map();
  const threads = new Map();
  /** Per home thread: the shell signature last scanned. */
  const scanned = new Map();
  const toScan = new Set();
  /** Per home thread: ticks it was read again while the chat view caught up with the shell. */
  const rescans = new Map();
  /** Records a delivery is running for now (their reservation is the worker's own). */
  const inflight = new Set();
  /** Stop asked for while a delivery runs. */
  const stopAsked = new Set();
  /** Server-made runs the ledger doesn't name (unattributed): automatic work (Fable r1 change 6). */
  const unattributed = new Map();
  /**
   * Per home thread: the highest ordinal of a started run the scans have seen (in memory; the first
   * scan after start only sets it). A run above it is new, so one whose message is already out of the
   * server's view (a burst deeper than the view between two scans) counts, failing closed.
   */
  const marks = new Map();
  /** Per home thread: the shell signature last counted while the ledger couldn't be read. */
  const countedBroken = new Map();
  /** Per home thread: the runs seen in view or waiting in the queue, and their origin then (the newest 2,000). */
  const judged = new Map();
  /** Per thread: the shell's last user message time (a new one, queued too, gets the chat read). */
  const messagedAt = new Map();
  /** Bots whose daily cap on new records was logged (once a run of the launcher). */
  const capLogged = new Set();
  /**
   * The settings' pause as last read or set (Fable as-built r1 F2): while it holds, nothing is
   * reserved, released or delivered, and a reservation in flight is withdrawn (its record stays queued).
   */
  let paused = false;
  let queue = Promise.resolve();
  /** Runs `task` after everything before it (the ledger has one writer). */
  const enqueue = (task) => {
    const result = queue.then(task, task);
    queue = result.catch(() => {});
    return result;
  };

  const zoneNow = async () => (typeof timeZone === "function" ? await timeZone() : timeZone);
  const kits = async () => {
    const [kit, delivery] = await Promise.all([loadHandoffsKit(), loadDeliveryKit()]);
    return { kit, delivery };
  };
  const ledgerNow = (kit) => readLedger(paths, { problemOf: kit.handoffRecordProblem });
  /** The ledger's warning as last logged: one line when it starts (ledgerNearLimit), none again until it clears. */
  let nearLimit = null;
  const ledgerWarning = (kit) => {
    const warning = ledgerNearLimit(paths, ledgerNow(kit));
    if (warning !== null && nearLimit === null) log(`handoffs: ${warning}`);
    nearLimit = warning;
    return warning;
  };
  const save = (kit, records, chats) => {
    const kept = writeLedger(paths, records, { problemOf: kit.handoffRecordProblem, nowMs: now(), openStates: kit.OPEN_HANDOFF_STATES, chats });
    ledgerWarning(kit);
    return kept;
  };
  /**
   * Reads, changes, writes: one step of the single writer. `change(records, kit, chats)` returns the
   * records, `{ records?, chats? }` (the named chats: security review B1), or null for no change.
   */
  const update = (change) =>
    enqueue(async () => {
      const { kit } = await kits();
      const ledger = ledgerNow(kit);
      if (ledger.status === "broken") throw Object.assign(new Error(`the handoff ledger can't be read (${ledger.reason})`), { status: 503 });
      const chats = ledger.chats ?? [];
      const next = await change(ledger.records, kit, chats);
      if (next === null || next === ledger.records) return ledger.records;
      if (Array.isArray(next)) return save(kit, next, chats);
      return save(kit, next.records ?? ledger.records, next.chats ?? chats);
    });
  /** `chats` with `threadId` named for `botId`'s record `recordId` (once: an earlier name stays). */
  const naming = (chats, { threadId, botId, recordId }) => (chats.some((chat) => chat.threadId === threadId) ? chats : [...chats, { threadId, botId, recordId, at: nowIso(now()), archivedAt: null, deletedAt: null }]);
  const replace = (records, record) => records.map((candidate) => (candidate.id === record.id ? record : candidate));

  const settingsNow = async () => {
    const { kit } = await kits();
    const read = readHandoffSettings(paths, { normalize: kit.normalizeHandoffSettings });
    if (read.enabledAt === null && read.problem === null) {
      // First run on this install: from now on blocks become cards (none from before: the backfill bound).
      const enabledAt = nowIso(now());
      writeHandoffSettings(paths, { settings: read.settings, enabledAt });
      return { ...read, enabledAt };
    }
    return read;
  };

  const titles = () => new Map([...projects.values()].map((project) => [project.id, project.title]));
  const botsNow = () => handoffBots(paths, titles());

  /** Why `bot` receives nothing now (its cap on automatic work), or null. */
  async function pausedReason(bot) {
    if (limits === null) return null;
    try {
      const status = await limits.botStatus(bot.botId);
      if (status.today.automaticRuns >= status.limits.runsPerDay) return `${bot.name} reached its daily cap on automatic work; it takes handoffs again tomorrow.`;
      if (status.pause !== null) return `${bot.name}'s automatic work is paused for today.`;
    } catch {
      return null;
    }
    return null;
  }

  // ---- watch: the shell, and new blocks in finished replies ------------------------------------

  /**
   * One consumer per thread (rooms phase 1 R5a, Fable rooms r1 change 1): a thread whose project is
   * under the rooms root is a room seat's, the room host's alone. The worker never reads its blocks,
   * delivers into it, sweeps it or counts its runs, whatever any BotState says.
   */
  const isSeatThread = (threadId) => {
    const thread = threads.get(threadId);
    const project = thread === undefined ? undefined : projects.get(thread.projectId);
    return project !== undefined && underRoomsRoot(paths, project.workspaceRoot);
  };
  const homeOf = (threadId, bots) => (isSeatThread(threadId) ? null : (bots.find((bot) => bot.homeThreadId === threadId) ?? null));

  function onItem(item) {
    if (item.kind === "snapshot") {
      projects.clear();
      threads.clear();
      for (const project of item.projects) projects.set(project.id, project);
      for (const thread of item.threads) threads.set(thread.id, thread);
    } else if (item.kind === "project") projects.set(item.project.id, item.project);
    else if (item.kind === "project-removed") projects.delete(item.projectId);
    else if (item.kind === "thread-removed") threads.delete(item.threadId);
    else if (item.kind !== "thread") return;
    const list = item.kind === "snapshot" ? item.threads : item.kind === "thread" ? [item.thread] : [];
    for (const thread of list) {
      threads.set(thread.id, thread);
      // A room seat's chat is the room host's (R5a): never read here.
      if (isSeatThread(thread.id)) continue;
      // A finished run in a chat: look at it (only home chats of Bots get read).
      const signature = `${thread.latestRunId ?? ""}|${thread.activeRunId ?? ""}`;
      if (thread.activeRunId === null && scanned.get(thread.id) !== signature) toScan.add(thread.id);
      // A new message, though the chat works (it waits in the queue): read it while it is in view.
      const messaged = thread.latestUserMessageAt ?? null;
      if (messaged !== null && messagedAt.get(thread.id) !== messaged) {
        messagedAt.set(thread.id, messaged);
        toScan.add(thread.id);
      }
    }
  }

  const userMessagesInView = (chat) => new Set(chat.items.filter((item) => item.kind === "user").map((item) => item.messageId));
  const isRoutineRun = (run) => typeof run.scheduledTaskId === "string" && run.scheduledTaskId !== "";
  function remember(threadId, runId, origin) {
    const seen = judged.get(threadId) ?? new Map();
    judged.set(threadId, seen);
    seen.delete(runId);
    seen.set(runId, origin);
    if (seen.size > 2000) seen.delete(seen.keys().next().value);
  }

  /** Runs to read the older history for before counting: started, new (above the mark), out of view, never seen, no routine's. */
  function unseenRuns(threadId, chat) {
    const mark = marks.get(threadId);
    if (mark === undefined) return [];
    const seen = judged.get(threadId);
    const inView = userMessagesInView(chat);
    return chat.runs.filter((run) => run.startedAt && Number.isInteger(run.ordinal) && run.ordinal > mark && !isRoutineRun(run) && !inView.has(run.userMessageId) && !seen?.has(run.id));
  }

  /**
   * Notes a Bot chat's runs nobody can attribute, as automatic work (Fable r1 change 6).
   * `judge(run, message)` is the run's origin by the ledger (`message`: who made it, when it isn't
   * in the chat's items), or null when the ledger can't be read. The server's view holds only the
   * latest messages (about 20 turns) but every run (QA v0.2 H1: the owner's own older messages
   * read "unknown" and counted). So each run is judged while its message is in view, and the
   * judgement remembered: a message waiting in the queue is in view too (T3 keeps queued
   * messages), and the chat is read each tick while one waits. A run out of view that was seen is
   * what it was judged then; one never seen and new (above this chat's mark, the highest ordinal
   * the scans saw; the first scan after start only sets it) is judged by `older` (who made it, from
   * the older history), and counts when that can't tell; one never seen and older is from before
   * this launcher started: the owner's. Without a ledger every new run counts. Routine runs are the
   * limits worker's to count (it reads the routine from the run's message id), handoff runs the ledger's.
   */
  function noteRuns(threadId, chat, sender, judge, older = new Map()) {
    const mark = marks.get(threadId);
    const inView = userMessagesInView(chat);
    const count = (run) => unattributed.set(`unattributed:${run.id}`, { botId: sender.botId, key: `unattributed:${run.id}`, runId: run.id, at: run.startedAt });
    if (judge !== null) {
      for (const queued of chat.queue?.messages ?? []) {
        const run = chat.runs.find((candidate) => candidate.id === queued.runId) ?? { id: queued.runId, userMessageId: queued.messageId, scheduledTaskId: queued.scheduledTaskId ?? null };
        remember(threadId, queued.runId, judge(run, queued));
      }
    }
    let highest = mark ?? null;
    for (const run of chat.runs) {
      if (!run.startedAt || !Number.isInteger(run.ordinal)) continue;
      if (highest === null || run.ordinal > highest) highest = run.ordinal;
      const fresh = mark !== undefined && run.ordinal > mark;
      if (isRoutineRun(run)) continue;
      if (judge === null) {
        if (fresh) count(run);
        continue;
      }
      if (inView.has(run.userMessageId)) {
        const origin = judge(run, null);
        remember(threadId, run.id, origin);
        if (origin === "unknown") count(run);
        continue;
      }
      const known = judged.get(threadId)?.get(run.id);
      if (known !== undefined) {
        if (known === "unknown") count(run);
        continue;
      }
      if (!fresh) continue;
      const origin = judge(run, older.get(run.userMessageId) ?? null);
      remember(threadId, run.id, origin);
      if (origin === "unknown") count(run);
    }
    if (highest !== null) marks.set(threadId, highest);
  }

  /** Reads one Bot's home chat for new blocks, and records them. */
  async function scan(threadId) {
    const thread = threads.get(threadId);
    if (thread === undefined || lookups === null) return;
    const bots = botsNow();
    const sender = homeOf(threadId, bots);
    const signature = `${thread.latestRunId ?? ""}|${thread.activeRunId ?? ""}`;
    if (sender === null) {
      scanned.set(threadId, signature);
      return;
    }
    const chat = await lookups.threadChat(threadId);
    // The shell said the chat is idle, but the chat view may not show the run finished yet (its
    // reply still streaming, the run's status behind): read it again on the next ticks rather than
    // remember this signature as scanned, or the block in that reply is never seen (the e2e saw one
    // missed this way). At most RESCAN_TRIES ticks.
    const settling = chat.runs.some((run) => !SCAN_SETTLED.has(run.status)) || chat.items.some((item) => item.kind === "assistant" && item.streaming);
    if (settling && (rescans.get(threadId) ?? 0) < RESCAN_TRIES) {
      rescans.set(threadId, (rescans.get(threadId) ?? 0) + 1);
      toScan.add(threadId);
    } else rescans.delete(threadId);
    // While messages wait in the queue, the chat is read each tick until each is judged (it is,
    // while it waits); not while a Stop holds the queue (nothing runs then, and a new message gets
    // the chat read anyway).
    const waitingRuns = chat.queue?.messages ?? [];
    if (waitingRuns.length > 0 && chat.queue?.held !== true && waitingRuns.some((queued) => !judged.get(threadId)?.has(queued.runId))) toScan.add(threadId);
    // Runs never seen in view: who made them, from the older history, before the ledger's step (no call inside it).
    const unseen = unseenRuns(threadId, chat);
    let older = new Map();
    if (unseen.length > 0 && typeof lookups.olderUserMessages === "function") {
      try {
        older = await lookups.olderUserMessages(threadId, unseen.map((run) => run.userMessageId));
      } catch (error) {
        log(`handoffs: couldn't read ${threadId}'s older messages (${error?.message ?? error}); counting its unseen runs`);
      }
    }
    const { kit } = await kits();
    const settings = await settingsNow();
    const enabledMs = Date.parse(settings.enabledAt ?? nowIso(now()));
    // The receivers' models, read before the ledger's single-writer step (no call to the server
    // inside it): only for blocks the ledger doesn't hold yet.
    const noModelOf = new Map();
    const before = new Set(ledgerNow(kit).records.map((record) => record.key));
    for (const reply of chat.items) {
      if (reply.kind !== "assistant" || reply.streaming || typeof reply.runId !== "string") continue;
      for (const block of kit.replyHandoffs(reply.text)) {
        if (before.has(`handoff:${reply.id}:${block.index}`)) continue;
        const parsed = kit.parseHandoffBlock(block.json, { index: block.index, from: sender.botId, bots, nested: block.nested });
        const target = parsed.ok ? bots.find((bot) => bot.botId === parsed.block.to) : undefined;
        if (target !== undefined && !noModelOf.has(target.botId)) noModelOf.set(target.botId, await modelRefusal(target.homeThreadId, target.name));
      }
    }
    /** Records this scan made that wait for the owner: pushed once the ledger holds them. */
    let waiting = [];
    await update(async (records) => {
      waiting = [];
      const attribution = kit.ledgerAttributionOf(records, true, namedChatIds(ledgerNow(kit)));
      const known = new Set(records.map((record) => record.key));
      const added = [];
      const judge = (run, message) => {
        if (message === null) return kit.runOrigin(chat, run.id, attribution);
        const origin = kit.runOrigin({ runs: [run], items: [{ kind: "user", messageId: run.userMessageId, createdBy: message.createdBy ?? null, creationSource: message.creationSource ?? null, senderThreadId: message.senderThreadId ?? null, scheduledTaskId: message.scheduledTaskId ?? null }] }, run.id, attribution);
        // Nothing says who made it (a queued message the projection lacks, a history row without the
        // fields): not the owner's, so it counts (fail closed).
        const bare = (message.createdBy ?? null) === null && (message.creationSource ?? null) === null && (message.senderThreadId ?? null) === null;
        return origin === "owner" && bare ? "unknown" : origin;
      };
      noteRuns(threadId, chat, sender, judge, older);
      // At most MAX_RECORDS_PER_BOT_PER_DAY new records a Bot's replies make in a day (security r1
      // MEDIUM-2): past it, blocks aren't recorded (their cards say OpenBots didn't pick them up).
      const zone = await zoneNow();
      let madeToday = records.filter((record) => record.source.botId === sender.botId && kit.sameDay(record.createdAt, now(), zone)).length;
      const replies = chat.items.filter((item) => item.kind === "assistant" && !item.streaming && typeof item.runId === "string");
      for (const reply of replies) {
        const run = chat.runs.find((candidate) => candidate.id === reply.runId);
        if (run === undefined || run.status !== "completed") continue;
        const completedMs = Date.parse(run.completedAt ?? "");
        if (!Number.isFinite(completedMs) || completedMs < enabledMs) continue;
        // The reply read exactly as the feed reads it (bot-kit `replyBlocks`): a handoff inside another fence is refused there and here.
        for (const block of kit.replyHandoffs(reply.text)) {
          const key = `handoff:${reply.id}:${block.index}`;
          if (known.has(key)) continue;
          const parsed = kit.parseHandoffBlock(block.json, { index: block.index, from: sender.botId, bots, nested: block.nested });
          // An unusable block is the card's to explain (bot-kit parses it the same way); nothing to record.
          if (!parsed.ok) continue;
          if (madeToday >= kit.MAX_RECORDS_PER_BOT_PER_DAY) {
            if (!capLogged.has(sender.botId)) log(`handoffs: ${sender.botId} wrote ${kit.MAX_RECORDS_PER_BOT_PER_DAY} handoffs today; recording no more until tomorrow`);
            capLogged.add(sender.botId);
            continue;
          }
          const target = bots.find((bot) => bot.botId === parsed.block.to) ?? null;
          const nowMs = now();
          const root = kit.runOrigin(chat, run.id, attribution);
          // Stored as the card shows it and the envelope carries it (bot-kit `peerText`: hidden characters marked, tag-shaped text replaced).
          const task = kit.peerText(parsed.block.task);
          const context = kit.peerText(parsed.block.context);
          const base = {
            id: newRecordId(),
            key,
            source: { botId: sender.botId, identity: sender.identity, threadId, itemId: reply.id, index: block.index, runId: run.id },
            target: { botId: parsed.block.to, identity: target?.identity ?? "000000000000", threadId: target?.homeThreadId ?? "" },
            chain: { rootKind: root === "routine" ? "routine" : "owner", hop: 1 },
            task: task.text,
            context: context.text,
            files: [...parsed.block.files],
            reply: parsed.block.reply,
            removed: task.removed + context.removed + task.hidden + context.hidden,
            reason: null,
            consent: null,
            delivery: null,
            answer: null,
            createdAt: nowIso(nowMs),
            updatedAt: nowIso(nowMs),
          };
          let record;
          if (nowMs - completedMs > BACKFILL_WINDOW_MS) {
            record = { ...base, state: "expired", reason: "This came from a reply more than a day old; OpenBots didn't send it." };
          } else {
            const rule = target === null ? null : pairRule(paths, sender, target);
            const admission = kit.admitHandoff({
              records: [...records, ...added],
              from: sender.botId,
              to: parsed.block.to,
              fromName: sender.name,
              toName: target?.name ?? parsed.block.toName,
              root,
              // A Bot whose model isn't on this computer can only refuse it: refused now, with that reason, not offered (QA v0.2 H4).
              target: { exists: target !== null, paused: target === null ? null : ((noModelOf.get(target.botId) ?? null) ?? (await pausedReason(target))) },
              rule: rule === null ? null : { id: rule.id },
              settings: settings.settings,
              nowMs,
              timeZone: await zoneNow(),
            });
            if (admission.state === "refused") record = { ...base, state: "refused", reason: admission.reason };
            else if (admission.state === "queued") {
              record = { ...base, state: "queued", consent: { by: "rule", at: nowIso(nowMs), ruleId: admission.consent.ruleId } };
              try {
                // The rule's use, audited (and refused for a suspended rule): then it asks.
                recordRuleUse(paths, sender.botId, { identity: sender.identity, ruleId: admission.consent.ruleId, threadId, requestId: record.id, summary: `Hand off to ${target.name}` });
              } catch (error) {
                record = { ...base, state: "awaiting-owner", reason: null };
                log(`handoffs: the rule for ${sender.botId} -> ${target.botId} didn't send it (${error?.message ?? error}); it asks`);
              }
            } else record = { ...base, state: "awaiting-owner", reason: admission.note };
          }
          // A refused (or stale) block keeps no task, context or files: nothing of it is ever sent, and its
          // card shows the reply's own block (security r1 MEDIUM-2: a Bot can't fill the ledger with them).
          if (record.state === "refused" || record.state === "expired") record = { ...record, task: "", context: "", files: [] };
          added.push(record);
          if (record.state === "awaiting-owner") waiting.push(record);
          madeToday += 1;
          known.add(key);
          log(`handoffs: ${sender.botId} -> ${parsed.block.to}: ${record.state}${record.reason ? ` (${record.reason})` : ""}`);
        }
      }
      return added.length === 0 ? null : [...records, ...added];
    });
    for (const record of waiting) {
      const target = bots.find((bot) => bot.botId === record.target.botId);
      onEvent({ type: "handoff-waiting", which: "handoff", recordId: record.id, botId: record.source.botId, threadId: record.source.threadId, other: target?.name ?? record.target.botId, at: record.createdAt });
    }
    if (!toScan.has(threadId)) scanned.set(threadId, signature);
  }

  // ---- deliver: reserve, restart, verify, release, verify --------------------------------------

  /** The receiver's copies of the block's files (`inbox/from-<sender>-<name>`). Throws a reason. */
  function copyFiles(record) {
    const copies = [];
    for (const file of record.files) {
      const segments = file.split("/").slice(1);
      let read;
      try {
        read = readOutFile(paths, record.source.botId, segments);
      } catch (error) {
        throw new Error(`${file} couldn't be copied (${error?.message ?? error})`);
      }
      try {
        const saved = uploadFile(paths, record.target.botId, `from-${record.source.botId}-${read.name}`, read.bytes);
        copies.push(saved.path);
      } catch (error) {
        throw new Error(error?.code === "inbox_full" ? `${record.target.botId}'s inbox is full, so ${file} couldn't be copied` : `${file} couldn't be copied into the other Bot's inbox (${error?.message ?? error})`);
      }
    }
    return copies;
  }

  /**
   * One delivery attempt into `threadId` (a handoff into the target's chat, or an answer into the
   * sender's): freshDelivery.mjs `deliverFresh`, the discipline the room host uses too.
   */
  async function deliverInto({ threadId, senderThreadId, text, previous, persist, stopped, intoName }) {
    const handoffsKit = await loadHandoffsKit();
    const { delivery } = await kits();
    return deliverFresh({
      lookups,
      delivery,
      fresh: handoffsKit.couldNotStartFresh(intoName),
      timeoutMs: reservationTimeoutMs ?? handoffsKit.RESERVATION_TIMEOUT_MS,
      now,
      sleep,
      log: (message) => log(message.startsWith("handoff:") ? `handoffs:${message.slice(8)}` : message),
      halt: () => (stopping ? "stopping" : paused ? "paused" : null),
      stopped,
      threadId,
      senderThreadId,
      text,
      previous,
      persist,
    });
  }

  /**
   * Why `threadId` can't take a delivery now because its Bot's model isn't on this host (the
   * limits worker's model guard, QA-2): the card's reason, or null. Claude would quietly run its
   * own default model instead, so nothing is sent.
   */
  async function modelRefusal(threadId, name) {
    let chat = null;
    try {
      chat = await lookups.threadChat(threadId);
    } catch {
      return null;
    }
    let models = null;
    try {
      models = readModels();
    } catch {
      return null;
    }
    return modelBlocked(chat?.model ?? null, models) ? `${name}'s model isn't available on this computer, so nothing was sent.` : null;
  }

  /**
   * The chat a delivery goes into (handoffs-rooms.md "Rooms phase 1 as built"): after a restart T3
   * resumes a chat's earlier agent conversation (Claude's `resume`), so the start check, which
   * refuses a run in any conversation the chat had, refuses every delivery into a chat with history.
   * Measured on real Claude (verify:handoff-real). A new side chat of the Bot (T3's `thread.create`
   * in its project, on its home chat's model) has no conversation at all: its first run is fresh by
   * construction, the check stays strict, and the handoff run sees nothing of the home chat. The
   * attempt's chat is used again only while it has no run (a reservation T3 queued, cancelled).
   */
  async function deliveryChat(previous, bot, title) {
    if (connect === null) return bot.homeThreadId;
    if (typeof previous?.threadId === "string") {
      // A read that fails tries again later (never a second chat for it: security review L2); a chat
      // T3 no longer has, or one with a run (the owner typed there), gets a new one.
      let projection;
      try {
        projection = await lookups.projection(previous.threadId);
      } catch (error) {
        if (!/not found|no such|unknown thread|does not exist/i.test(String(error?.message ?? error))) throw error;
        projection = null;
      }
      if (projection !== null && projection.runs.length === 0) return previous.threadId;
    }
    const home = await lookups.threadChat(bot.homeThreadId);
    const model = home?.model ?? null;
    if (model === null || typeof model.instanceId !== "string") throw new Error(`no model for ${bot.botId}'s chat`);
    const threadId = await connect((t3) => t3.launchThread({ projectId: bot.projectId, title: title.slice(0, 120), model: { instanceId: model.instanceId, model: model.model } }));
    log(`handoffs: a new chat of ${bot.botId} for this delivery (${threadId})`);
    return threadId;
  }

  async function deliverHandoff(id) {
    const { kit } = await kits();
    const read = ledgerNow(kit);
    const record = read.records.find((candidate) => candidate.id === id);
    if (record === undefined || record.state !== "queued") return;
    const bots = botsNow();
    const source = bots.find((bot) => bot.botId === record.source.botId);
    const target = bots.find((bot) => bot.botId === record.target.botId);
    if (source === undefined || target === undefined || source.identity !== record.source.identity || target.identity !== record.target.identity) {
      await update((records) => replace(records, { ...records.find((candidate) => candidate.id === id), state: "refused", reason: `${source === undefined || source.identity !== record.source.identity ? "The sending Bot" : "The receiving Bot"} was deleted.`, updatedAt: nowIso(now()) }));
      return;
    }
    const noModel = await modelRefusal(target.homeThreadId, target.name);
    if (noModel !== null) {
      await update((records) => replace(records, { ...records.find((candidate) => candidate.id === id), state: "refused", reason: noModel, updatedAt: nowIso(now()) }));
      log(`handoffs: ${record.id} refused: ${target.botId}'s model isn't on this host`);
      return;
    }
    let previous = record.delivery;
    if (previous === null) {
      let files = [];
      try {
        files = copyFiles(record);
      } catch (error) {
        await update((records) => replace(records, { ...record, state: "refused", reason: String(error?.message ?? error), updatedAt: nowIso(now()) }));
        return;
      }
      previous = { messageId: "", attempt: 0, nonce: newNonce(), runId: null, reservedAt: null, startedAt: null, files, withdrawn: [] };
    }
    const text = kit.handoffEnvelope({ nonce: previous.nonce, id: record.id, from: { name: source.name, botId: source.botId }, task: record.task, context: record.context, files: previous.files, reply: record.reply });
    let into;
    try {
      into = await deliveryChat(previous, target, `Handoff from ${source.name}`);
    } catch (error) {
      log(`handoffs: no chat for ${record.id} in ${target.botId} yet (${error?.message ?? error}); trying again later`);
      return;
    }
    // The chat's id is in the ledger before anything goes into it (security review L2): a retry after
    // a failure on the way uses it again (while it has no run), so empty chats never pile up.
    if (connect !== null && into !== previous.threadId) {
      previous = { ...previous, threadId: into };
      const named = previous;
      await update((records, _kit, chats) => {
        const current = records.find((candidate) => candidate.id === id);
        // Named for good (security review B1): an earlier attempt's chat stays named too.
        return current === undefined || current.state !== "queued" ? null : { records: replace(records, { ...current, target: { ...current.target, threadId: into }, delivery: { ...stripBase(named), threadId: into }, updatedAt: nowIso(now()) }), chats: naming(chats, { threadId: into, botId: target.botId, recordId: id }) };
      });
    }
    // The record names the chat it went into: the run is tracked there, and its peer bubble and answer show there.
    const persist = (delivery) => update((records) => {
      const current = records.find((candidate) => candidate.id === id);
      return current === undefined ? null : replace(records, { ...current, target: { ...current.target, threadId: into }, delivery: { ...stripBase(delivery), threadId: into }, updatedAt: nowIso(now()) });
    });
    const result = await deliverInto({ threadId: into, senderThreadId: source.homeThreadId, text, previous: { ...previous, idBase: `${record.id}-h` }, persist, stopped: () => stopAsked.has(id), intoName: target.name });
    await afterDelivery(id, result, "working");
  }

  async function deliverAnswer(id) {
    const { kit } = await kits();
    const record = ledgerNow(kit).records.find((candidate) => candidate.id === id);
    if (record === undefined || record.state !== "answer-queued" || record.answer === null) return;
    const bots = botsNow();
    const source = bots.find((bot) => bot.botId === record.source.botId);
    const target = bots.find((bot) => bot.botId === record.target.botId);
    if (source === undefined || target === undefined || source.identity !== record.source.identity || target.identity !== record.target.identity) {
      await update((records) => replace(records, { ...records.find((candidate) => candidate.id === id), state: "kept", reason: "A Bot of this handoff was deleted, so the answer stays where it is.", updatedAt: nowIso(now()) }));
      return;
    }
    const noModel = await modelRefusal(source.homeThreadId, source.name);
    if (noModel !== null) {
      await update((records) => replace(records, { ...records.find((candidate) => candidate.id === id), state: "kept", reason: noModel, updatedAt: nowIso(now()) }));
      log(`handoffs: ${record.id}'s answer kept: ${source.botId}'s model isn't on this host`);
      return;
    }
    let previous = record.answer.delivery ?? { messageId: "", attempt: 0, nonce: newNonce(), runId: null, reservedAt: null, startedAt: null, files: [], withdrawn: [] };
    const text = kit.answerEnvelope({ nonce: previous.nonce, id: record.id, from: { name: target.name, botId: target.botId }, task: record.task, asked: record.context, answer: record.answer.text, truncated: record.answer.truncated });
    let into;
    try {
      into = await deliveryChat(previous, source, `Answer from ${target.name}`);
    } catch (error) {
      log(`handoffs: no chat for ${record.id}'s answer in ${source.botId} yet (${error?.message ?? error}); trying again later`);
      return;
    }
    // Its id in the ledger first, as for a handoff (security review L2).
    if (connect !== null && into !== previous.threadId) {
      previous = { ...previous, threadId: into };
      const named = previous;
      await update((records, _kit, chats) => {
        const current = records.find((candidate) => candidate.id === id);
        return current === undefined || current.answer === null || current.state !== "answer-queued" ? null : { records: replace(records, { ...current, answer: { ...current.answer, delivery: { ...stripBase(named), threadId: into } }, updatedAt: nowIso(now()) }), chats: naming(chats, { threadId: into, botId: source.botId, recordId: id }) };
      });
    }
    const persist = (delivery) => update((records) => {
      const current = records.find((candidate) => candidate.id === id);
      return current === undefined || current.answer === null ? null : replace(records, { ...current, answer: { ...current.answer, delivery: { ...stripBase(delivery), threadId: into } }, updatedAt: nowIso(now()) });
    });
    const result = await deliverInto({ threadId: into, senderThreadId: record.target.threadId, text, previous: { ...previous, idBase: `${record.id}-a` }, persist, stopped: () => stopAsked.has(id), intoName: source.name });
    await afterDelivery(id, result, "answer-delivered");
  }

  /** The chat it goes into was busy: the card says so (once; a write only when it changes). */
  async function markBusy(id) {
    if (paused || stopping) return;
    await update((records) => {
      const current = records.find((candidate) => candidate.id === id);
      if (current === undefined || current.busySince || (current.state !== "queued" && current.state !== "answer-queued")) return null;
      return replace(records, { ...current, busySince: nowIso(now()) });
    });
  }

  async function afterDelivery(id, result, startedState) {
    stopAsked.delete(id);
    if (result.outcome === "busy") return markBusy(id);
    await update((records) => {
      const current = records.find((candidate) => candidate.id === id);
      if (current === undefined) return null;
      const at = nowIso(now());
      if (result.outcome === "started") return replace(records, { ...current, state: startedState, reason: null, updatedAt: at });
      if (result.outcome === "stopped") return replace(records, { ...current, state: startedState === "working" ? "stopped" : "kept", reason: startedState === "working" ? "You stopped it before it started." : "You stopped the answer before it went back.", updatedAt: at });
      return replace(records, { ...current, state: startedState === "working" ? "refused" : "kept", reason: result.reason, updatedAt: at });
    });
  }

  // ---- track: the handoff run's end -------------------------------------------------------------

  async function track(record) {
    const chat = await lookups.threadChat(record.target.threadId);
    const run = chat.runs.find((candidate) => candidate.id === record.delivery?.runId);
    if (run === undefined || !["completed", "failed", "cancelled", "interrupted", "rolled_back"].includes(run.status)) return;
    const reply = chat.items.findLast((item) => item.kind === "assistant" && item.runId === run.id && !item.streaming) ?? null;
    // What it failed on, when it failed (a model this account can't use is said so).
    const failure = chat.items.findLast((item) => item.kind === "error" && item.runId === run.id && item.status === "failed")?.message ?? null;
    const { kit } = await kits();
    const bots = botsNow();
    const target = bots.find((bot) => bot.botId === record.target.botId);
    // An answer can't go back into a chat whose model isn't on this computer: kept, saying why, not offered (QA v0.2 H4).
    const sourceBot = bots.find((bot) => bot.botId === record.source.botId);
    const noModel = sourceBot === undefined ? null : await modelRefusal(sourceBot.homeThreadId, sourceBot.name);
    let answered = null;
    await update((records) => {
      answered = null;
      const current = records.find((candidate) => candidate.id === record.id);
      if (current === undefined || current.state !== "working") return null;
      let next = kit.onRunFinished(current, { status: run.status, reply: reply === null ? null : { itemId: reply.id, text: reply.text }, error: failure, runId: run.id, usedApps: usedApps(chat.items, run.id), nowIso: nowIso(now()), targetName: target?.name ?? current.target.botId });
      if (next.state === "answer-awaiting-owner" && noModel !== null) next = { ...next, state: "kept", reason: noModel };
      if (next.state === "answer-awaiting-owner") answered = next;
      return next === current ? null : replace(records, next);
    });
    if (answered !== null) {
      const source = bots.find((bot) => bot.botId === answered.source.botId);
      onEvent({ type: "handoff-waiting", which: "answer", recordId: answered.id, botId: answered.target.botId, threadId: answered.target.threadId, other: source?.name ?? answered.source.botId, at: answered.answer?.at ?? nowIso(now()) });
    }
  }

  // ---- sweep: expiry, deleted Bots, stranded reservations ---------------------------------------

  async function sweep() {
    const { kit, delivery: d } = await kits();
    const nowMs = now();
    const bots = botsNow();
    await update((records) => {
      let changed = false;
      const next = records.map((record) => {
        let result = kit.expire(record, nowMs);
        if (kit.OPEN_HANDOFF_STATES.has(result.state) && !inflight.has(result.id)) {
          const source = bots.find((bot) => bot.botId === result.source.botId);
          const target = bots.find((bot) => bot.botId === result.target.botId);
          const goneSource = source === undefined || source.identity !== result.source.identity;
          const goneTarget = target === undefined || target.identity !== result.target.identity;
          if ((goneSource || goneTarget) && result.state !== "working") result = { ...result, state: result.answer !== null ? "kept" : "refused", reason: `${goneSource ? "The sending Bot" : "The receiving Bot"} was deleted.`, updatedAt: nowIso(nowMs) };
        }
        if (result !== record) changed = true;
        return result;
      });
      return changed ? next : null;
    });
    // Reservations nobody holds: a preparing run of a Bot's home chat whose message isn't an in-flight delivery.
    const records = ledgerNow(kit).records;
    const held = new Set();
    for (const record of records) {
      if (!inflight.has(record.id)) continue;
      if (record.delivery?.reservedAt) held.add(record.delivery.messageId);
      if (record.answer?.delivery?.reservedAt) held.add(record.answer.delivery.messageId);
    }
    const byMessage = kit.deliveredMessages(records);
    // Each Bot's home chat, and every chat a delivery went into (Fable side chats optional 8).
    const swept = new Map(bots.map((bot) => [bot.homeThreadId, bot]));
    for (const threadId of new Set([...kit.deliveryChats(records), ...namedChatIds(ledgerNow(kit))])) if (!swept.has(threadId)) swept.set(threadId, { botId: "a handoff", homeThreadId: threadId });
    for (const bot of swept.values()) {
      const thread = threads.get(bot.homeThreadId);
      if (thread === undefined || thread.activeRunId === null || isSeatThread(bot.homeThreadId)) continue;
      const projection = await lookups.projection(bot.homeThreadId);
      for (const run of projection.runs) {
        if (run.status !== "preparing" || held.has(String(run.userMessageId))) continue;
        const owner = byMessage.get(String(run.userMessageId)) ?? null;
        // Only reservations of a handoff (named in the ledger or made by the server): never the owner's own work.
        const message = projection.messages?.find((candidate) => candidate.id === run.userMessageId);
        if (owner === null && message?.creationSource !== "server") continue;
        await lookups.interruptRun(bot.homeThreadId, String(run.id), "OpenBots: a handoff reservation the launcher no longer holds").catch(() => undefined);
        log(`handoffs: interrupted a stranded reservation in ${bot.botId}'s chat (${run.userMessageId})`);
        if (owner !== null) {
          await update((all) => {
            const current = all.find((candidate) => candidate.id === owner.record.id);
            if (current === undefined) return null;
            const withdrawn = (delivery) => (delivery === null || delivery.messageId !== String(run.userMessageId) ? delivery : { ...delivery, reservedAt: null, runId: null, withdrawn: [...delivery.withdrawn, delivery.messageId] });
            return replace(all, { ...current, delivery: withdrawn(current.delivery), answer: current.answer === null ? null : { ...current.answer, delivery: withdrawn(current.answer.delivery) }, updatedAt: nowIso(now()) });
          });
        }
      }
    }
    await recover(d);
    await tidyChats().catch((error) => log(`handoffs: couldn't tidy closed handoffs' chats: ${error?.message ?? error}`));
    for (const [key, entry] of unattributed) if (nowMs - Date.parse(entry.at) > 3 * 24 * 60 * 60_000) unattributed.delete(key);
  }

  /**
   * The named chats of closed records (Fable side chats change 3; security review B1, B2): every chat a
   * delivery ever went into, an earlier attempt's too, named in the ledger until it is deleted (a
   * record's 30-day trim never forgets one). Each is archived once (the owner may bring it back; it
   * isn't archived again), and deleted through the side-chat delete plan (chatsApi.mjs
   * `deleteBotChat`, its transcripts and resweeps included) past the newest KEEP_CLOSED_HANDOFF_CHATS
   * closed per Bot, past CLOSED_HANDOFF_CHAT_MS, or when nothing ever ran in it (an empty chat). One
   * the owner typed in is archived, never deleted (B2). A chat still working waits. (An earlier
   * build's records name their chats in the list at the writer's next write: handoffs.mjs.)
   */
  async function tidyChats() {
    if (connect === null || lookups === null) return;
    const { kit } = await kits();
    const ledger = ledgerNow(kit);
    if (ledger.status === "broken") return;
    const nowMs = now();
    const byBot = new Map();
    for (const chat of ledger.chats ?? []) {
      if (chat.deletedAt !== null) continue;
      const record = ledger.records.find((candidate) => candidate.id === chat.recordId) ?? null;
      // An open record's chats stay as they are (a trimmed record is closed).
      if (record !== null && (kit.OPEN_HANDOFF_STATES.has(record.state) || inflight.has(record.id))) continue;
      byBot.set(chat.botId, [...(byBot.get(chat.botId) ?? []), { chat, record, closedAt: record?.updatedAt ?? chat.at }]);
    }
    const mark = (entry, change) =>
      update((records, _kit, chats) => {
        const current = entry.record === null ? undefined : records.find((candidate) => candidate.id === entry.record.id);
        const marked = (delivery) => (delivery === null || delivery.threadId !== entry.chat.threadId ? delivery : { ...delivery, ...change });
        const nextRecords = current === undefined ? records : replace(records, { ...current, delivery: marked(current.delivery), answer: current.answer === null ? null : { ...current.answer, delivery: marked(current.answer.delivery) } });
        return { records: nextRecords, chats: chats.map((chat) => (chat.threadId === entry.chat.threadId ? { ...chat, ...change } : chat)) };
      });
    for (const list of byBot.values()) {
      list.sort((a, b) => (a.closedAt < b.closedAt ? 1 : a.closedAt > b.closedAt ? -1 : 0));
      let kept = 0;
      for (const entry of list) {
        if (stopping || lookups === null) return;
        const threadId = entry.chat.threadId;
        if (threads.get(threadId)?.activeRunId != null) continue;
        // What ran there: nothing (an empty chat), and whether the owner typed in it (a message the ledger didn't deliver).
        let projection = null;
        try {
          projection = await lookups.projection(threadId);
        } catch {
          projection = null;
        }
        const delivered = new Set(kit.deliveredMessages(ledger.records).keys());
        const empty = projection !== null && projection.runs.length === 0;
        const typed = projection !== null && (projection.messages ?? []).some((message) => message.role === "user" && !delivered.has(String(message.id)) && message.creationSource !== "server");
        const rank = empty ? 0 : kept++;
        const gone = !typed && (empty || rank >= KEEP_CLOSED_HANDOFF_CHATS || nowMs - Date.parse(entry.closedAt) > CLOSED_HANDOFF_CHAT_MS);
        if (gone && projection !== null) {
          try {
            await deleteBotChat({ paths, connect, botId: entry.chat.botId, threadId, log });
            log(`handoffs: deleted ${entry.chat.botId}'s chat of closed ${entry.chat.recordId}`);
          } catch (error) {
            // Already gone, or no chat of this Bot's (nothing to do there ever): done. Else next sweep.
            if (error?.status !== 404 && error?.status !== 409) {
              log(`handoffs: couldn't delete ${entry.chat.botId}'s chat of ${entry.chat.recordId}: ${error?.message ?? error}`);
              continue;
            }
          }
          await mark(entry, { deletedAt: nowIso(now()) });
        } else if (entry.chat.archivedAt === null) {
          // Not in the shell's active chats: archived already (the owner did), or gone.
          if (!threads.has(threadId)) {
            await mark(entry, { archivedAt: nowIso(now()) });
            continue;
          }
          try {
            await connect((t3) => t3.archiveThread(threadId));
          } catch (error) {
            log(`handoffs: couldn't archive ${entry.chat.botId}'s chat of ${entry.chat.recordId}: ${error?.message ?? error}`);
            continue;
          }
          await mark(entry, { archivedAt: nowIso(now()) });
        }
      }
    }
  }

  /**
   * Deliveries a launcher left in flight (it stopped between reserving and recording the start):
   * a run that started fresh is the handoff's; one that didn't, or a reservation (cut by the sweep),
   * is withdrawn and the record tries again; a message T3 no longer has was never reserved.
   */
  async function recover(d) {
    const { kit } = await kits();
    const records = ledgerNow(kit).records;
    for (const record of records) {
      if (inflight.has(record.id)) continue;
      for (const which of ["handoff", "answer"]) {
        const delivery = which === "handoff" ? record.delivery : (record.answer?.delivery ?? null);
        if (delivery === null || delivery.reservedAt === null || delivery.startedAt !== null) continue;
        const threadId = which === "handoff" ? record.target.threadId : (record.answer?.delivery?.threadId ?? record.source.threadId);
        const projection = await lookups.projection(threadId);
        const run = d.runOfMessage(projection, delivery.messageId);
        // Whether T3 ever started it (a reservation interrupted before its release never did).
        const ran = run !== null && projection.runs.some((candidate) => String(candidate.id) === run.id && candidate.startedAt !== null);
        let next = { ...delivery, reservedAt: null };
        let state = null;
        if (run !== null && ran && run.status !== "preparing" && run.status !== "queued") {
          // No baseline (the ledger's reader refuses such a record; this is the second lock): no run
          // counts as fresh, so it is withdrawn, never taken as started (Fable as-built r1 F1).
          const check = d.startCheck(projection, { messageId: delivery.messageId, baseline: Number.isInteger(delivery.baseline) ? delivery.baseline : -1, priorNatives: Array.isArray(delivery.priorNatives) ? delivery.priorNatives : null });
          if (check.kind === "fresh") {
            next = { ...delivery, runId: check.runId, startedAt: nowIso(now()) };
            state = which === "handoff" ? "working" : "answer-delivered";
          } else {
            await lookups.interruptRun(threadId, run.id, "OpenBots: this handoff couldn't get a clean start").catch(() => undefined);
            next = { ...next, withdrawn: [...delivery.withdrawn, delivery.messageId] };
            state = which === "handoff" ? "refused" : "kept";
          }
        } else if (run !== null) {
          if (run.status === "queued") await lookups.cancelQueuedRun(threadId, run.id).catch(() => undefined);
          else if (run.status === "preparing") await lookups.interruptRun(threadId, run.id, "OpenBots: a handoff reservation the launcher no longer holds").catch(() => undefined);
          if (run.status !== "queued") next = { ...next, withdrawn: [...delivery.withdrawn, delivery.messageId] };
        }
        await update((all) => {
          const current = all.find((candidate) => candidate.id === record.id);
          if (current === undefined) return null;
          const changed = which === "handoff" ? { ...current, delivery: next } : { ...current, answer: current.answer === null ? null : { ...current.answer, delivery: next } };
          const into = botsNow().find((bot) => bot.botId === (which === "handoff" ? current.target.botId : current.source.botId));
          const withState = state === null ? changed : { ...changed, state, reason: state === "refused" || state === "kept" ? kit.couldNotStartFresh(into?.name ?? "the other Bot") : null };
          return replace(all, { ...withState, updatedAt: nowIso(now()) });
        });
        log(`handoffs: recovered ${record.id} (${which}) after a restart: ${state ?? "will try again"}`);
      }
    }
  }

  // ---- the loop ---------------------------------------------------------------------------------

  async function tick() {
    if (stopping || lookups === null) return;
    const { kit } = await kits();
    let read = ledgerNow(kit);
    if (read.status === "broken" && read.oversize === true) {
      // Too large or too many records (an older build let a Bot grow it): pruned by the writer's
      // rules, every record still checked; anything else wrong keeps it broken.
      const repair = await enqueue(async () => repairLedger(paths, { problemOf: kit.handoffRecordProblem, nowMs: now(), openStates: kit.OPEN_HANDOFF_STATES }));
      if (repair.repaired) log(`handoffs: the ledger was too large; kept ${repair.kept} records, dropped ${repair.dropped} finished ones`);
      read = ledgerNow(kit);
    }
    if (read.status === "broken") {
      if (problem !== read.reason) log(`handoffs: the ledger can't be read (${read.reason}); delivering nothing`);
      problem = read.reason;
      // The cap fails closed too: every new run of a Bot chat counts as automatic work until the
      // ledger reads again (its chats stay to be scanned then).
      for (const threadId of [...toScan]) {
        const thread = threads.get(threadId);
        const sender = homeOf(threadId, botsNow());
        const signature = `${thread?.latestRunId ?? ""}|${thread?.activeRunId ?? ""}`;
        if (thread === undefined || sender === null || countedBroken.get(threadId) === signature) continue;
        try {
          noteRuns(threadId, await lookups.threadChat(threadId), sender, null);
          countedBroken.set(threadId, signature);
        } catch (error) {
          log(`handoffs: couldn't read ${threadId}: ${error?.message ?? error}`);
        }
      }
      return;
    }
    problem = null;
    for (const threadId of [...toScan]) {
      toScan.delete(threadId);
      try {
        await scan(threadId);
      } catch (error) {
        log(`handoffs: couldn't read ${threadId}: ${error?.message ?? error}`);
      }
    }
    if (now() - lastSweep >= sweepMs) {
      lastSweep = now();
      try {
        await sweep();
      } catch (error) {
        log(`handoffs: sweep failed: ${error?.message ?? error}`);
      }
    }
    const settings = await settingsNow();
    paused = settings.settings.paused || settings.problem !== null;
    const records = ledgerNow(kit).records;
    /** Bots a delivery went to in this tick (the shell may not say they work yet). */
    const startedNow = new Set();
    for (const record of records) {
      if (stopping || lookups === null) return;
      if (inflight.has(record.id)) continue;
      if (record.state === "working") {
        // Still the target chat's active run: nothing to read yet.
        if (threads.get(record.target.threadId)?.activeRunId === record.delivery?.runId) continue;
        await track(record).catch((error) => log(`handoffs: couldn't follow ${record.id}: ${error?.message ?? error}`));
        continue;
      }
      if (paused) continue;
      if (record.state !== "queued" && record.state !== "answer-queued") continue;
      // A busy Bot waits (no RPC until the shell says it is quiet). A Bot works on one thing at a time
      // (Fable side chats change 4, security L1), though each delivery goes into a chat of its own: any
      // chat of its project working, a handoff run of its own still working, or one started this tick.
      const receiverId = record.state === "queued" ? record.target.botId : record.source.botId;
      const receiver = botsNow().find((bot) => bot.botId === receiverId);
      const own = record.state === "queued" ? record.delivery?.threadId : record.answer?.delivery?.threadId;
      const chatWorking = [...threads.values()].some((thread) => thread.activeRunId != null && ((receiver !== undefined && thread.projectId === receiver.projectId) || thread.id === receiver?.homeThreadId || thread.id === own));
      const handoffWorking = records.some((other) => other.id !== record.id && other.state === "working" && other.target.botId === receiverId);
      if (chatWorking || handoffWorking || startedNow.has(receiverId)) {
        if (!record.busySince) await markBusy(record.id).catch(() => undefined);
        continue;
      }
      startedNow.add(receiverId);
      inflight.add(record.id);
      try {
        if (record.state === "queued") await deliverHandoff(record.id);
        else await deliverAnswer(record.id);
      } catch (error) {
        log(`handoffs: delivery of ${record.id} failed: ${error?.message ?? error}`);
      } finally {
        inflight.delete(record.id);
      }
    }
  }

  function loop() {
    if (stopping) return;
    timer = setTimeout(async () => {
      try {
        await tick();
      } catch (error) {
        log(`handoffs: ${error?.message ?? error}`);
      }
      loop();
    }, tickMs);
    timer.unref?.();
  }

  async function run() {
    const watchShell = watch ?? (await loadScriptClient()).watchShell;
    let backoff = 1000;
    let failures = 0;
    while (!stopping) {
      controller = new AbortController();
      try {
        await watchShell(
          { url: t3Url, token: session.token() },
          {
            signal: controller.signal,
            onOpen: (open) => {
              lookups = open;
              backoff = 1000;
              failures = 0;
              lastSweep = 0;
            },
            onItem,
          },
        );
      } catch (error) {
        if (stopping) break;
        if (isUnauthorized(error)) session.invalidate?.();
        failures += 1;
        if (watchFailureMatters(error, failures)) log(`handoffs: shell watch failed: ${error?.message ?? error}`);
      } finally {
        lookups = null;
      }
      if (stopping) break;
      await sleep(backoff);
      backoff = Math.min(backoff * 2, 30_000);
    }
  }

  // ---- the owner's taps (control routes) ----------------------------------------------------------

  const notFound = () => Object.assign(new Error("no such handoff"), { status: 404 });
  const conflict = (message) => Object.assign(new Error(message), { status: 409 });

  async function tapSend(id, { always = false } = {}) {
    let ruleId = null;
    // The receiver's model, read before the single-writer step (no call to the server inside it).
    const { kit: handoffKit } = await kits();
    const seen = ledgerNow(handoffKit).records.find((candidate) => candidate.id === id);
    const receiver = seen === undefined ? undefined : botsNow().find((bot) => bot.botId === seen.target.botId);
    const noModel = seen?.state === "awaiting-owner" && receiver !== undefined ? await modelRefusal(receiver.homeThreadId, receiver.name) : null;
    const records = await update(async (all, kit) => {
      const record = all.find((candidate) => candidate.id === id);
      if (record === undefined) throw notFound();
      // A second or stale tap (a phone and a computer) on one that went on already changes nothing (review of QA v0.2 H4).
      if (record.state !== "awaiting-owner") throw conflict("It isn't waiting for you.");
      const bots = botsNow();
      const source = bots.find((bot) => bot.botId === record.source.botId);
      const target = bots.find((bot) => bot.botId === record.target.botId);
      if (source === undefined || source.identity !== record.source.identity) throw conflict("The sending Bot was deleted.");
      if (target === undefined || target.identity !== record.target.identity) throw conflict("The receiving Bot was deleted, or another Bot took its name.");
      // Its model gone since the card was made: the card says so instead of waiting (QA v0.2 H4).
      if (noModel !== null && target.botId === receiver?.botId) return replace(all, { ...record, state: "refused", reason: noModel, task: "", context: "", files: [], updatedAt: nowIso(now()) });
      const settings = await settingsNow();
      const refusal = kit.admitTap({ record, records: all, fromName: source.name, toName: target.name, target: { exists: true, paused: await pausedReason(target) }, settings: settings.settings, nowMs: now(), timeZone: await zoneNow() });
      if (refusal !== null) throw conflict(refusal.state === "refused" ? refusal.reason : refusal.state === "too-late" ? "It waited more than a week; ask the Bot again." : "It isn't waiting for you.");
      // A handoff whose text OpenBots had to mark (hidden characters, marker-like text) is sent once at most: no rule from it.
      if (always && record.removed > 0) throw conflict("OpenBots marked text in this handoff, so it can be sent once but not always allowed.");
      if (always) {
        // The pair's rule: this direction, owner-started chains, bound to both Bots' identities.
        const { rule } = addRule(paths, source.botId, { identity: source.identity, kind: "handoff", match: { to: target.botId, toIdentity: target.identity, scope: HANDOFF_RULE_SCOPE }, origin: { threadId: record.source.threadId, requestId: record.id }, label: `${source.name} → ${target.name}` });
        ruleId = rule.id;
      }
      const at = nowIso(now());
      return replace(all, { ...record, state: "queued", reason: null, consent: { by: "tap", at, ...(ruleId === null ? {} : { ruleId }) }, updatedAt: at });
    });
    return { record: records.find((record) => record.id === id) ?? null, ruleId };
  }

  async function tapDecline(id) {
    const records = await update((all) => {
      const record = all.find((candidate) => candidate.id === id);
      if (record === undefined) throw notFound();
      const at = nowIso(now());
      if (record.state === "awaiting-owner") return replace(all, { ...record, state: "declined", reason: null, updatedAt: at });
      if (record.state === "answer-awaiting-owner") return replace(all, { ...record, state: "kept", reason: null, updatedAt: at });
      throw conflict("It isn't waiting for you.");
    });
    return records.find((record) => record.id === id) ?? null;
  }

  async function tapAnswer(id) {
    // The sender's model, read before the single-writer step (no call to the server inside it).
    const { kit: handoffKit } = await kits();
    const seen = ledgerNow(handoffKit).records.find((candidate) => candidate.id === id);
    const sender = seen === undefined ? undefined : botsNow().find((bot) => bot.botId === seen.source.botId);
    const noModel = seen?.state === "answer-awaiting-owner" && sender !== undefined ? await modelRefusal(sender.homeThreadId, sender.name) : null;
    const records = await update(async (all) => {
      const record = all.find((candidate) => candidate.id === id);
      if (record === undefined) throw notFound();
      if (record.state !== "answer-awaiting-owner" || record.answer === null) throw conflict("There is no answer waiting.");
      const at = nowIso(now());
      if (noModel !== null && record.source.botId === sender?.botId) return replace(all, { ...record, state: "kept", reason: noModel, updatedAt: at });
      return replace(all, { ...record, state: "answer-queued", busySince: null, answer: { ...record.answer, consent: { by: "tap", at } }, updatedAt: at });
    });
    return records.find((record) => record.id === id) ?? null;
  }

  async function tapStop(id) {
    let interrupt = null;
    const records = await update((all) => {
      const record = all.find((candidate) => candidate.id === id);
      if (record === undefined) throw notFound();
      const at = nowIso(now());
      if (inflight.has(id)) {
        // The delivery is running: it cuts its own reservation and records the stop.
        stopAsked.add(id);
        return null;
      }
      if (record.state === "awaiting-owner" || record.state === "queued") return replace(all, { ...record, state: "stopped", reason: "You stopped it before it started.", updatedAt: at });
      if (record.state === "working") {
        interrupt = { threadId: record.target.threadId, runId: record.delivery?.runId ?? null };
        return replace(all, { ...record, state: "stopped", reason: "You stopped it.", updatedAt: at });
      }
      if (record.state === "answer-awaiting-owner" || record.state === "answer-queued") return replace(all, { ...record, state: "kept", reason: "You stopped the answer before it went back.", updatedAt: at });
      throw conflict("It has finished already.");
    });
    if (interrupt?.runId && lookups !== null) await lookups.interruptRun(interrupt.threadId, interrupt.runId, "OpenBots: the owner stopped the handoff").catch((error) => log(`handoffs: couldn't stop ${id}: ${error?.message ?? error}`));
    return records.find((record) => record.id === id) ?? null;
  }

  /** The routes' read: a Bot's records (as sender or receiver), the settings, whether the ledger can be read. */
  /**
   * A Bot's records, sent and received (`botId`), or every Bot's (null); `open`: only the open ones
   * (the roster's and the badge's read: a few records, not 30 days of history).
   */
  async function list(botId, { open = false } = {}) {
    const { kit } = await kits();
    const read = ledgerNow(kit);
    const settings = await settingsNow();
    const records = read.records.filter((record) => (botId === null || record.source.botId === botId || record.target.botId === botId) && (!open || kit.OPEN_HANDOFF_STATES.has(record.state)));
    // The chats the ledger names (undeleted), the Bot's or every one: every run in one is handoff-class (security review B1).
    const chats = (read.chats ?? []).filter((chat) => chat.deletedAt === null && (botId === null || chat.botId === botId)).map((chat) => ({ threadId: chat.threadId, botId: chat.botId, recordId: chat.recordId }));
    // A channel's chat (the owner's messages from Slack, docs/hld/channels.md §3.5): channel-class, like a delivery's.
    for (const entry of channelChatEntries(paths)) if (botId === null || entry.botId === botId) chats.push({ threadId: entry.threadId, botId: entry.botId, recordId: `channel:${entry.surface}` });
    return { status: read.status === "broken" ? "broken" : "ok", problem: read.status === "broken" ? read.reason : settings.problem, records, chats, settings: settings.settings, timeZone: await zoneNow() };
  }

  async function saveSettings(patch, { by = "settings" } = {}) {
    const { kit } = await kits();
    const current = await settingsNow();
    const pause = typeof patch?.paused === "boolean" ? { paused: patch.paused, pausedBy: patch.paused ? by : null } : {};
    const merged = kit.normalizeHandoffSettings({ ...current.settings, ...pause, caps: { ...current.settings.caps, ...(patch?.caps ?? {}) } });
    // A pause holds at once: a reservation in flight is withdrawn before its release (Fable as-built r1 F2).
    if (merged.paused) paused = true;
    writeHandoffSettings(paths, { settings: merged, enabledAt: current.enabledAt ?? nowIso(now()) });
    return merged;
  }

  /**
   * Stop all (or a roster Stop) asked: handoffs pause until the owner turns them back on in Settings.
   * `stopRuns` (Stop all, security review M2): every run in a chat the ledger names as one a delivery
   * went into is interrupted too, a handoff's and an answer's: those chats are no roster row, so
   * the roster's Stop never reaches them. A working record is stopped. `{ settings, stopped }`.
   */
  async function pause({ stopRuns = false } = {}) {
    paused = true;
    const stopped = stopRuns ? await stopDeliveryRuns() : 0;
    const settings = await pauseSettings();
    return stopRuns ? { settings, stopped } : settings;
  }

  async function stopDeliveryRuns() {
    for (const id of inflight) stopAsked.add(id);
    let chats = new Set();
    let working = [];
    await update((records, kit, named) => {
      chats = new Set([...kit.deliveryChats(records), ...named.filter((chat) => chat.deletedAt === null).map((chat) => chat.threadId)]);
      working = records.filter((record) => record.state === "working");
      if (working.length === 0) return null;
      const at = nowIso(now());
      return records.map((record) => (record.state === "working" ? { ...record, state: "stopped", reason: "You stopped your Bots.", updatedAt: at } : record));
    });
    const targets = new Map();
    for (const record of working) if (record.delivery?.runId) targets.set(`${record.target.threadId}\u0000${record.delivery.runId}`, [record.target.threadId, record.delivery.runId]);
    // Any run working in a delivery's chat (an answer's result run, the owner's own there).
    for (const threadId of chats) {
      const active = threads.get(threadId)?.activeRunId ?? null;
      if (active !== null) targets.set(`${threadId}\u0000${active}`, [threadId, active]);
    }
    if (lookups === null) return 0;
    let stopped = 0;
    for (const [threadId, runId] of targets.values()) {
      try {
        await lookups.interruptRun(threadId, String(runId), "OpenBots: the owner stopped their Bots");
        stopped += 1;
      } catch (error) {
        log(`handoffs: couldn't stop the run in ${threadId}: ${error?.message ?? error}`);
      }
    }
    if (stopped > 0) log(`handoffs: Stop all interrupted ${stopped} run(s) in handoff chats`);
    return stopped;
  }

  async function pauseSettings() {
    const current = (await settingsNow()).settings;
    if (current.paused) return current;
    log("handoffs: paused (the owner stopped their Bots)");
    return saveSettings({ paused: true }, { by: "stop" });
  }

  /**
   * Whether a card of `runId` in `threadId` may be answered by a saved rule (the rules answerer):
   * only when the ledger reads and affirmatively says the run is not a delivery (Fable r1 change
   * 6); `chat` is the thread's chat view the answerer read.
   */
  const attributes = ledgerAttribution(paths);

  /**
   * Whether an open record's delivery (a handoff into `botId`, or an answer back to it) names chat
   * `threadId`: its delete waits (Fable side chats change 5). A ledger that can't be read delivers
   * nothing, so nothing is stranded: false then.
   */
  async function chatInUse(botId, threadId) {
    const { kit } = await kits();
    const read = ledgerNow(kit);
    if (read.status === "broken") return false;
    return read.records.some((record) => kit.OPEN_HANDOFF_STATES.has(record.state) && ((record.target.botId === botId && record.delivery?.threadId === threadId) || (record.source.botId === botId && record.answer?.delivery?.threadId === threadId)));
  }

  /** The handoff and result runs into a Bot (automatic work, for the limits worker): `[{ key, runId, at }]`. */
  async function automaticRuns(botId) {
    const { kit } = await kits();
    const read = ledgerNow(kit);
    const runs = [];
    for (const record of read.records) {
      if (record.target.botId === botId && record.delivery?.runId && record.delivery.startedAt) runs.push({ key: `handoff:${record.id}`, runId: record.delivery.runId, at: record.delivery.startedAt });
      if (record.source.botId === botId && record.answer?.delivery?.runId && record.answer.delivery.startedAt) runs.push({ key: `answer:${record.id}`, runId: record.answer.delivery.runId, at: record.answer.delivery.startedAt });
    }
    for (const entry of unattributed.values()) if (entry.botId === botId) runs.push({ key: entry.key, runId: entry.runId, at: entry.at });
    return runs;
  }

  return {
    start() {
      void run();
      loop();
    },
    stop() {
      stopping = true;
      controller?.abort();
      if (timer) clearTimeout(timer);
    },
    tick,
    list,
    tapSend,
    tapDecline,
    tapAnswer,
    tapStop,
    settings: async () => (await settingsNow()).settings,
    /** What Settings says when the ledger nears what the reader accepts (ledgerNearLimit), else null. */
    ledgerWarning: async () => ledgerWarning((await kits()).kit),
    pause,
    saveSettings,
    attributes,
    automaticRuns,
    chatInUse,
    status: () => ({ connected: lookups !== null, problem, inflight: inflight.size }),
  };
}

/** A delivery as the ledger keeps it (the worker's id base is not stored). */
function stripBase(delivery) {
  const { idBase: _idBase, ...rest } = delivery;
  return rest;
}
