// A Codex Bot's run on a model Codex can't use, which the pinned T3 never sees end.
//
// Codex 0.165 (openai/codex #56445) ends such a turn with `codexErrorInfo: "modelNotFound"`. The
// Codex schema in T3's effect-codex-app-server has no such value, and its client drops a
// notification that fails to decode (client.ts `Effect.ignore`): the `error` and the
// `turn/completed` are both lost, so the run stays "running" with nothing left to end it. Codex
// still writes the turn's end to the session's rollout: an `event_msg` `task_complete` for the turn
// with `error: { message, codex_error_info: "model_not_found" }`.
//
// This watch looks for that line for each codex-bots run T3 still has running, by Codex's own turn
// id (T3's provider turn's native ref), and stops the run with a reason that carries the failure
// (t3-adapter codexTurnFailure.ts `codexTurnFailureReason`). T3 settles the run at once and keeps
// the reason as its interrupt request, which the chat view reads back as the failed run with T3's
// error item, so the chat shows the model card. Routines, handoffs and channel chats waiting on the
// run are released the same way. Only a code the adapter reads back (CODEX_TURN_FAILURE_CODES) is
// acted on; any other turn end is T3's to see. Goes when T3's schema knows the value
// (FOUNDATION "Upstream asks").
import { loadScriptClient } from "../limits/kit.mjs";
import { findLineFromEnd, recentRollouts, ROLLOUT_LIMITS } from "./codexRollout.mjs";
import { CODEX_BOTS_INSTANCE_ID } from "./codexBotsConfig.mjs";

/** A Codex turn id as Codex writes it (a UUID): never anything JSON would escape. */
const TURN_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

/** Small reads: the turn's end is the last line Codex wrote for it, and this runs every few seconds. */
export const TURN_END_LIMITS = Object.freeze({ ...ROLLOUT_LIMITS, tailBytes: 64 * 1024, maxLineBytes: 256 * 1024, maxScanBytes: 4 * 1024 * 1024 });

/** How often running codex-bots runs are looked at. */
export const CHECK_INTERVAL_MS = 3_000;
/** A turn's end this recent is left to T3 (on a Codex whose notification it can read, it is already settling the run). */
export const SETTLE_GRACE_MS = 2_000;
/** Stops of one run tried at most this often (one retry, on the next sweep). */
export const MAX_STOP_TRIES = 2;
/** A run's turn ids are read from T3 again this often (a Codex goal keeps one run across turns). */
const TURN_IDS_REFRESH_MS = 30_000;

/**
 * The end Codex recorded for turn `turnId` when it is a failure the adapter reads back:
 * `{ code, message, endedAt }` (the app-server code, Codex's message, ms) or null. Reads only rollouts
 * written since `sinceMs` (the run's start, less a minute). Pure but for the reads.
 */
export function rolloutTurnFailure(codexHome, turnId, { codes, sinceMs = 0, now = Date.now(), limits = TURN_END_LIMITS } = {}) {
  if (typeof turnId !== "string" || !TURN_ID.test(turnId)) return null;
  const needle = `"turn_id":"${turnId}"`;
  const isEnd = (entry) => entry?.type === "event_msg" && entry.payload?.type === "task_complete" && entry.payload.turn_id === turnId;
  const budget = { left: limits.maxScanBytes };
  for (const { file, mtimeMs } of recentRollouts(codexHome, { now, limits })) {
    if (mtimeMs < sinceMs || budget.left <= 0) continue;
    const found = findLineFromEnd(file, needle, isEnd, { limits, budget: budget.left });
    budget.left -= found.read;
    if (found.entry === null) continue;
    const error = found.entry.payload.error;
    const code = typeof error?.codex_error_info === "string" ? codes[error.codex_error_info] : undefined;
    if (code === undefined || typeof error.message !== "string") return null;
    const completedAt = Number(found.entry.payload.completed_at);
    const endedAt = Number.isFinite(completedAt) ? completedAt * 1000 : Date.parse(found.entry.timestamp ?? "");
    return { code, message: error.message, endedAt: Number.isFinite(endedAt) ? endedAt : now };
  }
  return null;
}

/**
 * The watch. `lookups()`: the open shell session's lookups (watchShell `onOpen`: `projection`,
 * `interruptRun`), or null while disconnected. `observe(thread)` takes every shell thread summary.
 * `kit` (tests): the adapter's helpers (`runNativeTurnIds`, `codexTurnFailureReason`,
 * `CODEX_TURN_FAILURE_CODES`).
 */
export function createCodexTurnWatch({ paths, lookups, log = () => {}, now = Date.now, intervalMs = CHECK_INTERVAL_MS, graceMs = SETTLE_GRACE_MS, kit = null, readFailure = rolloutTurnFailure }) {
  /** threadId → { runId, seenAt, turnIds, turnIdsAt } for its running codex-bots run. */
  const running = new Map();
  /** Runs already stopped (or whose stop was refused twice): never stopped again. */
  const handled = new Set();
  let timer = null;
  let busy = false;
  let stopped = 0;

  function observe(thread) {
    const runId = thread.providerInstanceId === CODEX_BOTS_INSTANCE_ID ? (thread.activeRunId ?? null) : null;
    if (runId === null || handled.has(runId)) {
      running.delete(thread.id);
      return;
    }
    if (running.get(thread.id)?.runId !== runId) running.set(thread.id, { runId, seenAt: now(), turnIds: [], turnIdsAt: 0 });
  }

  async function check(threadId, entry, open, helpers) {
    const read = async () => {
      const projection = await open.projection(threadId);
      const run = projection.runs.find((candidate) => candidate.id === entry.runId);
      return run?.status === "running" && run.providerInstanceId === CODEX_BOTS_INSTANCE_ID ? { projection, run } : null;
    };
    if (entry.turnIds.length === 0 || now() - entry.turnIdsAt > TURN_IDS_REFRESH_MS) {
      const live = await read();
      if (live === null) {
        running.delete(threadId);
        return;
      }
      entry.turnIds = helpers.runNativeTurnIds(live.projection, entry.runId);
      entry.turnIdsAt = now();
      entry.sinceMs = Date.parse(String(live.run.startedAt ?? live.run.requestedAt ?? "")) - 60_000;
    }
    // Only the run's newest turn: in a Codex goal an earlier turn's end says nothing about the one going now.
    const turnId = entry.turnIds.at(-1);
    if (turnId === undefined) return;
    const failure = readFailure(paths.codexBotsDir, turnId, { codes: helpers.CODEX_TURN_FAILURE_CODES, sinceMs: Number.isFinite(entry.sinceMs) ? entry.sinceMs : 0, now: now() });
    if (failure === null || now() - failure.endedAt < graceMs) return;
    // T3 may have settled it, or started another turn of it, meanwhile: only a run still running, on this turn, is stopped.
    const live = await read();
    if (live === null) {
      running.delete(threadId);
      return;
    }
    const current = helpers.runNativeTurnIds(live.projection, entry.runId);
    if (current.at(-1) !== turnId) {
      entry.turnIds = current;
      entry.turnIdsAt = now();
      return;
    }
    try {
      await open.interruptRun(threadId, entry.runId, helpers.codexTurnFailureReason(failure));
    } catch (error) {
      // Once more on the next sweep, then left as T3 has it (never a stop loop).
      entry.failedStops = (entry.failedStops ?? 0) + 1;
      const giveUp = entry.failedStops >= MAX_STOP_TRIES;
      if (giveUp) {
        handled.add(entry.runId);
        running.delete(threadId);
      }
      log(`codex: run ${entry.runId} ended in Codex (${failure.code}); stopping it failed${giveUp ? "" : " (trying again)"}: ${error?.message ?? error}`);
      return;
    }
    handled.add(entry.runId);
    running.delete(threadId);
    stopped += 1;
    log(`codex: run ${entry.runId} ended in Codex (${failure.code}) but the server never saw it end; stopped it as failed`);
  }

  async function tick() {
    const open = lookups();
    if (busy || open === null || running.size === 0 || typeof paths.codexBotsDir !== "string") return;
    busy = true;
    try {
      const helpers = kit ?? (await loadScriptClient());
      for (const [threadId, entry] of [...running]) {
        if (now() - entry.seenAt < graceMs) continue;
        await check(threadId, entry, open, helpers).catch((error) => log(`codex: checking run ${entry.runId}: ${error?.message ?? error}`));
      }
    } finally {
      busy = false;
      if (handled.size > 5000) handled.clear();
    }
  }

  return {
    observe,
    forget: (threadId) => running.delete(threadId),
    tick,
    start() {
      timer ??= setInterval(() => void tick(), intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
    status: () => ({ watching: running.size, stopped }),
  };
}
