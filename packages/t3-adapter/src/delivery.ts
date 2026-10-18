/**
 * Handoff delivery into a Bot's chat: reserve, restart, verify, release, verify (docs/hld/
 * handoffs-rooms.md "Phase 1 measurements", the documented deviation from Fable r1 change 1).
 *
 * What T3 does (measured on the pinned T3 with the fake agent, scripts/qa/handoff-delivery-measure.ts):
 *   - after `provider-session.detach` the next run gets the SAME provider session id (the provider
 *     thread keeps it; T3 starts a new session record under it), so "a new session id" can't be
 *     checked, and the record's createdAt doesn't help either (in the race the owner's session is
 *     created after both dispatches);
 *   - a `start_immediately` while a run is active is queued behind it (no refusal), and would run
 *     in that run's session: the one the owner may just have granted "Allow this session" in;
 *   - `defer_start` makes a run that waits `preparing` until `prepared-run.release`, and holds the
 *     thread meanwhile: a message that lands then queues behind it.
 * So a delivery reserves the chat first (`defer_start`), detaches every live session while it
 * holds it, checks that nothing ran since, releases, and checks again once it started: no run
 * between the pre-reserve baseline and the delivery. Run order, not session ids: sessions start
 * only for runs, so the first run after a detach that left no live session runs in a session
 * started for it. And, at start, the agent's own conversation: the run's native thread (the
 * attempt's `nativeThreadId`, else its provider thread's `nativeThreadRef`) must be one no run
 * before the reservation had (`priorNatives`). A detach the projection showed done before the
 * agent let go (seen once in the e2e: the delivery ran in the owner's session) is caught here.
 * Pure (contracts types only) so the launcher and Node scripts use it.
 */
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";

type Projection = Pick<OrchestrationV2ThreadProjection, "runs" | "providerSessions"> & Partial<Pick<OrchestrationV2ThreadProjection, "providerThreads" | "attempts">>;

/** Statuses during which a run holds the thread (T3's isBlockingRun). */
const BLOCKING = new Set(["preparing", "starting", "running", "waiting"]);
/** Statuses after which a run is over. */
export const ENDED_RUN_STATUSES: ReadonlySet<string> = new Set(["completed", "failed", "cancelled", "interrupted", "rolled_back"]);

const liveSessionIds = (projection: Projection): ReadonlyArray<string> =>
  projection.providerSessions.filter((session) => session.status !== "stopped" && session.status !== "error").map((session) => String(session.id));

/** A native thread id T3 really has (it writes `pending:<run>` placeholders before the agent says). */
const realNative = (value: unknown): value is string => typeof value === "string" && value !== "" && !value.startsWith("pending:");

const highestOrdinal = (projection: Projection): number => projection.runs.reduce((max, run) => Math.max(max, run.ordinal), 0);

export type DeliveryReadiness =
  /** Busy now: try again later (a run, a queued run about to start, or background work). */
  | { readonly kind: "busy"; readonly reason: "run" | "queued" | "background" }
  /**
   * Quiet: reserve now, with this baseline (the highest run ordinal so far) and the native threads
   * (agent conversations) the chat has had: the delivery must run in none of them.
   */
  | { readonly kind: "ready"; readonly baseline: number; readonly priorNatives: ReadonlyArray<string> };

/** Every native thread (agent conversation) the projection names: its provider threads' and its attempts'. */
export function nativeThreadIds(projection: Projection): ReadonlyArray<string> {
  const ids = new Set<string>();
  for (const thread of projection.providerThreads ?? []) if (realNative(thread.nativeThreadRef?.nativeId)) ids.add(thread.nativeThreadRef.nativeId);
  for (const attempt of projection.attempts ?? []) if (realNative(attempt.nativeThreadId)) ids.add(attempt.nativeThreadId);
  return [...ids];
}

/**
 * The native thread a run's latest attempt runs in: T3 writes it on the attempt when the turn
 * starts, from the thread the agent's session loaded (ProviderTurnStartService). Null until then:
 * the provider thread row is reused across sessions and keeps the previous conversation's id until
 * the new session reports its own, so it says nothing about this run.
 */
function nativeOfRun(projection: Projection, runId: string): string | null {
  const attempt = (projection.attempts ?? []).filter((candidate) => String(candidate.runId) === runId).at(-1);
  if (attempt === undefined || attempt.status === "pending") return null;
  return realNative(attempt.nativeThreadId) ? attempt.nativeThreadId : null;
}

/** Whether a delivery may reserve the chat now. */
export function deliveryReadiness(projection: Projection): DeliveryReadiness {
  if (projection.runs.some((run) => BLOCKING.has(run.status))) return { kind: "busy", reason: "run" };
  if (projection.runs.some((run) => run.status === "queued" && run.queueHeld !== true)) return { kind: "busy", reason: "queued" };
  const live = new Set(liveSessionIds(projection));
  const background = (projection.providerThreads ?? []).some(
    (thread) => thread.providerSessionId !== null && live.has(String(thread.providerSessionId)) && (thread.pendingBackgroundTasks ?? []).length > 0,
  );
  if (background) return { kind: "busy", reason: "background" };
  return { kind: "ready", baseline: highestOrdinal(projection), priorNatives: nativeThreadIds(projection) };
}

export type ReservationCheck =
  /** T3 has no run for the message (yet, or it was cancelled). */
  | { readonly kind: "missing" }
  /** A run was active, so T3 queued the reservation: cancel it at once and try again later. */
  | { readonly kind: "queued"; readonly runId: string }
  /** Reserved; these sessions are still live: detach them, then check again. */
  | { readonly kind: "reserved"; readonly runId: string; readonly liveSessionIds: ReadonlyArray<string> }
  /** Reserved, no live session, and no run since the baseline but this one: release it. */
  | { readonly kind: "ready"; readonly runId: string }
  /** Something else happened (another run after the baseline, the run left `preparing`): cancel or interrupt it, never release. */
  | { readonly kind: "broken"; readonly runId: string; readonly reason: string };

/** Where a reservation stands (between `defer_start` and `prepared-run.release`). */
export function reservationCheck(projection: Projection, input: { readonly messageId: string; readonly baseline: number }): ReservationCheck {
  const run = projection.runs.find((candidate) => String(candidate.userMessageId) === input.messageId) ?? null;
  if (run === null) return { kind: "missing" };
  const runId = String(run.id);
  if (run.status === "queued") return { kind: "queued", runId };
  if (run.status !== "preparing") return { kind: "broken", runId, reason: `the reserved run is ${run.status}, not waiting` };
  const others = projection.runs.filter((candidate) => candidate.ordinal > input.baseline && candidate.id !== run.id && candidate.ordinal < run.ordinal);
  if (others.length > 0) return { kind: "broken", runId, reason: "another run came first" };
  const live = liveSessionIds(projection);
  if (live.length > 0) return { kind: "reserved", runId, liveSessionIds: live };
  return { kind: "ready", runId };
}

export type StartCheck =
  | { readonly kind: "missing" }
  /** Not released yet (still `preparing`). */
  | { readonly kind: "preparing"; readonly runId: string }
  /** Started (or over), with no run between the baseline and it: it runs in a session started for it. */
  | { readonly kind: "fresh"; readonly runId: string; readonly status: string }
  /** It started after another run, or in a way the reservation can't vouch for: interrupt it, refuse the handoff. */
  | { readonly kind: "stale"; readonly runId: string; readonly reason: string };

/**
 * Whether the delivery's run started fresh (after `prepared-run.release`). `priorNatives` (the
 * readiness's): when given, the run must run in a native thread none of them is; until its native
 * thread is known it is still `preparing`.
 */
export function startCheck(projection: Projection, input: { readonly messageId: string; readonly baseline: number; readonly priorNatives?: ReadonlyArray<string> | null }): StartCheck {
  const run = projection.runs.find((candidate) => String(candidate.userMessageId) === input.messageId) ?? null;
  if (run === null) return { kind: "missing" };
  const runId = String(run.id);
  if (run.status === "preparing") return { kind: "preparing", runId };
  if (run.status === "queued") return { kind: "stale", runId, reason: "it was queued behind another run" };
  const before = projection.runs.filter((candidate) => candidate.ordinal > input.baseline && candidate.ordinal < run.ordinal);
  if (before.length > 0) return { kind: "stale", runId, reason: "another run came between the restart and it" };
  if (Array.isArray(input.priorNatives)) {
    const native = nativeOfRun(projection, runId);
    if (native === null) return ENDED_RUN_STATUSES.has(run.status) ? { kind: "stale", runId, reason: "it ended before its agent session was known" } : { kind: "preparing", runId };
    if (input.priorNatives.includes(native)) return { kind: "stale", runId, reason: "it ran in an agent session an earlier run had" };
  }
  return { kind: "fresh", runId, status: run.status };
}

/** The run T3 made for a delivered message, or null. */
export function runOfMessage(projection: Pick<OrchestrationV2ThreadProjection, "runs">, messageId: string): { readonly id: string; readonly status: string; readonly ordinal: number } | null {
  const run = projection.runs.find((candidate) => String(candidate.userMessageId) === messageId);
  return run === undefined ? null : { id: String(run.id), status: run.status, ordinal: run.ordinal };
}
