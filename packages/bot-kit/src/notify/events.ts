/**
 * Which changes of a Bot's home thread deserve a push, by the roster's own attention rules
 * (`deriveAttention` + `rosterStatus`): needs-you (a pending approval, question or secret), a run
 * that failed and nobody has looked at, and a finished run nobody has looked at. What a finished or
 * failed run then says is decided at send time from its outcome (routines/outcome `runOutcome`,
 * through `classifyRun` in compose.ts): a `[ROUTINE_FAILURE]` line anywhere is a failure, a quiet
 * reply sends nothing, a plan-limit notice is "hit your plan limit", and a plain finish pushes only
 * when a routine started it. Plus the limits worker's pauses (`pausedCandidate`), its model guard's
 * (`modelPausedCandidate`: a routine paused because its model isn't on this host), the saved
 * rules' sends in routines (`ruleSentCandidate`), and a handoff (or its answer) that waits for the
 * owner's tap (`handoffWaitingCandidate`: the needs-you class, Fable as-built r1). Pure: the
 * launcher's notifier feeds it every shell update of a Bot home thread, the previous summary first.
 *
 *   detectPushCandidates(prev, next, { now })   what is new in `next`
 *   stillRelevant(candidate, current)          is it still true when the batch is sent?
 *
 * Each candidate has a dedupe key: `request:<id>` (one push per request), `run:<id>` (one per run)
 * `pause:<botId>:<key>` (one per pause), `model-pause:<botId>:<key>` (one per routine and model),
 * `rule:<requestId>` (one per rule-allowed send) or `handoff:<recordId>:<which>` (one per waiting
 * handoff, one per waiting answer).
 */
import type { AttentionInput } from "@open-bots/t3-adapter/types";

import { deriveAttention } from "../roster/attention.ts";
import { rosterStatus } from "../roster/status.ts";

/** The home-thread facts detection needs: an adapter `ThreadSummary` fits. */
export interface PushThread extends AttentionInput {
  readonly id: string;
  /** The thread's latest run (T3's `latestRunId`); without it there is no run to push about. */
  readonly latestRunId?: string | null;
}

export type PushCandidate =
  | {
      readonly kind: "needs-you";
      readonly key: string;
      readonly threadId: string;
      readonly requestId: string;
      /** T3's request kind (`command`, `user_input`, …). */
      readonly requestKind: string;
      readonly at: number;
    }
  | { readonly kind: "run-failed"; readonly key: string; readonly threadId: string; readonly runId: string; readonly at: number }
  | { readonly kind: "run-done"; readonly key: string; readonly threadId: string; readonly runId: string; readonly at: number }
  | {
      /**
       * The same request still waits, `n` (1 or 2) reminder delays after it arrived and nobody has
       * seen it (notify/reminders.ts `dueReminders`). `since`: when it arrived (epoch ms).
       */
      readonly kind: "reminder";
      readonly key: string;
      readonly threadId: string;
      readonly requestId: string;
      readonly requestKind: string;
      readonly at: number;
      readonly n: 1 | 2;
      readonly since: number;
    }
  | {
      /** The cap on automatic work paused a Bot's routines (the launcher's limits worker). */
      readonly kind: "auto-paused";
      readonly key: string;
      readonly threadId: null;
      readonly at: number;
      readonly metric: "runs" | "tokens";
      readonly count: number;
    }
  | {
      /**
       * The launcher paused one of the Bot's routines because its own model isn't available on this
       * host (its model guard, QA-2 B3 review: Claude would quietly run its own default). It stays
       * paused until the owner switches it: a needs-you push, one per routine and model.
       */
      readonly kind: "model-paused";
      readonly key: string;
      readonly threadId: null;
      readonly at: number;
      /** The routine's model id (never its title). */
      readonly model: string;
    }
  | {
      /**
       * A saved rule allowed a send (destination) or a fetch (web-host) in a routine's run (the
       * launcher's rules answerer; Fable round 1 change 8, step 4 review): every one is pushed, so a
       * standing rule is never silent while you are away.
       */
      readonly kind: "rule-sent";
      readonly key: string;
      readonly threadId: null;
      readonly at: number;
      /** "Send to sam@acme.example", "Fetch from docs.example.com": the card's own line (summary privacy only). */
      readonly detail: string | null;
    }
  | {
      /**
       * A handoff waits for the owner's Send in the sender's chat (`which: "handoff"`), or its answer
       * waits for Send back in the receiver's (`"answer"`): the launcher's handoff worker. Shown as
       * needs-you (its toggle, presence, quiet hours), so the loop never stalls silently into expiry.
       */
      readonly kind: "handoff-waiting";
      readonly key: string;
      /** The chat the card is in: watching it holds the push back. */
      readonly threadId: string;
      readonly at: number;
      readonly which: "handoff" | "answer";
      readonly recordId: string;
      /** The other Bot's display name (the receiver for a handoff, the sender for an answer). */
      readonly other: string;
    };

/** A finished run or failure this old on first sight (a restart, a fresh setup) is history, not news. */
export const FIRST_SIGHT_RECENT_MS = 15 * 60_000;

const epoch = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : null;
};

export const requestKey = (requestId: string): string => `request:${requestId}`;
export const runKey = (runId: string): string => `run:${runId}`;
export const pauseKey = (botId: string, key: string): string => `pause:${botId}:${key}`;
export const ruleSentKey = (requestId: string): string => `rule:${requestId}`;
export const handoffWaitingKey = (recordId: string, which: "handoff" | "answer"): string => `handoff:${recordId}:${which}`;

/** The handoff worker's event (`onHandoffEvent`) as a candidate when it is a card that waits for the owner, else null. */
export function handoffWaitingCandidate(
  event: { readonly type?: unknown; readonly which?: unknown; readonly recordId?: unknown; readonly botId?: unknown; readonly threadId?: unknown; readonly other?: unknown; readonly at?: unknown },
  now: number,
): Extract<PushCandidate, { kind: "handoff-waiting" }> | null {
  if (event.type !== "handoff-waiting" || (event.which !== "handoff" && event.which !== "answer")) return null;
  if (typeof event.recordId !== "string" || !/^ho_[0-9a-f]{16}$/u.test(event.recordId) || typeof event.botId !== "string" || event.botId === "" || typeof event.threadId !== "string" || event.threadId === "") return null;
  const other = typeof event.other === "string" && event.other.trim() !== "" ? Array.from(event.other.trim()).slice(0, 80).join("") : "another Bot";
  return { kind: "handoff-waiting", key: handoffWaitingKey(event.recordId, event.which), threadId: event.threadId, at: epoch(typeof event.at === "string" ? event.at : null) ?? now, which: event.which, recordId: event.recordId, other };
}

export const modelPauseKey = (botId: string, key: string): string => `model-pause:${botId}:${key}`;

/**
 * The model guard's event (the launcher's `onLimitEvent`, type `model-paused`) as a candidate, else
 * null. Only the model id is kept (≤ 120 characters): never the routine's title.
 */
export function modelPausedCandidate(
  event: { readonly botId?: unknown; readonly key?: unknown; readonly type?: unknown; readonly at?: unknown; readonly model?: unknown; readonly routineId?: unknown },
  now: number,
): Extract<PushCandidate, { kind: "model-paused" }> | null {
  if (event.type !== "model-paused" || typeof event.botId !== "string" || event.botId === "" || typeof event.key !== "string" || event.key === "") return null;
  if (typeof event.model !== "string" || event.model.trim() === "") return null;
  return { kind: "model-paused", key: modelPauseKey(event.botId, event.key), threadId: null, at: epoch(typeof event.at === "string" ? event.at : null) ?? now, model: Array.from(event.model.trim()).slice(0, 120).join("") };
}

/**
 * The rules answerer's event (the launcher's `onRuleEvent`) as a candidate when it is a send a rule
 * allowed in a routine's run, else null. The detail is at most 120 characters of plain text.
 */
export function ruleSentCandidate(
  event: { readonly botId?: unknown; readonly type?: unknown; readonly requestId?: unknown; readonly at?: unknown; readonly detail?: unknown },
  now: number,
): Extract<PushCandidate, { kind: "rule-sent" }> | null {
  if (event.type !== "rule-sent" || typeof event.botId !== "string" || event.botId === "" || typeof event.requestId !== "string" || event.requestId === "") return null;
  const detail = typeof event.detail === "string" && event.detail.trim() !== "" ? Array.from(event.detail.trim()).slice(0, 120).join("") : null;
  return { kind: "rule-sent", key: ruleSentKey(event.requestId), threadId: null, at: epoch(typeof event.at === "string" ? event.at : null) ?? now, detail };
}

/**
 * The limits worker's event (`onLimitEvent`) as a candidate when it is a pause, else null. Only
 * the metric and the count are kept: never the routines' titles.
 */
export function pausedCandidate(
  event: { readonly botId: string; readonly key: string; readonly type: string; readonly at?: string | null; readonly metric?: string; readonly count?: number },
  now: number,
): Extract<PushCandidate, { kind: "auto-paused" }> | null {
  if (event.type !== "paused" || typeof event.key !== "string" || event.key === "" || typeof event.botId !== "string" || event.botId === "") return null;
  const metric = event.metric === "tokens" ? "tokens" : "runs";
  const count = typeof event.count === "number" && Number.isFinite(event.count) && event.count >= 0 ? event.count : 0;
  return { kind: "auto-paused", key: pauseKey(event.botId, event.key), threadId: null, at: epoch(event.at) ?? now, metric, count };
}

/**
 * What is new in `next` compared with `prev` (null: first sight, e.g. the worker just connected).
 * On first sight a pending request always counts (it still waits, and nobody may have been told),
 * a failure or finished run only when it completed within `recentMs`.
 */
export function detectPushCandidates(
  prev: PushThread | null,
  next: PushThread,
  options: {
    readonly now: number;
    readonly recentMs?: number;
    /**
     * Epoch ms push was turned on, when the notifier started because of it (not a restart): a run
     * that ended before it is history, never a push on first sight (QA pass 2: a stale "finished a
     * routine" right after turning push on).
     */
    readonly since?: number | null;
  },
): ReadonlyArray<PushCandidate> {
  const status = rosterStatus(deriveAttention(next));
  const recentMs = options.recentMs ?? FIRST_SIGHT_RECENT_MS;
  if (status === "needs-you" && next.pendingRuntimeRequest) {
    const request = next.pendingRuntimeRequest;
    if (prev?.pendingRuntimeRequest?.id === request.id) return [];
    return [{ kind: "needs-you", key: requestKey(request.id), threadId: next.id, requestId: request.id, requestKind: request.kind, at: epoch(request.createdAt) ?? options.now }];
  }
  const runId = next.latestRunId ?? null;
  if (runId === null || (status !== "error" && status !== "unread")) return [];
  const completedAt = epoch(next.latestRunCompletedAt);
  const at = completedAt ?? options.now;
  if (prev === null) {
    if (options.now - at > recentMs) return [];
    if (typeof options.since === "number" && completedAt !== null && completedAt < options.since) return [];
  } else {
    const prevStatus = rosterStatus(deriveAttention(prev));
    const sameRun = prev.latestRunId === runId && epoch(prev.latestRunCompletedAt) === completedAt;
    if (sameRun && prevStatus === status) return [];
  }
  if (status === "error") return [{ kind: "run-failed", key: runKey(runId), threadId: next.id, runId, at }];
  return [{ kind: "run-done", key: runKey(runId), threadId: next.id, runId, at }];
}

/**
 * Still true now (`current` is the thread's newest summary, null when it is gone): the request is
 * still the pending one, the run is still the latest and still unseen. A request answered within
 * the batch window, or a run the user watched finish, sends nothing. A pause and a rule's send stay true.
 */
export function stillRelevant(candidate: PushCandidate, current: PushThread | null): boolean {
  // A pause, a model pause and a rule's send stay true; a waiting handoff is checked against the ledger by the launcher.
  if (candidate.kind === "auto-paused" || candidate.kind === "rule-sent" || candidate.kind === "model-paused" || candidate.kind === "handoff-waiting") return true;
  if (current === null) return false;
  if (candidate.kind === "needs-you" || candidate.kind === "reminder") return current.pendingRuntimeRequest?.id === candidate.requestId;
  if (current.latestRunId !== candidate.runId) return false;
  const status = rosterStatus(deriveAttention(current));
  return candidate.kind === "run-failed" ? status === "error" : status === "unread";
}
