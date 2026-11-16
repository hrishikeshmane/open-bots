import type { ChatItem, ThreadSummary } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { helperDockNote, helperInDock } from "./dock.ts";
import { botHelpers, HELPER_STATE_WORDS, helperLive, helperRows, helpersChip, type HelperRow } from "./helperRows.ts";

const subagent = (childThreadId: string | null, status: string, more: { readonly title?: string | null; readonly prompt?: string; readonly runId?: string } = {}) =>
  ({ kind: "subagent", id: `i-${childThreadId}-${status}`, status, childThreadId, title: more.title ?? null, prompt: more.prompt ?? "Look into it", progress: null, result: null, runId: more.runId ?? "run-1" }) as unknown as ChatItem;
const noRows = () => null;

describe("a chat's helpers", () => {
  it("lists each delegate_task child once, named by its title or its task's first line, never a provider's own subagent", () => {
    const items = [
      subagent("t-a", "running", { title: "Compare venues" }),
      subagent(null, "running"),
      { kind: "assistant", id: "m", status: "completed" } as unknown as ChatItem,
      subagent("t-b", "running", { prompt: "Find three caterers near Lisbon\nWith prices" }),
      subagent("t-a", "completed", { title: "Compare venues" }),
    ];
    expect(helperRows(items, noRows)).toEqual([
      { threadId: "t-a", name: "Compare venues", state: "done", runId: "run-1" },
      { threadId: "t-b", name: "Find three caterers near Lisbon", state: "working", runId: "run-1" },
    ]);
  });

  it("says what each one is doing in a word, and which can still be stopped", () => {
    const states = ["pending", "running", "waiting", "completed", "failed", "cancelled", "interrupted", "idle"].map((status) => helperRows([subagent("t", status)], noRows)[0]!.state);
    expect(states.map((state) => HELPER_STATE_WORDS[state])).toEqual(["Working", "Working", "Needs you", "Done", "Failed", "Stopped", "Stopped", "Stopped"]);
    expect(states.map(helperLive)).toEqual([true, true, true, false, false, false, false, false]);
  });

  it("needs you once its own chat has a request open, even before the parent's item says so", () => {
    const asking = (threadId: string) => (threadId === "t-a" ? { pendingRuntimeRequest: { id: "r1", kind: "approval" } } : { pendingRuntimeRequest: null });
    const rows = helperRows([subagent("t-a", "running"), subagent("t-b", "running"), subagent("t-c", "completed")], asking);
    expect(rows.map((row) => row.state)).toEqual(["needs-you", "working", "done"]);
  });
});

describe("the helper chip", () => {
  const row = (state: HelperRow["state"], runId = "run-2"): HelperRow => ({ threadId: `t-${state}`, name: state, state, runId });

  it("says what needs you first, then what works, then the latest run's helpers at rest", () => {
    expect(helpersChip([row("needs-you"), row("working"), row("working")], "run-2")).toBe("1 helper needs you");
    expect(helpersChip([row("needs-you"), row("needs-you")], "run-2")).toBe("2 helpers need you");
    expect(helpersChip([row("working"), row("done"), row("working")], "run-2")).toBe("2 helpers working");
    expect(helpersChip([row("working")], "run-2")).toBe("1 helper working");
    expect(helpersChip([row("done"), row("failed")], "run-2")).toBe("2 helpers");
  });

  it("is gone once a later run started and nothing of an earlier one still works", () => {
    expect(helpersChip([row("done", "run-1"), row("stopped", "run-1")], "run-2")).toBeNull();
    expect(helpersChip([], "run-2")).toBeNull();
    expect(helpersChip([row("done")], null)).toBeNull();
  });
});

describe("helpers' cards in the parent's dock", () => {
  const helper = (threadId: string, state: HelperRow["state"]): HelperRow => ({ threadId, name: `Helper ${threadId}`, state, runId: "run-1" });

  it("shows the first helper waiting on you, and none while the chat's own cards wait", () => {
    const helpers = [helper("a", "working"), helper("b", "needs-you"), helper("c", "needs-you")];
    expect(helperInDock(0, helpers)?.threadId).toBe("b");
    expect(helperInDock(1, helpers)).toBeNull();
    expect(helperInDock(0, [helper("a", "working"), helper("d", "done")])).toBeNull();
  });

  it("labels the card with the helper's name", () => {
    expect(helperDockNote({ name: "Compare venues" })).toBe("Helper: Compare venues");
  });
});

describe("a Bot's helpers across its chats (Bot settings › Helpers)", () => {
  const shell = (id: string, more: Partial<Record<keyof ThreadSummary, unknown>> = {}) =>
    ({ id, projectId: "p-ana", helperOf: "t-home", title: `Helper ${id}`, status: "idle", activityRunStatus: "completed", pendingRuntimeRequest: null, createdAt: "2026-11-14T09:00:00.000Z", ...more }) as unknown as ThreadSummary;

  it("lists only this Bot's helper chats, newest first, with the chat each was started from", () => {
    const rows = botHelpers(
      [
        shell("h-old", { createdAt: "2026-11-13T09:00:00.000Z" }),
        shell("t-home", { helperOf: null, title: "Ana" }),
        shell("h-other", { projectId: "p-ben" }),
        shell("h-new", { helperOf: "t-side", createdAt: "2026-11-14T10:00:00.000Z", title: "  " }),
      ],
      "p-ana",
    );
    expect(rows).toEqual([
      { threadId: "h-new", name: "A helper", state: "done", parentThreadId: "t-side", startedAt: "2026-11-14T10:00:00.000Z" },
      { threadId: "h-old", name: "Helper h-old", state: "done", parentThreadId: "t-home", startedAt: "2026-11-13T09:00:00.000Z" },
    ]);
  });

  it("says what each is doing from its own chat's run, and needs you while a request is open", () => {
    const state = (more: Partial<Record<keyof ThreadSummary, unknown>>) => botHelpers([shell("h", more)], "p-ana")[0]!.state;
    expect(state({ status: "running" })).toBe("working");
    expect(state({ status: "waiting" })).toBe("working");
    expect(state({ status: "idle", activityRunStatus: "running" })).toBe("working");
    expect(state({ status: "running", pendingRuntimeRequest: { id: "r", kind: "approval" } })).toBe("needs-you");
    expect(state({ status: "failed" })).toBe("failed");
    expect(state({ status: "idle", activityRunStatus: "interrupted" })).toBe("stopped");
    expect(state({ status: "cancelled" })).toBe("stopped");
    expect(state({ status: "idle", activityRunStatus: null })).toBe("done");
  });
});
