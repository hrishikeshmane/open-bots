/**
 * Routine runs that wait on the user (Connectors v1 scope: routines run in the home thread,
 * Supervised, so any approval a routine needs stops on a card until you answer).
 *
 * What that means, and what the pane says about it:
 *   - nothing expires on a timer: T3 keeps a request pending as long as the provider session that
 *     asked is alive. The run stalls rather than acts;
 *   - later runs queue behind it: T3 sends scheduled prompts with `mode: "queue"`, so the next
 *     fire (and your own messages) wait for the stalled run;
 *   - a request "expires" only when its session ends (server restart, session reaped): the card
 *     can no longer be answered (`live: false`) and the routine has to run again;
 *   - several waiting runs are summarized in ONE digest line on the Routines block (with a jump to
 *     the oldest card) instead of one alert per run.
 */
import type { ThreadChatView } from "@open-bots/t3-adapter/types";

import { epochOf } from "../chat/format.ts";
import { relativeAt, sinceAt, type MarkerOptions } from "./markers.ts";
import { routineTitle } from "./titles.ts";

export interface RoutineWaitRequest {
  readonly requestId: string;
  readonly kind: "approval" | "question";
  readonly createdAt: string;
  /** False when the session that asked is gone: the card explains, it can't be answered. */
  readonly live: boolean;
  readonly runId: string;
}

export interface RoutineWait {
  readonly routineId: string;
  /** Oldest first. */
  readonly requests: ReadonlyArray<RoutineWaitRequest>;
  /** When the oldest request started waiting (ISO). */
  readonly since: string;
  /** At least one request can still be answered. */
  readonly answerable: boolean;
  /** Later runs of this routine queued behind the stalled one. */
  readonly queuedRuns: number;
}

type ChatSlice = Pick<ThreadChatView, "runs" | "pending" | "queue" | "items">;

/** The routine that started a run: the adapter's run link, else the run's user message item. */
export function routineOfRun(chat: Pick<ThreadChatView, "runs" | "items">, runId: string | null): string | null {
  if (runId === null) return null;
  const run = chat.runs.find((candidate) => candidate.id === runId);
  if (!run) return null;
  if (run.scheduledTaskId) return run.scheduledTaskId;
  const message = chat.items.find((item) => item.kind === "user" && item.messageId === run.userMessageId);
  return message?.kind === "user" ? message.scheduledTaskId : null;
}

/** Waiting routine runs by routine id. */
export function routineWaits(chat: ChatSlice | null): ReadonlyMap<string, RoutineWait> {
  const waits = new Map<string, Array<RoutineWaitRequest>>();
  if (chat === null) return new Map();
  const add = (routineId: string | null, request: RoutineWaitRequest) => {
    if (routineId === null) return;
    const list = waits.get(routineId);
    if (list) list.push(request);
    else waits.set(routineId, [request]);
  };
  for (const approval of chat.pending.approvals) {
    if (approval.runId === null) continue;
    add(routineOfRun(chat, approval.runId), { requestId: approval.requestId, kind: "approval", createdAt: approval.createdAt, live: approval.live, runId: approval.runId });
  }
  for (const question of chat.pending.questions) {
    if (question.runId === null) continue;
    add(routineOfRun(chat, question.runId), { requestId: question.requestId, kind: "question", createdAt: question.createdAt, live: question.live, runId: question.runId });
  }
  const result = new Map<string, RoutineWait>();
  for (const [routineId, list] of waits) {
    const requests = list.toSorted((a, b) => (epochOf(a.createdAt) ?? 0) - (epochOf(b.createdAt) ?? 0));
    result.set(routineId, {
      routineId,
      requests,
      since: requests[0]!.createdAt,
      answerable: requests.some((request) => request.live),
      queuedRuns: chat.queue.messages.filter((message) => message.scheduledTaskId === routineId).length,
    });
  }
  return result;
}

/** One routine's wait as the form says it. */
export function waitLine(wait: RoutineWait, options: Pick<MarkerOptions, "nowMs" | "timeZone" | "locale">): { readonly text: string; readonly note: string } {
  const text = wait.answerable ? `Waiting on you since ${sinceAt(wait.since, options)}` : `Its request from ${relativeAt(wait.since, options)} can't be answered any more`;
  const queued = wait.queuedRuns === 0 ? "" : wait.queuedRuns === 1 ? " One more run is queued behind it." : ` ${wait.queuedRuns} more runs are queued behind it.`;
  const note = wait.answerable
    ? `Nothing it asks for happens until you answer; later runs and your messages wait their turn.${queued}`
    : `Its session ended (the server restarted or the session closed), so nothing will happen. Run it again.${queued}`;
  return { text, note };
}

export interface RoutineDigest {
  /** Routines with a run waiting on you. */
  readonly routines: number;
  readonly requests: number;
  /** Requests whose session ended (can't be answered). */
  readonly expired: number;
  readonly queuedRuns: number;
  readonly oldest: string;
  /** The oldest answerable request (else the oldest), for the jump. */
  readonly firstRequestId: string;
  /** "Morning scan is waiting on you since 7:42 AM", "2 routines are waiting on you · oldest 7:42 AM". */
  readonly text: string;
}

/** One line for every waiting routine run together, or null when none waits. */
export function routineDigest(
  waits: ReadonlyMap<string, RoutineWait>,
  titles: ReadonlyMap<string, string>,
  options: Pick<MarkerOptions, "nowMs" | "timeZone" | "locale">,
): RoutineDigest | null {
  const all = [...waits.values()];
  if (all.length === 0) return null;
  const requests = all.flatMap((wait) => wait.requests).toSorted((a, b) => (epochOf(a.createdAt) ?? 0) - (epochOf(b.createdAt) ?? 0));
  const first = requests.find((request) => request.live) ?? requests[0]!;
  const oldest = requests[0]!.createdAt;
  const expired = requests.filter((request) => !request.live).length;
  const when = sinceAt(oldest, options);
  const only = all.length === 1 ? all[0]! : null;
  const text =
    only !== null
      ? `${titles.has(only.routineId) ? routineTitle(titles.get(only.routineId)) : "A deleted routine's run"} ${only.answerable ? "is waiting on you" : "has a request that expired"} since ${when}`
      : `${all.length} routines are waiting on you · oldest since ${when}`;
  return {
    routines: all.length,
    requests: requests.length,
    expired,
    queuedRuns: all.reduce((total, wait) => total + wait.queuedRuns, 0),
    oldest,
    firstRequestId: first.requestId,
    text,
  };
}
