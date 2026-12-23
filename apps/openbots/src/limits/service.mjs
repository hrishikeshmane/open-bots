// The cap on automatic work, enforced by the launcher (PLAN v1 item 4; research 16f §3.2).
//
// Every 30 s the worker looks at T3 (one RPC session per look, the adapter's script client):
//   1. the routine rows (`scheduledTasks.list`) of every Bot's project;
//   2. when a row moved (run count, last run) or a counted run hasn't settled, the routine runs in
//      the Bot's threads' windows (`getThreadProjection`, bounded): trigger and fire time from
//      T3's `scheduled-task-message:<taskId>:<epochMs>:<trigger>` ids, tokens from the turns;
//   3. bot-kit `observeBot` folds both into the ledger (<state>/control/limits/ledger.json), and
//      `limitDecision` says what to do: at the cap (48 automatic runs per Bot per local day by
//      default; a weighted-token cap when set) it pauses the Bot's enabled routines with T3
//      `setEnabled(false)` and records exactly which, with T3's `updatedAt`; at the launcher's
//      local midnight it resumes ONLY those, and only the ones nobody touched since.
// T3 has no pre-run hook, so the run that reaches the cap finishes; a routine someone resumes by
// hand runs once more before the next look pauses it again. Owner messages are never touched.
//
// The owner's actions (PUT /v1/bots/:botId/limits): Keep paused (`acknowledge`: the card goes,
// the routines still resume at midnight) and Raise and resume (the new cap, then every routine the
// limit paused that is still paused). Everything that writes the ledger runs through one queue.
//
// Routines on a model this host can't run (models.mjs, QA-2 B3 review): every look first pauses
// the enabled ones (never resumed by the launcher; the cap's resumes skip them too), with one
// `model-paused` event per routine and model.
//
// "Catch up on start" (bot-kit routines/catchUp.ts, v0.5 I3): in the first minutes after the worker
// starts (CATCH_UP_WINDOW_MS: T3 marks a slot skipped only on its first poll), each look runs ONCE
// every daily routine whose switch is on (the routine clock's `catchUp`) and whose newest slot T3
// skipped while the computer was off, when it is more than 12 hours behind, with T3's Run now. A
// catch-up is automatic work: recorded in the ledger as one (`recordCatchUp`), counted before the
// cap's decision of the same look, never run at or over the cap or while the limit has paused the
// Bot, never on a model this host lacks or for a Codex Bot whose folder holds what Codex would load.
// The routines it ran are kept in memory: at most once per routine per start.
//
// One occurrence a year can have no time on this computer's clock (a routine on another zone's
// clock landing on the second reading of the repeated autumn hour, bot-kit routines/clock.ts
// `clockRunAt`): the clock pass runs it with T3's Run now at its instant (the worker wakes for
// it), never on a model this host lacks or for a Codex Bot whose folder holds what Codex would
// load, and the ledger counts it as automatic work (`recordClockRun`).
//
// Events (`subscribe`, and process-wide `onLimitEvent` in events.mjs): { botId, type: "paused" | "resumed",
// … } as bot-kit `LimitEvent`, with `text` (bot-kit `limitEventText`), for pushes.| "resumed", … } as bot-kit `LimitEvent`, with
// `text` (bot-kit `limitEventText`), for the notifications builder's pushes.
import * as Bots from "../control/bots.mjs";
import { markChanged } from "../control/changed.mjs";
import { GuardError } from "../control/fsguard.mjs";
import * as path from "node:path";

import { readBotsModels } from "../control/botsSettingsState.mjs";
import { CODEX_BOTS_INSTANCE_ID, scanCodexFolders } from "../control/codexBotsConfig.mjs";
import { applyClock, readClock } from "./clock.mjs";
import { emitLimitEvent } from "./events.mjs";
import { loadCatchUpKit, loadLimitsKit } from "./kit.mjs";
import { modelBlocked, pauseBlockedRoutines } from "./models.mjs";
import { LimitsFileError, readLimitsConfig, readLimitsLedger, takeWorkerLock, writeLimitsConfig, writeLimitsLedger } from "./store.mjs";

export const LIMITS_INTERVAL_MS = 30_000;
/** How long after its start the worker still catches up (bot-kit routines/catchUp.ts CATCH_UP_WINDOW_MS). */
export const CATCH_UP_WINDOW_MS = 10 * 60_000;
const FIRST_LOOK_MS = 5_000;

/**
 * The wait before the next look: the interval, or less when the routine clock runs a routine itself
 * at `wakeAt` (a quarter second after it, so the look is at or past the instant), never under a
 * second (no busy loop on a clock that went back).
 */
export function nextLookDelay(intervalMs, wakeAt, nowMs) {
  if (wakeAt === null || !Number.isFinite(wakeAt)) return intervalMs;
  return Math.max(1_000, Math.min(intervalMs, wakeAt - nowMs + 250));
}

/**
 * Why a catch-up must not run for this routine, or null: a Codex Bot's folder holding what Codex
 * would load by itself (the check bot-web's Run now makes before it sends; lstat only).
 */
export function catchUpBlockedByFolder(paths, bot, row) {
  if (row.model?.instanceId !== CODEX_BOTS_INSTANCE_ID) return null;
  const found = scanCodexFolders([path.join(path.resolve(paths.projectsDir), bot.botId)]);
  return found.length > 0 ? `its folder holds ${found[0].names.join(", ")}` : null;
}

/**
 * QA's short "more than 12 hours behind" (a dev launcher only): OPEN_BOTS_DEV_CATCH_UP_AFTER_MS, one
 * minute to 12 hours, else null and the real 12 hours apply (routine-calendar-e2e's fresh routines).
 */
export function devCatchUpAfterMs({ dev, env = process.env } = {}) {
  const raw = String(env.OPEN_BOTS_DEV_CATCH_UP_AFTER_MS ?? "").trim();
  if (dev !== true || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 60_000 && value <= 12 * 3_600_000 ? value : null;
}

/** The Bots the launcher knows with a saved state: id, project and home thread. */
export async function botsFromListing(paths) {
  const { bots } = await Bots.listBotsInTurns(paths);
  return bots
    .filter((bot) => bot.state && typeof bot.state.projectId === "string")
    .map((bot) => ({ botId: bot.botId, projectId: bot.state.projectId, homeThreadId: bot.state.homeThreadId ?? null, identity: Bots.botIdentityOf(bot.state) }));
}

/** What the ledger keeps for THIS Bot: an entry counted for another Bot on the slug starts over (R3-015). */
const ledgerFor = (kit, ledger, bot) => (kit.sameBot(ledger.bots[bot.botId], bot.identity ?? null) ? ledger.bots[bot.botId] : kit.EMPTY_BOT_LEDGER);

const toRow = (routine) => ({
  id: routine.id,
  title: routine.title,
  enabled: routine.enabled,
  schedule: routine.schedule,
  runCount: routine.runCount,
  lastRunAt: routine.lastRunAt,
  nextRunAt: routine.nextRunAt,
  updatedAt: routine.updatedAt,
  threadId: routine.threadId,
});

/** A look at the windows is needed when a row moved since the last look, or a counted run hasn't settled. */
function needsWindow(bot, rows) {
  if (bot.runs.some((run) => !run.settled)) return true;
  return rows.some((row) => {
    const seen = bot.seen[row.id];
    return seen === undefined || seen.runCount !== row.runCount || seen.lastRunAt !== row.lastRunAt;
  });
}

/** The install's zone (the routine clock's), when it is one this runtime knows; else `fallback`. */
export async function ownerZoneOf(paths, fallback) {
  try {
    const zone = (await readClock(paths)).timeZone;
    if (typeof zone !== "string" || zone === "") return fallback;
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return fallback;
  }
}

/**
 * The limits service. `connect(body)` opens a T3 session (`withRoutinesSession`) and runs `body`
 * with it; null when this process can't reach T3 (owner resumes then answer 503). `listBots`,
 * `now` and `timeZone` are injectable for tests. `only`: a set of Bot ids to enforce for (a QA
 * sidecar on the shared server never touches other builders' Bots).
 */
export function createLimitsService({
  paths,
  connect = null,
  listBots = () => botsFromListing(paths),
  now = () => Date.now(),
  // The day boundary: read once, so a host zone change applies from the next launcher start (a
  // pause ends at the first look whose local date differs from its day; FOUNDATION §14).
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  intervalMs = LIMITS_INTERVAL_MS,
  only = null,
  log = () => {},
  // Also deliver events to `onLimitEvent` listeners (events.mjs): the supervisor's service does.
  shareEvents = true,
  /**
   * The runs handoffs and their answers started in a Bot's chats (the handoff worker reads them
   * from its ledger, plus server-made runs it can't attribute): automatic work, counted with the
   * routine fires (docs/hld/handoffs-rooms.md §2.9, Fable r1 change 6). `[{ key, runId, at }]`.
   */
  handoffRuns = async () => [],
  /** The host's models now (botsSettings `readBotsModels`): the model guard's (models.mjs). */
  readModels = () => readBotsModels(paths),
  /** Why a catch-up must not run for a routine now (a Codex Bot's planted folder), else null. */
  catchUpBlocked = (bot, row) => catchUpBlockedByFolder(paths, bot, row),
  /** "More than 12 hours behind", shortened only by a dev launcher's QA (`devCatchUpAfterMs`). */
  catchUpAfterMs = null,
  /**
   * The owner's calendar for the cost per routine's seven days (`routineCosts`, `week`): the
   * install's zone the routine clock keeps (Settings › Routines), else the launcher's.
   */
  weekZone = () => ownerZoneOf(paths, timeZone),
} = {}) {
  let status = { state: "off", lastCycleAt: null, error: null };
  // "Catch up on start": when this start began, and the routines caught up since (once each per start).
  let startedAt = now();
  const caughtUp = new Set();
  // The next instant the routine clock runs a routine itself (applyClock `onWake`): the look then.
  let clockWakeAt = null;
  let timer = null;
  let queue = Promise.resolve();
  let releaseLock = null;
  const listeners = new Set();

  /** Runs `task` after everything queued before it; the queue survives failures. */
  const enqueue = (task) => {
    const result = queue.then(task, task);
    queue = result.catch(() => {});
    return result;
  };

  async function emit(kit, events) {
    for (const event of events) deliver({ ...event, text: kit.limitEventText(event) });
  }

  /** One event, with its text, to the subscribers and (shared) to `onLimitEvent` listeners. */
  function deliver(payload) {
    for (const listener of listeners) {
      try {
        listener(payload);
      } catch (error) {
        log(`limits listener failed: ${error?.message ?? error}`);
      }
    }
    // And to other launcher modules in this process (events.mjs `onLimitEvent`).
    if (shareEvents) emitLimitEvent(payload, log);
  }

  /**
   * The Bot's archived threads (the server lists them apart from the shell, as side chats read
   * them). A failed list counts only what the active ones show, and is
   * logged once until it answers again: the cap keeps working on the rest.
   */
  let archivedError = null;
  async function archivedThreads(t3, bot) {
    try {
      const ids = await t3.archivedThreadIds(bot.projectId);
      archivedError = null;
      return ids;
    } catch (error) {
      const message = String(error?.message ?? error);
      if (message !== archivedError) log(`limits: ${bot.botId}: archived chats not listed (their runs aren't counted this look): ${message}`);
      archivedError = message;
      return [];
    }
  }

  /**
   * "Catch up on start" for one Bot after `observeBot` (so `seen` is this look's): runs each routine
   * `catchUpsDue` names with T3's Run now and records it as automatic work. `catching`: the routine
   * clock, the kit and `persist(ledger)` (this Bot's entry written at once), only within the window
   * after the start.
   */
  async function catchUpBot(t3, kit, bot, next, routines, config, nowMs, models, catching) {
    const today = kit.localDay(nowMs, timeZone);
    if (next.pause !== null && next.pause.day === today) return next;
    const limits = kit.effectiveLimits(config, bot.botId, bot.identity ?? null);
    const counts = kit.dayCounts(next, { nowMs, timeZone });
    if (kit.overCap(counts, limits) !== null) return next;
    const rows = routines.filter((routine) => routine.projectId === bot.projectId);
    const entries = Object.fromEntries(Object.entries(catching.clock.routines).filter(([, entry]) => entry.botId === bot.botId));
    if (!Object.values(entries).some((entry) => entry.catchUp)) return next;
    const armedSince = Object.fromEntries(Object.entries(next.seen).map(([id, seen]) => [id, seen.armedSince]));
    const due = catching.kit.catchUpsDue(rows, { nowMs, serverZone: timeZone, entries, armedSince, done: caughtUp, room: limits.runsPerDay - counts.automaticRuns, ...(catchUpAfterMs === null ? {} : { afterMs: catchUpAfterMs }) });
    for (const item of due) {
      const row = rows.find((routine) => routine.id === item.id);
      if (row === undefined || modelBlocked(row.model, models)) continue;
      const blocked = catchUpBlocked(bot, row);
      if (blocked !== null) {
        log(`routines: ${bot.botId}: not catching up ${item.id}: ${blocked}`);
        caughtUp.add(item.id);
        continue;
      }
      // Before the call: a call that fails midway (or a slow answer) never runs it a second time.
      caughtUp.add(item.id);
      try {
        // T3's Run now ignores `enabled`: read the row again right before it, so a pause (or a run,
        // or a schedule change) since this look's list is honoured.
        const fresh = await freshRow(t3, item.id);
        if (fresh === null || !fresh.enabled || fresh.schedule?.type !== "daily" || fresh.lastRunAt !== row.lastRunAt || fresh.lastRunStatus === "running" || JSON.stringify(fresh.schedule) !== JSON.stringify(row.schedule)) {
          log(`routines: ${bot.botId}: not catching up ${item.id}: it changed since this look`);
          continue;
        }
        const view = await t3.runNow(item.id);
        const at = view.lastRunAt ?? new Date(nowMs).toISOString();
        next = kit.recordCatchUp(next, { routineId: item.id, at });
        // Saved now, not at the cycle's end: a crash before then would leave it a manual run, uncounted.
        catching.persist(next);
        log(`routines: ${bot.botId}: caught up ${item.id} (missed ${item.dueAt}${item.count > 1 ? `, ${item.count} slots` : ""})`);
      } catch (error) {
        log(`routines: ${bot.botId}: could not catch up ${item.id}: ${error?.message ?? error}`);
      }
    }
    return next;
  }

  async function lookAt(t3, kit, bot, previous, routines, config, nowMs, models, catching = null) {
    const rows = routines.filter((routine) => routine.projectId === bot.projectId).map(toRow);
    if (rows.length === 0 && previous.runs.length === 0 && previous.pause === null) return previous;
    const runs = [];
    if (needsWindow(previous, rows)) {
      // A routine that runs in a fresh chat each time (no thread: docs/hld/side-chats.md) leaves its
      // runs in new threads of the Bot's project: then every thread of the project counts, archived
      // ones too (the owner archives a run's chat in Chats; its run still happened today).
      const fresh = rows.some((row) => row.threadId === null || row.threadId === undefined);
      const projectThreads = fresh ? [...(await t3.projectThreadIds(bot.projectId)), ...(await archivedThreads(t3, bot))] : [];
      const threads = [...new Set([bot.homeThreadId, ...rows.map((row) => row.threadId), ...projectThreads].filter(Boolean))];
      for (const threadId of threads) {
        for (const run of await t3.routineRuns(threadId)) runs.push({ ...run, weighted: kit.runWeightedTokens(run.turns) });
      }
    }
    const options = { nowMs, timeZone };
    let next = kit.observeBot(previous, { routines: rows, runs, ...options });
    // A catch-up counts before the cap decides (the same look pauses at the cap it reaches).
    if (catching !== null) next = await catchUpBot(t3, kit, bot, next, routines, config, nowMs, models, catching);
    const decision = kit.limitDecision(next, kit.effectiveLimits(config, bot.botId, bot.identity ?? null), rows, options);
    if (decision?.type === "pause" || decision?.type === "extend") {
      // Each one on its own: a routine deleted since the list must not lose the record of the
      // others (they would never resume at midnight).
      const paused = [];
      for (const id of decision.routineIds) {
        try {
          const done = await pauseOne(t3, id);
          if (done) paused.push(done);
        } catch (error) {
          log(`limits: could not pause ${id} of ${bot.botId}: ${error?.message ?? error}`);
        }
      }
      if (paused.length > 0) {
        next = kit.recordPause(next, decision, paused, options);
        log(`limits: paused ${paused.length} routine(s) of ${bot.botId} (${decision.type})`);
      }
    } else if (decision?.type === "resume" && next.pause !== null) {
      const resumed = [];
      const kept = [...decision.kept];
      let failed = false;
      for (const id of decision.resume) {
        const record = next.pause.routines.find((routine) => routine.id === id);
        try {
          const outcome = record ? await resumeOne(t3, record, { owner: false, models }) : "gone";
          if (outcome === "resumed") resumed.push(id);
          else if (outcome === "kept") kept.push(id);
        } catch (error) {
          // Gone since the list: nothing to resume. Anything else: keep the pause, try next look.
          if (!/not found/i.test(String(error?.message ?? error))) failed = true;
          log(`limits: could not resume ${id} of ${bot.botId}: ${error?.message ?? error}`);
        }
      }
      if (!failed) {
        next = kit.recordResume(next, { reason: "midnight", cap: null, resumed, kept }, nowMs);
        log(`limits: resumed ${resumed.length} routine(s) of ${bot.botId} at midnight${kept.length ? `, kept ${kept.length}` : ""}`);
      }
    }
    return next;
  }

  /** T3's row for `id` as it is now (a fresh list, not the cycle's), or null when it is gone. */
  const freshRow = async (t3, id) => (await t3.listRoutines()).find((routine) => routine.id === id) ?? null;

  /**
   * Pauses one routine for the limit, or null when it isn't the limit's to pause. The cycle's list
   * may be stale: the owner can pause a routine between it and this call, and T3's `setEnabled` on
   * a paused routine returns the row unchanged (ScheduledTaskService: `existing.enabled ===
   * input.enabled`), with the OWNER's `updatedAt`, which the midnight resume would then take for
   * the limit's own. So: skip it when a fresh read says it is off, and record the pause only when
   * T3's answer shows this call changed it (`updatedAt` at or after the call's start).
   */
  async function pauseOne(t3, id) {
    const row = await freshRow(t3, id);
    if (row === null || !row.enabled) return null;
    const started = now();
    const view = await t3.setEnabled(id, false);
    const at = Date.parse(view.updatedAt ?? "");
    if (view.enabled !== false || !Number.isFinite(at) || at < started) {
      log(`limits: ${id} was already paused by someone else; not the limit's to resume`);
      return null;
    }
    return { id, title: view.title, updatedAt: view.updatedAt };
  }

  /**
   * Resumes one routine the limit paused, read fresh right before: "gone" when it no longer exists
   * or is on already; "kept" when someone changed it since the limit paused it (its `updatedAt`
   * differs; the owner's Raise and resume brings back any still paused), or when its own model
   * can't run here (the model guard's: never resumed until it is on one that does); else "resumed".
   * A once routine whose time passed while paused is "gone": T3 refuses to resume it.
   */
  async function resumeOne(t3, record, { owner, models = null }) {
    const row = await freshRow(t3, record.id);
    if (row === null || row.enabled) return "gone";
    if (row.schedule.type === "once" && !(Date.parse(row.schedule.runAt) > now())) return "gone";
    if (!owner && row.updatedAt !== record.updatedAt) return "kept";
    if (modelBlocked(row.model, models)) return "kept";
    await t3.setEnabled(record.id, true);
    return "resumed";
  }

  /** One look at T3 for every Bot. */
  function cycle() {
    return enqueue(async () => {
      if (connect === null) throw new Error("no connection to the server");
      const kit = await loadLimitsKit();
      const nowMs = now();
      try {
        const config = readLimitsConfig(paths, kit);
        const before = readLimitsLedger(paths, kit);
        let ledger = before;
        const bots = (await listBots()).filter((bot) => only === null || only.has(bot.botId));
        // Within the window after the start: the routine clock's switches, for "Catch up on start".
        let catching = null;
        if (nowMs - startedAt <= CATCH_UP_WINDOW_MS) {
          try {
            catching = { clock: await readClock(paths), kit: await loadCatchUpKit() };
          } catch (error) {
            log(`routines: catch-up skipped this look: ${error?.message ?? error}`);
          }
        }
        const events = [];
        let modelEvents = [];
        const clockRuns = [];
        clockWakeAt = null;
        await connect(async (t3) => {
          const routines = await t3.listRoutines();
          // The routine clock first: zones re-timed, once reminders' runs recorded, an occurrence
          // with no server time run (clock.mjs).
          try {
            const mayRun = (entry, row) => {
              const bot = bots.find((candidate) => candidate.botId === entry.botId);
              if (bot === undefined) return "its Bot isn't listed";
              if (modelBlocked(row.model, readModels())) return "its model can't run on this computer";
              return catchUpBlocked(bot, row);
            };
            await applyClock({ paths, t3, routines, serverZone: timeZone, nowMs, only, log, mayRun, onRun: (run) => clockRuns.push(run), onWake: (at) => (clockWakeAt = at) });
          } catch (error) {
            log(`routines: clock pass failed: ${error?.message ?? error}`);
          }
          // Then the model guard: a routine on a model this host lacks would quietly run on Opus (models.mjs).
          let models = null;
          try {
            models = readModels();
            modelEvents = await pauseBlockedRoutines({ t3, bots, routines, models, now, log });
          } catch (error) {
            log(`routines: model guard failed: ${error?.message ?? error}`);
          }
          for (const bot of bots) {
            const previous = ledgerFor(kit, ledger, bot);
            // The clock pass's runs are automatic work, counted before this look's decision.
            let start = previous;
            for (const run of clockRuns) if (run.botId === bot.botId) start = kit.recordClockRun(start, { routineId: run.id, at: run.at });
            let next;
            try {
              const persist = (botLedger) => {
                ledger = { version: 1, bots: { ...ledger.bots, [bot.botId]: bot.identity ? { ...botLedger, identity: bot.identity } : botLedger } };
                writeLimitsLedger(paths, ledger);
              };
              next = await lookAt(t3, kit, bot, start, routines, config, nowMs, models, catching === null ? null : { ...catching, persist });
              next = kit.withHandoffRuns(next, await handoffRuns(bot), nowMs);
            } catch (error) {
              log(`limits: ${bot.botId}: ${error?.message ?? error}`);
              continue;
            }
            if (next === previous) continue;
            events.push(...kit.newLimitEvents(previous, next).map((event) => ({ botId: bot.botId, ...event })));
            ledger = { version: 1, bots: { ...ledger.bots, [bot.botId]: bot.identity ? { ...next, identity: bot.identity } : next } };
          }
        });
        // Entries from before identities (R3-015) take the identity of the Bot on their slug.
        for (const bot of bots) {
          const entry = ledger.bots[bot.botId];
          if (entry !== undefined && entry.identity === undefined && bot.identity) ledger = { version: 1, bots: { ...ledger.bots, [bot.botId]: { ...entry, identity: bot.identity } } };
        }
        if (only === null) {
          ledger = kit.pruneLedger(ledger, new Set(bots.map((bot) => bot.botId)));
          const stamped = kit.stampLimitsConfig(config, new Map(bots.map((bot) => [bot.botId, bot.identity ?? null])));
          if (stamped !== config) writeLimitsConfig(paths, stamped);
        }
        if (ledger !== before) writeLimitsLedger(paths, ledger);
        status = { state: "running", lastCycleAt: new Date(nowMs).toISOString(), error: null };
        // Every Bot's limits answer carries the cycle's time and what it changed.
        markChanged(["v1", "bots", "*", "limits"]);
        await emit(kit, events);
        for (const event of modelEvents) deliver(event);
      } catch (error) {
        status = { state: "error", lastCycleAt: status.lastCycleAt, error: String(error?.message ?? error).slice(0, 300) };
        markChanged(["v1", "bots", "*", "limits"]);
        throw error;
      }
    });
  }

  let lastError = null;
  function schedule(delay) {
    if (timer === null) return;
    timer = setTimeout(async () => {
      try {
        await cycle();
        if (lastError !== null) log("limits: looking at the server again");
        lastError = null;
      } catch (error) {
        // Once per distinct failure (T3 restarting would otherwise log every 30 s).
        const message = String(error?.message ?? error);
        if (message !== lastError) log(`limits: look at the server failed: ${message}`);
        lastError = message;
      }
      schedule(nextLookDelay(intervalMs, clockWakeAt, now()));
    }, delay);
    timer.unref?.();
  }

  /**
   * Both files for an answer that only reads: a damaged one (store.mjs LimitsFileError) gives empty
   * data and the `problem`, never a write; the worker's own look fails on it the same way.
   */
  function readForStatus(kit) {
    try {
      return { config: readLimitsConfig(paths, kit), ledger: readLimitsLedger(paths, kit), problem: null };
    } catch (error) {
      if (error instanceof LimitsFileError) return { config: kit.EMPTY_LIMITS_CONFIG, ledger: kit.EMPTY_LEDGER, problem: error.message };
      throw error;
    }
  }
  /** A file read before a write: damaged is a 503 (`limits_file_damaged`), and nothing is written. */
  function readForWrite(read) {
    try {
      return read();
    } catch (error) {
      if (error instanceof LimitsFileError) throw Object.assign(new GuardError(503, error.message), { code: "limits_file_damaged" });
      throw error;
    }
  }

  /** The Bot the slug names now (its identity), or null when the launcher knows no such Bot. */
  const findBot = async (botId) => (await listBots()).find((bot) => bot.botId === botId) ?? null;

  const botStatus = async (botId, nowMs = now()) => {
    const kit = await loadLimitsKit();
    const { config, ledger, problem } = readForStatus(kit);
    const identity = (await findBot(botId))?.identity ?? null;
    const weekTimeZone = await weekZone();
    return { ...kit.botLimitsStatus(botId, config, ledger.bots[botId], { nowMs, timeZone, weekTimeZone }, identity), timeZone, worker: status, problem };
  };

  /**
   * botStatus for many Bots in one answer (the status digest asks for every Bot): the limits
   * files, the Bot list and the week's zone read once, not once per Bot (each Bot list reads every
   * Bot's files: N Bots asked one by one read them N times). Resolves to `(botId) => status`,
   * equal to what botStatus(botId, nowMs) answers at that moment.
   */
  const botStatusReader = async (nowMs = now()) => {
    const kit = await loadLimitsKit();
    const { config, ledger, problem } = readForStatus(kit);
    const identities = new Map();
    for (const bot of await listBots()) if (!identities.has(bot.botId)) identities.set(bot.botId, bot.identity ?? null);
    const weekTimeZone = await weekZone();
    return (botId) => ({ ...kit.botLimitsStatus(botId, config, ledger.bots[botId], { nowMs, timeZone, weekTimeZone }, identities.get(botId) ?? null), timeZone, worker: status, problem });
  };

  const overview = async () => {
    const kit = await loadLimitsKit();
    const nowMs = now();
    const { config, ledger, problem } = readForStatus(kit);
    const ids = new Set([...Object.keys(ledger.bots), ...Object.keys(config.bots)]);
    const identities = new Map();
    const weekTimeZone = await weekZone();
    for (const bot of await listBots()) {
      ids.add(bot.botId);
      identities.set(bot.botId, bot.identity ?? null);
    }
    return {
      version: 1,
      timeZone,
      day: kit.localDay(nowMs, timeZone),
      resetsAt: new Date(kit.nextLocalMidnight(nowMs, timeZone)).toISOString(),
      defaults: config.defaults,
      worker: status,
      problem,
      bots: [...ids].sort().map((botId) => kit.botLimitsStatus(botId, config, ledger.bots[botId], { nowMs, timeZone, weekTimeZone }, identities.get(botId) ?? null)),
    };
  };

  return {
    timeZone,
    /** Starts the loop (first look in 5 s). Throws when another worker holds this state's lock. */
    start() {
      if (timer !== null) return;
      releaseLock = takeWorkerLock(paths);
      startedAt = now();
      status = { state: "starting", lastCycleAt: null, error: null };
      timer = 0;
      schedule(FIRST_LOOK_MS);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
      releaseLock?.();
      releaseLock = null;
      if (status.state !== "off") status = { ...status, state: "off" };
    },
    cycle,
    status: () => status,
    /** Push hook: `listener({ botId, type, at, …, text })` for every new pause and resume. */
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    /** GET /v1/limits. */
    overview,
    /** GET /v1/bots/:botId/limits. */
    botStatus,
    botStatusReader,

    /** PUT /v1/limits { defaults }. */
    putDefaults(body) {
      return enqueue(async () => {
        const kit = await loadLimitsKit();
        const patched = kit.patchDefaults(readForWrite(() => readLimitsConfig(paths, kit)), body);
        if (!patched.ok) throw new GuardError(400, patched.error);
        writeLimitsConfig(paths, patched.value);
        return overview();
      });
    },

    /**
     * PUT /v1/bots/:botId/limits. The new settings are saved first; `resume` then brings back
     * every routine the limit paused that is still paused (the cap must now be above today's
     * count), `acknowledge` hides the card. 409 when nothing is paused, 503 without T3.
     */
    putBot(botId, body) {
      return enqueue(async () => {
        const kit = await loadLimitsKit();
        const nowMs = now();
        // Only a Bot the launcher knows (R3-015): a slug nobody uses now gets no caps to inherit later.
        const known = await findBot(botId);
        if (known === null) throw new GuardError(404, "no such Bot");
        const identity = known.identity ?? null;
        const patched = kit.patchBotLimits(readForWrite(() => readLimitsConfig(paths, kit)), botId, body, identity);
        if (!patched.ok) throw new GuardError(400, patched.error);
        const { config, resume, acknowledge } = patched.value;
        const ledger = readForWrite(() => readLimitsLedger(paths, kit));
        const bot = ledgerFor(kit, ledger, known);
        const pause = kit.botLimitsStatus(botId, config, bot, { nowMs, timeZone }, identity).pause;
        if ((resume || acknowledge) && pause === null) throw new GuardError(409, "nothing of this Bot is paused by the limit today");
        if (resume) {
          const limits = kit.effectiveLimits(config, botId, identity);
          const counts = kit.dayCounts(bot, { nowMs, timeZone });
          const still = kit.overCap(counts, limits);
          if (still !== null) {
            throw Object.assign(new GuardError(409, `Raise the ${still.metric === "runs" ? "run" : "token"} cap above today's ${Math.round(still.count).toLocaleString("en-US")} first.`), { code: "still_over_cap" });
          }
          if (connect === null) throw new GuardError(503, "this launcher can't reach the server to resume the routines; try again once it runs");
        }
        writeLimitsConfig(paths, config);
        let next = bot;
        if (acknowledge) next = kit.acknowledgePause(bot, nowMs);
        if (resume) {
          await connect(async (t3) => {
            const routines = (await t3.listRoutines()).map(toRow);
            const { resume: candidates } = kit.resumable(pause, routines, { owner: true });
            const ids = [];
            for (const id of candidates) {
              const record = pause.routines.find((routine) => routine.id === id);
              if (record && (await resumeOne(t3, record, { owner: true, models: readModels() })) === "resumed") ids.push(id);
            }
            const cap = pause.metric === "runs" ? kit.effectiveLimits(config, botId, identity).runsPerDay : kit.effectiveLimits(config, botId, identity).weightedTokensPerDay;
            next = kit.recordResume(bot, { reason: "raised", cap, resumed: ids, kept: [] }, nowMs);
          });
          log(`limits: ${botId} raised and resumed`);
        }
        if (next !== bot) {
          writeLimitsLedger(paths, { version: 1, bots: { ...ledger.bots, [botId]: identity ? { ...next, identity } : next } });
          await emit(kit, kit.newLimitEvents(bot, next).map((event) => ({ botId, ...event })));
        }
        return botStatus(botId, nowMs);
      });
    },

    /**
     * DELETE /v1/bots/:botId/limits: the Bot is deleted (bot-web's delete flow), so its caps and
     * counts go too, whoever the slug names next. Unknown slugs are fine (nothing to remove).
     */
    removeBot(botId) {
      return enqueue(async () => {
        const kit = await loadLimitsKit();
        const config = readForWrite(() => readLimitsConfig(paths, kit));
        const ledger = readForWrite(() => readLimitsLedger(paths, kit));
        const removed = { config: botId in config.bots, ledger: botId in ledger.bots };
        if (removed.config) {
          const bots = { ...config.bots };
          delete bots[botId];
          writeLimitsConfig(paths, { ...config, bots });
        }
        if (removed.ledger) {
          const bots = { ...ledger.bots };
          delete bots[botId];
          writeLimitsLedger(paths, { version: 1, bots });
        }
        return { removed };
      });
    },
  };
}

