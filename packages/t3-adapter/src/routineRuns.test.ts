import { describe, expect, it } from "vite-plus/test";

import { toRoutineRuns } from "./routineRuns.ts";
import { firedAtOfMessageId, scheduledTaskIdOfMessageId, scheduledTriggerOfMessageId } from "./scheduledRuns.ts";

describe("scheduled-task message ids", () => {
  it("name the routine, what fired it and when (ScheduledTaskService.runTask's fireKey)", () => {
    const scheduled = "scheduled-task-message:task-1:1760432400000:scheduled";
    expect(scheduledTaskIdOfMessageId(scheduled)).toBe("task-1");
    expect(scheduledTriggerOfMessageId(scheduled)).toBe("scheduled");
    expect(firedAtOfMessageId(scheduled)).toBe(1760432400000);
    expect(scheduledTriggerOfMessageId("scheduled-task-message:7c1e:1760432400000:manual")).toBe("manual");
    expect(scheduledTriggerOfMessageId("scheduled-task-message:task-2:webhook:delivery-9")).toBe("webhook");
    expect(firedAtOfMessageId("scheduled-task-message:task-2:webhook:delivery-9")).toBeNull();
    // T3's real ids: task and delivery ids carry colons (`scheduled-task:<uuid>`, `delivery:<uuid>`, `delivery:relay:<id>`).
    const real = "scheduled-task-message:scheduled-task:b3b467ab-d7c0-4adb-872d-1105fa35d96b:webhook:delivery:0e9a1c2d-0000-4000-8000-000000000001";
    expect(scheduledTaskIdOfMessageId(real)).toBe("scheduled-task:b3b467ab-d7c0-4adb-872d-1105fa35d96b");
    expect(scheduledTriggerOfMessageId(real)).toBe("webhook");
    expect(firedAtOfMessageId(real)).toBeNull();
    expect(scheduledTriggerOfMessageId("scheduled-task-message:scheduled-task:a1:webhook:delivery:relay:1760432400000:x")).toBe("webhook");
    expect(scheduledTaskIdOfMessageId("scheduled-task-message:scheduled-task:a1:1760432400000:scheduled")).toBe("scheduled-task:a1");
    expect(scheduledTriggerOfMessageId("scheduled-task-message:task-3:1760432400000:retry")).toBeNull();
    expect(scheduledTriggerOfMessageId("m1")).toBeNull();
    expect(firedAtOfMessageId(null)).toBeNull();
  });
});

describe("routine runs from a projection", () => {
  it("keep the window's routine runs with their trigger, fire time and turn tokens", () => {
    const runs = toRoutineRuns({
      runs: [
        { id: "r1", status: "completed", userMessageId: "m1", requestedAt: "2026-10-14T07:30:00.000Z" },
        { id: "r2", status: "completed", userMessageId: "scheduled-task-message:task-9:1760427000000:scheduled", requestedAt: "2026-10-14T07:30:02.000Z" },
        { id: "r3", status: "running", userMessageId: "scheduled-task-message:task-9:1760428800000:manual", requestedAt: "2026-10-14T08:00:01.000Z" },
        { id: "r4", status: "completed", userMessageId: "m4", requestedAt: "2026-10-14T09:00:00.000Z" },
      ],
      attempts: [
        { id: "a2", runId: "r2" },
        { id: "a3", runId: "r3" },
      ],
      messages: [{ id: "m4", scheduledTaskId: "task-hook" }],
      providerTurns: [
        { id: "pt2", runAttemptId: "a2", turnTokenUsage: { usageScope: "main_agent", usageStatus: "complete", inputTokens: 300, cachedInputTokens: 100, outputTokens: 20, hasSubagents: false } },
        { id: "pt3", runAttemptId: "a3" },
      ],
    } as never);
    expect(runs).toEqual([
      {
        runId: "r2",
        routineId: "task-9",
        trigger: "scheduled",
        firedAt: "2025-10-14T07:30:00.000Z",
        status: "completed",
        settled: true,
        turns: [{ tokens: { uncachedInput: 200, cachedInput: 100, cacheCreation: 0, output: 20, reasoning: 0 } }],
      },
      { runId: "r3", routineId: "task-9", trigger: "manual", firedAt: "2025-10-14T08:00:00.000Z", status: "running", settled: false, turns: [{ tokens: null }] },
      // A message T3 tagged without the id form: the run is the routine's, its trigger unknown.
      { runId: "r4", routineId: "task-hook", trigger: "unknown", firedAt: "2026-10-14T09:00:00.000Z", status: "completed", settled: true, turns: [] },
    ]);
  });
});
