/**
 * A chat's helpers (design B2 "Helper UI"): the `delegate_task` children its Bot started, one row
 * each, from the parent chat's subagent items. A provider's own subagent has no chat of its own
 * (`childThreadId` null): nothing to stop or answer there, so it is no helper.
 */
import type { ChatItem, ThreadSummary } from "@open-bots/t3-adapter/types";

import { firstLine } from "./format.ts";

export type HelperState = "working" | "needs-you" | "done" | "stopped" | "failed";

export const HELPER_STATE_WORDS: Readonly<Record<HelperState, string>> = { working: "Working", "needs-you": "Needs you", done: "Done", stopped: "Stopped", failed: "Failed" };

export interface HelperRow {
  /** The helper's own chat: its Stop and its cards' answers go there. */
  readonly threadId: string;
  /** The task's title, else its first line (as T3 names a helper in its own reports). */
  readonly name: string;
  readonly state: HelperState;
  /** The parent's run that started it. */
  readonly runId: string | null;
}

/** Working or waiting on you: Stop applies (the adapter's `hasLiveHelpers` reads the same). */
export const helperLive = (state: HelperState): boolean => state === "working" || state === "needs-you";

/** T3's subagent status: `waiting` is the child's run waiting on a request; `idle` its queue held after a Stop. */
function stateOf(status: string): HelperState {
  switch (status) {
    case "waiting":
      return "needs-you";
    case "completed":
      return "done";
    case "failed":
      return "failed";
    case "cancelled":
    case "interrupted":
    case "idle":
      return "stopped";
    default:
      return "working";
  }
}

/**
 * One row per helper, in the order they started. A live helper whose own chat has a request open
 * (its shell row's `pendingRuntimeRequest`) needs you even before the parent's item says so.
 */
export function helperRows(items: ReadonlyArray<ChatItem>, childRow: (threadId: string) => Pick<ThreadSummary, "pendingRuntimeRequest"> | null | undefined): ReadonlyArray<HelperRow> {
  const byChild = new Map<string, HelperRow>();
  for (const item of items) {
    if (item.kind !== "subagent" || item.childThreadId === null) continue;
    const state = stateOf(item.status);
    const asks = state === "working" && (childRow(item.childThreadId)?.pendingRuntimeRequest ?? null) !== null;
    const name = item.title?.trim() || firstLine(item.prompt, 60) || "A helper";
    byChild.set(item.childThreadId, { threadId: item.childThreadId, name, state: asks ? "needs-you" : state, runId: item.runId });
  }
  return [...byChild.values()];
}

const helpers = (count: number) => (count === 1 ? "1 helper" : `${count} helpers`);

/**
 * The chat's helper chip: what needs you first, then what works, then the latest run's helpers at
 * rest ("2 helpers"); null when none of those, so an old run's helpers don't stay on screen.
 */
export function helpersChip(rows: ReadonlyArray<HelperRow>, latestRunId: string | null): string | null {
  const needs = rows.filter((row) => row.state === "needs-you").length;
  if (needs > 0) return `${helpers(needs)} ${needs === 1 ? "needs" : "need"} you`;
  const working = rows.filter((row) => row.state === "working").length;
  if (working > 0) return `${helpers(working)} working`;
  const latest = latestRunId === null ? 0 : rows.filter((row) => row.runId === latestRunId).length;
  return latest === 0 ? null : helpers(latest);
}

/** One helper a Bot started, from its helper chat's shell row (Bot settings › Helpers). */
export interface BotHelperRow {
  readonly threadId: string;
  readonly name: string;
  readonly state: HelperState;
  /** The chat it was started from: its cards dock there. */
  readonly parentThreadId: string;
  /** When it started (ISO), "" when the server didn't say. */
  readonly startedAt: string;
}

/** A shell row's run status as a helper's state; an idle chat reads its latest run's (`activityRunStatus`). */
const SHELL_STATE: Readonly<Record<string, HelperState>> = {
  preparing: "working",
  queued: "working",
  starting: "working",
  running: "working",
  waiting: "working",
  completed: "done",
  failed: "failed",
  interrupted: "stopped",
  cancelled: "stopped",
  rolled_back: "stopped",
};

/**
 * Every helper a Bot started, across its chats: its project's helper chats (`helperOf`, T3's own
 * lineage), newest first. A helper with a request open needs you whatever its run says.
 */
export function botHelpers(threads: ReadonlyArray<ThreadSummary>, projectId: string): ReadonlyArray<BotHelperRow> {
  return threads
    .filter((thread) => thread.projectId === projectId && typeof thread.helperOf === "string" && thread.helperOf !== "")
    .map((thread): BotHelperRow => {
      const status = thread.status === "idle" ? (thread.activityRunStatus ?? "completed") : thread.status;
      const state = thread.pendingRuntimeRequest !== null ? "needs-you" : (SHELL_STATE[status] ?? "done");
      return { threadId: thread.id, name: thread.title.trim() || "A helper", state, parentThreadId: thread.helperOf!, startedAt: thread.createdAt };
    })
    .toSorted((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0));
}
