import { describe, expect, it } from "vite-plus/test";

import { isoAt } from "../chat/format.ts";
import { botsWaitingOnOwner } from "../handoffs/roster.ts";
import type { HandoffRecord, HandoffState } from "../handoffs/record.ts";
import { buildTasks, type TaskBot, type TaskChat, type TaskPreview, type TaskRoutine } from "./tasks.ts";

// 2026-12-12 15:30 UTC: 10:30 on the 12th in New York, 00:30 on the 13th in Tokyo.
const NOW = Date.parse("2026-12-12T15:30:00.000Z");
const iso = (minutesAgo: number) => isoAt(NOW - minutesAgo * 60_000);

const bots: Array<TaskBot> = [
  { slug: "ana", name: "Ana", projectId: "p-ana", homeThreadId: "home-ana" },
  { slug: "ben", name: "Ben", projectId: "p-ben", homeThreadId: "home-ben" },
  { slug: "cy", name: "Cy", projectId: "p-cy", homeThreadId: "home-cy" },
];

function chat(id: string, projectId: string, patch: Partial<TaskChat> = {}): TaskChat {
  return {
    id,
    projectId,
    status: "idle",
    pendingRuntimeRequest: null,
    lastError: null,
    latestRunCompletedAt: null,
    lastVisitedAt: null,
    activityRunStatus: null,
    activeRunId: null,
    latestRunStartedAt: null,
    ...patch,
  };
}

let serial = 0;
function handoff(state: HandoffState, from: string, to: string, minutesAgo = 5): HandoffRecord {
  serial += 1;
  return {
    id: `ho_${serial}`,
    key: `handoff:item-${serial}:0`,
    source: { botId: from, identity: "a", threadId: `home-${from}`, itemId: `item-${serial}`, index: 0, runId: null },
    target: { botId: to, identity: "b", threadId: `home-${to}` },
    chain: { rootKind: "owner", hop: 1 },
    task: "Draft it.",
    context: "",
    files: [],
    reply: true,
    removed: 0,
    state,
    reason: null,
    consent: null,
    delivery: null,
    answer: null,
    createdAt: iso(minutesAgo),
    updatedAt: iso(minutesAgo),
  };
}

const routine = (patch: Partial<TaskRoutine>): TaskRoutine => ({ id: "r1", title: "Morning brief", projectId: "p-ana", threadId: null, enabled: true, nextRunAt: null, lastRunAt: null, lastRunStatus: "never", ...patch });

describe("buildTasks: grouping", () => {
  it("puts a question in Waiting, a routine running in Working, an unseen failure in Waiting", () => {
    const tasks = buildTasks({
      now: NOW,
      bots,
      chats: [
        chat("home-ana", "p-ana", { status: "running", activeRunId: "run-a", pendingRuntimeRequest: { id: "req-1", kind: "user_input", createdAt: iso(10) } }),
        chat("home-ben", "p-ben", { status: "running", activeRunId: "run-b", latestRunStartedAt: iso(2) }),
        chat("home-cy", "p-cy", { status: "failed", lastError: "boom", latestRunCompletedAt: iso(1) }),
      ],
      routines: [routine({ id: "r-ben", title: "Market scan", projectId: "p-ben", lastRunStatus: "running", lastRunAt: iso(2) })],
    });
    expect(tasks.waiting.map((task) => [task.kind, task.slug])).toEqual([
      ["question", "ana"],
      ["failed", "cy"],
    ]);
    expect(tasks.working.map((task) => [task.slug, task.line, task.routineId])).toEqual([["ben", "Market scan", "r-ben"]]);
    expect(tasks.waitingCount).toBe(2);
  });

  it("says a question in its own words once its detail is read, and keeps its options", () => {
    const detail = { requestId: "req-1", requestKind: "user_input", appName: null, tool: null, questions: [{ id: "q", header: "Venue", question: "Which venue should I book?", options: [{ label: "Kyoto", description: "", value: "Kyoto" }], multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null }] };
    const tasks = buildTasks({
      now: NOW,
      bots,
      chats: [chat("home-ana", "p-ana", { status: "running", activeRunId: "r", pendingRuntimeRequest: { id: "req-1", kind: "user_input", createdAt: iso(3) } })],
      preview: (id) => (id === "home-ana" ? { role: "assistant", text: "Let me check.", at: iso(3), fromUser: false, streaming: false, pending: detail } : undefined),
    });
    expect(tasks.waiting[0]?.line).toBe("Which venue should I book?");
    expect(tasks.waiting[0]?.detail?.questions?.[0]?.options[0]?.label).toBe("Kyoto");
    // A detail about another request is never used.
    const stale = buildTasks({
      now: NOW,
      bots,
      chats: [chat("home-ana", "p-ana", { status: "running", activeRunId: "r", pendingRuntimeRequest: { id: "req-2", kind: "user_input", createdAt: iso(3) } })],
      preview: () => ({ role: "assistant", text: "", at: null, fromUser: false, streaming: false, pending: detail }),
    });
    expect(stale.waiting[0]?.line).toBe("Has a question");
    expect(stale.waiting[0]?.detail).toBeNull();
  });

  it("moves a failure out of Waiting once its chat was seen, into Done today as failed", () => {
    const seen = buildTasks({ now: NOW, bots, chats: [chat("home-cy", "p-cy", { status: "failed", lastError: "boom", latestRunCompletedAt: iso(5), lastVisitedAt: iso(1) })] });
    expect(seen.waiting).toEqual([]);
    expect(seen.done.map((task) => [task.slug, task.outcome])).toEqual([["cy", "failed"]]);
  });

  it("lists a reply that hands back, held channel messages, and side chats as their own chat", () => {
    const tasks = buildTasks({
      now: NOW,
      bots,
      chats: [chat("home-ana", "p-ana", { latestRunCompletedAt: iso(30) }), chat("side-ben", "p-ben", { status: "running", activeRunId: "r", pendingRuntimeRequest: { id: "req-9", kind: "command", createdAt: iso(1) } })],
      preview: (id) => (id === "home-ana" ? { role: "assistant", text: "Draft is ready. Shall I send it?", at: iso(30), fromUser: false, streaming: false } : undefined),
      held: new Map([["cy", 2]]),
    });
    expect(tasks.waiting.map((task) => [task.kind, task.slug, task.threadId, task.line])).toEqual([
      ["hand-back", "ana", null, "Draft is ready. Shall I send it?"],
      ["approval", "ben", "side-ben", "Needs your approval"],
      ["held", "cy", null, "2 messages held for you"],
    ]);
  });

  it("leaves out helper chats and chats of no known Bot", () => {
    const tasks = buildTasks({
      now: NOW,
      bots,
      chats: [chat("helper", "p-ana", { helperOf: "home-ana", status: "running", activeRunId: "r" }), chat("stray", "p-gone", { status: "running", activeRunId: "r" })],
    });
    expect(tasks.working).toEqual([]);
  });
});

describe("buildTasks: order", () => {
  it("waits oldest first, works oldest first, and shows today newest first", () => {
    const tasks = buildTasks({
      now: NOW,
      bots,
      chats: [
        chat("home-ana", "p-ana", { status: "running", activeRunId: "a", pendingRuntimeRequest: { id: "new", kind: "command", createdAt: iso(1) } }),
        chat("home-ben", "p-ben", { status: "running", activeRunId: "b", pendingRuntimeRequest: { id: "old", kind: "command", createdAt: iso(50) } }),
        chat("side-ana", "p-ana", { status: "running", activeRunId: "c", latestRunStartedAt: iso(3) }),
        chat("side-ben", "p-ben", { status: "running", activeRunId: "d", latestRunStartedAt: iso(9) }),
        chat("home-cy", "p-cy", { latestRunCompletedAt: iso(40), lastVisitedAt: iso(39) }),
        chat("side-cy", "p-cy", { latestRunCompletedAt: iso(4) }),
      ],
    });
    expect(tasks.waiting.map((task) => task.requestId)).toEqual(["old", "new"]);
    expect(tasks.working.map((task) => task.threadId)).toEqual(["side-ben", "side-ana"]);
    expect(tasks.done.map((task) => [task.threadId, task.unread])).toEqual([
      ["side-cy", true],
      [null, false],
    ]);
  });

  it("keeps an unknown time last, so an arrival never lands above older rows", () => {
    const tasks = buildTasks({ now: NOW, bots, chats: [chat("home-ana", "p-ana", { status: "running", activeRunId: "a", pendingRuntimeRequest: { id: "x", kind: "command", createdAt: iso(90) } })], held: new Map([["ben", 1]]) });
    expect(tasks.waiting.map((task) => task.kind)).toEqual(["approval", "held"]);
  });
});

describe("buildTasks: the day boundary in the person's zone", () => {
  const at = (hoursAgo: number) => isoAt(NOW - hoursAgo * 3_600_000);
  const input = (timeZone: string) => ({
    now: NOW,
    timeZone,
    bots,
    chats: [
      // 06:30 UTC: 01:30 today in New York, 15:30 yesterday in Tokyo.
      chat("home-ana", "p-ana", { latestRunCompletedAt: at(9), lastVisitedAt: at(1) }),
      // 15:15 UTC: 10:15 today in New York, 00:15 today in Tokyo.
      chat("home-ben", "p-ben", { latestRunCompletedAt: at(0.25), lastVisitedAt: at(0.1) }),
    ],
    routines: [
      // Ran 07:30 UTC (New York's today, Tokyo's yesterday); next 11:30 UTC on the 13th (New York's tomorrow, Tokyo's today).
      routine({ id: "brief", projectId: "p-cy", lastRunAt: at(8), lastRunStatus: "succeeded", nextRunAt: at(-20) }),
    ],
  });

  it("in New York: both runs and the brief count today, and nothing more is due today", () => {
    const tasks = buildTasks(input("America/New_York"));
    expect(tasks.done.map((task) => task.key)).toEqual(["done:home-ben", "routine:brief", "done:home-ana"]);
    expect(tasks.next).toBeNull();
  });

  it("in Tokyo, whose day began 30 minutes ago: only the last run, and the brief is next", () => {
    const tasks = buildTasks(input("Asia/Tokyo"));
    expect(tasks.done.map((task) => task.key)).toEqual(["done:home-ben"]);
    expect(tasks.next?.routineId).toBe("brief");
  });

  it("names a routine's run once: its chat's latest run is the routine's", () => {
    const tasks = buildTasks({
      now: NOW,
      timeZone: "UTC",
      bots,
      chats: [chat("home-ana", "p-ana", { latestRunStartedAt: iso(20), latestRunCompletedAt: iso(18) })],
      routines: [routine({ id: "brief", lastRunAt: iso(20), lastRunStatus: "succeeded" })],
      preview: () => ({ role: "assistant", text: "NO_REPLY", at: iso(18), fromUser: false, streaming: false }),
    });
    expect(tasks.done.map((task) => [task.key, task.outcome, task.line])).toEqual([["routine:brief", "quiet", "Morning brief"]]);
  });
});

describe("buildTasks: a handoff answer is one thing", () => {
  it("counts an answer waiting for your Send once, on the Bot that wrote it, as the badge does", () => {
    const records = [handoff("answer-awaiting-owner", "ana", "ben"), handoff("awaiting-owner", "cy", "ana", 9), handoff("working", "ben", "cy")];
    const tasks = buildTasks({ now: NOW, bots, chats: [], handoffs: records, nameOf: (slug) => slug.toUpperCase() });
    expect(tasks.waiting.map((task) => [task.kind, task.slug, task.other, task.line])).toEqual([
      ["handoff", "cy", "ana", "Wants to hand off to ANA"],
      ["answer", "ben", "ana", "Wrote an answer for ANA. Send it back?"],
    ]);
    expect(tasks.waitingCount).toBe(2);
    // The launcher's and the app's "Bots that need you" agree: one Bot per decision.
    expect([...botsWaitingOnOwner(records)].sort()).toEqual(["ben", "cy"]);
  });

  it("drops a record of a Bot it doesn't know", () => {
    expect(buildTasks({ now: NOW, bots, chats: [], handoffs: [handoff("answer-awaiting-owner", "ana", "gone")] }).waiting).toEqual([]);
  });
});

describe("buildTasks: a new card the sidebar still holds", () => {
  it("is neither listed nor counted, nor called working", () => {
    const tasks = buildTasks({ now: NOW, bots, chats: [chat("home-ana", "p-ana", { status: "running", activeRunId: "a", pendingRuntimeRequest: { id: "new", kind: "command", createdAt: iso(0) } })], heldCards: new Set(["new"]) });
    expect(tasks.waitingCount).toBe(0);
    expect(tasks.working).toEqual([]);
  });
});

describe("buildTasks: Working's words", () => {
  it("names the routine that fired when the run began, though T3 hasn't said running yet", () => {
    const tasks = buildTasks({ now: NOW, bots, chats: [chat("home-ben", "p-ben", { status: "running", activeRunId: "b", latestRunStartedAt: iso(1) })], routines: [routine({ id: "scan", title: "Market scan", projectId: "p-ben", lastRunAt: iso(1), lastRunStatus: "succeeded" })] });
    expect(tasks.working.map((task) => [task.line, task.routineId])).toEqual([["Market scan", "scan"]]);
  });

  it("uses the streaming reply's first line, else the roster's label", () => {
    const streaming: TaskPreview = { role: "assistant", text: "## Drafting the weekly update\nmore", at: iso(1), fromUser: false, streaming: true };
    const tasks = buildTasks({
      now: NOW,
      bots,
      chats: [chat("home-ana", "p-ana", { status: "running", activeRunId: "a", latestRunStartedAt: iso(4) }), chat("home-ben", "p-ben", { status: "queued", activeRunId: "b", latestRunStartedAt: iso(1) })],
      preview: (id) => (id === "home-ana" ? streaming : undefined),
    });
    expect(tasks.working.map((task) => task.line)).toEqual(["Drafting the weekly update", "Thinking…"]);
  });

  it("is never a chat that only waits on your answer", () => {
    const tasks = buildTasks({ now: NOW, bots, chats: [chat("home-ana", "p-ana", { status: "running", activeRunId: "a", pendingRuntimeRequest: { id: "q", kind: "user_input" } })] });
    expect(tasks.working).toEqual([]);
    expect(tasks.waiting).toHaveLength(1);
  });
});
