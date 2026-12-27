/**
 * Deliveries into a Bot's chat (handoffs, room wakes, channel messages): whether the chat is quiet
 * enough to take one, and the run T3 made for it. A handoff or a room wake goes in as T3's own
 * fresh-context send (script.ts `deliver({ freshContext: true })`): the server starts it in a new
 * agent session and ends the chat's earlier ones, so nothing here checks freshness.
 * Pure (contracts types only) so the launcher and Node scripts use it.
 */
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";

type Projection = Pick<OrchestrationV2ThreadProjection, "runs" | "providerSessions"> & Partial<Pick<OrchestrationV2ThreadProjection, "providerThreads">>;

/** Statuses during which a run holds the thread (T3's isBlockingRun). */
const BLOCKING = new Set(["preparing", "starting", "running", "waiting"]);

export type DeliveryReadiness =
  /** Busy now: try again later (a run, a queued run about to start, or background work a fresh session would end). */
  | { readonly kind: "busy"; readonly reason: "run" | "queued" | "background" }
  /** Quiet: deliver now. `baseline`: the highest run ordinal so far (the handoff record keeps it). */
  | { readonly kind: "ready"; readonly baseline: number };

/** Whether a delivery may go into the chat now. */
export function deliveryReadiness(projection: Projection): DeliveryReadiness {
  if (projection.runs.some((run) => BLOCKING.has(run.status))) return { kind: "busy", reason: "run" };
  if (projection.runs.some((run) => run.status === "queued" && run.queueHeld !== true)) return { kind: "busy", reason: "queued" };
  const live = new Set(projection.providerSessions.filter((session) => session.status !== "stopped" && session.status !== "error").map((session) => String(session.id)));
  const background = (projection.providerThreads ?? []).some(
    (thread) => thread.providerSessionId !== null && live.has(String(thread.providerSessionId)) && (thread.pendingBackgroundTasks ?? []).length > 0,
  );
  if (background) return { kind: "busy", reason: "background" };
  return { kind: "ready", baseline: projection.runs.reduce((max, run) => Math.max(max, run.ordinal), 0) };
}

/** The run T3 made for a delivered message, or null. */
export function runOfMessage(projection: Pick<OrchestrationV2ThreadProjection, "runs">, messageId: string): { readonly id: string; readonly status: string; readonly ordinal: number } | null {
  const run = projection.runs.find((candidate) => String(candidate.userMessageId) === messageId);
  return run === undefined ? null : { id: String(run.id), status: run.status, ordinal: run.ordinal };
}
