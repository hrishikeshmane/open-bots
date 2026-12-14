import type { AttentionInput } from "@open-bots/t3-adapter/types";

/**
 * What a Bot's avatar shows (HLD: "Show progress quietly"). Derived from the
 * home thread's summary (the adapter's `AttentionInput`, part of every
 * `ThreadSummary`), so it needs no thread detail.
 */
export type AttentionState =
  | "idle" //       nothing going on
  | "thinking" //   a run is queued or starting
  | "working" //    a run is running
  | "waiting" //    the Bot needs you: approval, question or secret
  | "failed" //     the last run failed and nobody has looked
  | "done"; //      finished since you last looked

export interface Attention {
  readonly state: AttentionState;
  /** Something new since the user last visited the thread. */
  readonly unread: boolean;
  /** One-line, human label for the roster row (e.g. "Needs approval"). */
  readonly label: string;
}

/** The thread facts attention needs: an adapter `ThreadSummary` (or just its `AttentionInput` part). */
export type AttentionShell = AttentionInput;

const IDLE: Attention = { state: "idle", unread: false, label: "" };

function epoch(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return Date.parse(value);
  if (typeof value === "object" && "epochMilliseconds" in (value as object)) {
    return (value as { epochMilliseconds: number }).epochMilliseconds;
  }
  if (value instanceof Date) return value.getTime();
  return null;
}

/**
 * T3 parks a run at "waiting" after its turn: while background work it started drains (Grok's
 * "Waiting on results") or it waits on a chat it started, and for a moment while the turn settles.
 * Only the first two are something to wait for; a settle is the reply already in the feed (QA
 * chat-14). Older fixtures without the counts keep "waiting" as waiting.
 */
function waitsOnResults(shell: AttentionShell): boolean {
  if (shell.backgroundTasks === undefined && shell.blockedOnThreadWait === undefined) return true;
  return (shell.backgroundTasks ?? 0) > 0 || shell.blockedOnThreadWait === true;
}

export interface AttentionOptions {
  /**
   * This page can't reach the computer (chat `computerUnreachable`): the shell is the last one it
   * heard, so a run in it may have ended or not. Nothing is said to be at work; the rest stands
   * (a card that needs you, a failure, news since you last looked).
   */
  readonly unreachable?: boolean;
}

export function deriveAttention(shell: AttentionShell | null | undefined, options: AttentionOptions = {}): Attention {
  const live = liveAttention(shell);
  if (options.unreachable !== true || (live.state !== "working" && live.state !== "thinking")) return live;
  // What the row says for a Bot at rest: its news since you last looked, else nothing.
  return live.unread ? { state: "done", unread: true, label: "Done" } : IDLE;
}

function liveAttention(shell: AttentionShell | null | undefined): Attention {
  if (!shell) return IDLE;
  const completedAt = epoch(shell.latestRunCompletedAt);
  const visitedAt = epoch(shell.lastVisitedAt);
  const unread = completedAt !== null && (visitedAt === null || visitedAt < completedAt);

  if (shell.pendingRuntimeRequest) {
    const kind = shell.pendingRuntimeRequest.kind;
    const label = kind === "user_input" ? "Has a question" : "Needs approval";
    return { state: "waiting", unread: true, label };
  }
  switch (shell.status) {
    case "preparing":
    case "queued":
    case "starting":
      return { state: "thinking", unread, label: "Thinking…" };
    case "running":
      return { state: "working", unread, label: "Working…" };
    case "waiting":
      // A wait on the user is a pending runtime request, handled above.
      if (waitsOnResults(shell)) return { state: "working", unread, label: "Waiting on results" };
      break;
    case "failed":
      return { state: "failed", unread, label: shell.lastError ? "Failed" : "Couldn't reply" };
    default:
      break;
  }
  if (shell.activityRunStatus === "running" || shell.activityRunStatus === "starting" || shell.activityRunStatus === "preparing") {
    return { state: "working", unread, label: "Working…" };
  }
  if (shell.activityRunStatus === "waiting" && waitsOnResults(shell)) return { state: "working", unread, label: "Waiting on results" };
  if (unread) return { state: "done", unread: true, label: "Done" };
  return IDLE;
}

/** Lower sorts first: things that need the user rise to the top of a section. */
export const ATTENTION_PRIORITY: Readonly<Record<AttentionState, number>> = {
  waiting: 0,
  failed: 1,
  done: 2,
  working: 3,
  thinking: 3,
  idle: 4,
};
