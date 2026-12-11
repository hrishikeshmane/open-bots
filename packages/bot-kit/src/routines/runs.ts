/**
 * Runs as the chat window has them (the adapter's ThreadChatView: a bounded window, so only
 * recent runs): each run's final reply and failed error, its outcome (outcome.ts), and the latest
 * run of every routine. The routines pane reads its markers from these; the chat feed folds and
 * labels runs with the same reply markers. Pure.
 */
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";

import { epochOf } from "../chat/format.ts";
import { awayDeclinedLine, awayDeclines } from "./away.ts";
import { runOutcome, type RunOutcome } from "./outcome.ts";
import { routineOfRun } from "./waits.ts";

export interface RunReply {
  readonly runId: string;
  /** The run's last non-empty assistant message, else null. */
  readonly text: string | null;
  readonly itemId: string | null;
  /** When that message finished (else started). */
  readonly at: string | null;
  readonly streaming: boolean;
  /** The run's failed error item (T3's provider failure), when it has one. */
  readonly error: { readonly message: string; readonly failureClass: string; readonly resetAt: string | null } | null;
  /** Steps of the run that failed (a tool's failed output, a failed command or item): never quiet. */
  readonly failedSteps: number;
}

const NOT_STEPS: ReadonlySet<string> = new Set(["user", "assistant", "reasoning", "plan", "todo", "error"]);

/** A step that failed (as the chat's work log marks it "fail"). */
export function isFailedStep(item: ChatItem): boolean {
  if (item.kind === "tool") return item.outputFailed || item.status === "failed";
  if (item.kind === "command") return item.failed || item.status === "failed";
  return !NOT_STEPS.has(item.kind) && item.status === "failed";
}

/** Each run's final reply and failure, from the window's items (timeline order). */
export function runReplies(items: ReadonlyArray<ChatItem>): ReadonlyMap<string, RunReply> {
  const replies = new Map<string, RunReply>();
  const get = (runId: string): RunReply => replies.get(runId) ?? { runId, text: null, itemId: null, at: null, streaming: false, error: null, failedSteps: 0 };
  for (const item of items) {
    if (item.runId === null) continue;
    if (isFailedStep(item)) replies.set(item.runId, { ...get(item.runId), failedSteps: get(item.runId).failedSteps + 1 });
    if (item.kind === "assistant" && item.text.trim() !== "") {
      replies.set(item.runId, { ...get(item.runId), text: item.text, itemId: item.id, at: item.completedAt ?? item.updatedAt ?? item.startedAt, streaming: item.streaming });
    } else if (item.kind === "error" && item.status === "failed") {
      replies.set(item.runId, { ...get(item.runId), error: { message: item.message, failureClass: item.failureClass, resetAt: item.resetAt } });
    }
  }
  return replies;
}

export interface RoutineRunOutcome extends RunOutcome {
  readonly routineId: string;
  readonly runId: string;
  /** When the run was asked for (its routine fired), else when it started. */
  readonly at: string | null;
  readonly completedAt: string | null;
  /** Later fires of the routine waiting behind it (T3 queues a scheduled prompt behind active work). */
  readonly queuedRuns: number;
  /** "Declined while you were away: run `rm -rf build` (command)": its cards the launcher declined (away.ts), else null. */
  readonly declinedAway: string | null;
  /**
   * What the routine's unfinished run (this one, else a fire queued behind other work) waits on:
   * "you" (a card in the chat, its own or the one ahead of it: qa-fresh Q-04, a template Bot's
   * opening questions held every routine), "work" (queued behind a reply still working), null while
   * it works, or when nothing of it is left to run.
   */
  readonly waitsOn: "you" | "work" | null;
}

/** A queued run hasn't started: it waits for the thread. */
const QUEUED = new Set(["queued", "preparing"]);
const WORKING = new Set(["starting", "running", "waiting"]);

export interface RoutineWorkingRun {
  readonly runId: string;
  readonly status: string;
  /** When its work started (a steer keeps the first attempt's start), for "working since". */
  readonly startedAt: string | null;
}

/**
 * Each routine's run that is actually working (started, not yet settled), by routine id: the
 * oldest one, never a later fire queued behind it. Overdue measures from here, so a routine whose
 * run outlasts its interval is late even though T3 keeps queueing fresh fires (R3-014).
 */
export function routineWorkingRuns(chat: Pick<ThreadChatView, "runs" | "items"> | null): ReadonlyMap<string, RoutineWorkingRun> {
  const result = new Map<string, RoutineWorkingRun>();
  if (chat === null) return result;
  for (const run of chat.runs.toSorted((a, b) => a.ordinal - b.ordinal)) {
    if (!WORKING.has(run.status)) continue;
    const routineId = routineOfRun(chat, run.id);
    if (routineId === null || result.has(routineId)) continue;
    result.set(routineId, { runId: run.id, status: run.status, startedAt: run.workStartedAt ?? run.startedAt ?? run.requestedAt });
  }
  return result;
}

/** One run's outcome in the window. */
export function outcomeOfRun(run: Pick<ThreadChatView["runs"][number], "status">, reply: RunReply | undefined, options: { readonly routine: boolean }): RunOutcome {
  return runOutcome({ status: run.status, finalReply: reply?.text ?? null, replyAt: reply?.at ?? null, error: reply?.error ?? null, failedSteps: reply?.failedSteps ?? 0, routine: options.routine });
}

/**
 * The latest run of each routine in the window, with its outcome, by routine id. A fire still
 * queued behind the routine's own working run is not "the" run: the row names the one working
 * (and counts the queued ones), so "Working on its run from 10:17 PM", not the queued 10:32 one.
 */
export function routineRunOutcomes(chat: (Pick<ThreadChatView, "runs" | "items"> & { readonly requests?: ThreadChatView["requests"]; readonly pending?: ThreadChatView["pending"] }) | null): ReadonlyMap<string, RoutineRunOutcome> {
  const result = new Map<string, RoutineRunOutcome>();
  if (chat === null) return result;
  const replies = runReplies(chat.items);
  // Cards the owner can still answer, by the run that asked.
  const asking = new Set([...(chat.pending?.approvals ?? []), ...(chat.pending?.questions ?? [])].filter((request) => request.live && request.runId !== null).map((request) => request.runId));
  const waitsOn = (run: ThreadChatView["runs"][number], queuedBehind: number): RoutineRunOutcome["waitsOn"] => {
    if (asking.has(run.id) || run.status === "waiting") return "you";
    // Working: it goes on by itself. Ended with fires queued behind other work: those wait.
    if (WORKING.has(run.status) || (!QUEUED.has(run.status) && queuedBehind === 0)) return null;
    return asking.size > 0 ? "you" : "work";
  };
  const latest = new Map<string, ThreadChatView["runs"][number]>();
  const queued = new Map<string, number>();
  for (const run of chat.runs) {
    const routineId = routineOfRun(chat, run.id);
    if (routineId === null) continue;
    if (QUEUED.has(run.status)) queued.set(routineId, (queued.get(routineId) ?? 0) + 1);
    const previous = latest.get(routineId);
    // A queued fire never displaces a run that has started.
    const better = previous === undefined || (QUEUED.has(previous.status) ? !QUEUED.has(run.status) || run.ordinal > previous.ordinal : !QUEUED.has(run.status) && run.ordinal > previous.ordinal);
    if (better) latest.set(routineId, run);
  }
  for (const [routineId, run] of latest) {
    const queuedRuns = QUEUED.has(run.status) ? (queued.get(routineId) ?? 1) - 1 : (queued.get(routineId) ?? 0);
    result.set(routineId, {
      ...outcomeOfRun(run, replies.get(run.id), { routine: true }),
      routineId,
      runId: run.id,
      at: WORKING.has(run.status) ? (run.workStartedAt ?? run.startedAt ?? run.requestedAt) : (run.requestedAt ?? run.startedAt),
      completedAt: run.completedAt,
      queuedRuns,
      declinedAway: awayDeclinedLine(awayDeclines(chat, run.id)),
      waitsOn: waitsOn(run, queuedRuns),
    });
  }
  return result;
}

/** Newest first by when they fired (for digests). */
export const byRecency = (a: { readonly at: string | null }, b: { readonly at: string | null }): number => (epochOf(b.at) ?? 0) - (epochOf(a.at) ?? 0);
