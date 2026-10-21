import { describe, expect, it } from "vite-plus/test";

import { withThread } from "./routineMapping.ts";

describe("withThread (Start fresh moves a routine)", () => {
  const task = {
    id: "task-a",
    title: "Morning brief",
    prompt: "Brief me.",
    enabled: false,
    schedule: { type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
    projectId: "p1",
    threadId: "t1",
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: "claude-bots", model: "haiku" },
    runtimeMode: "full-access",
    interactionMode: "default",
  } as never;

  it("keeps every other field, a pause included, and stays Supervised", () => {
    expect(withThread(task, "t2")).toEqual({
      id: "task-a",
      requireExisting: true,
      title: "Morning brief",
      prompt: "Brief me.",
      enabled: false,
      schedule: { type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
      projectId: "p1",
      threadId: "t2",
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: "claude-bots", model: "haiku" },
      runtimeMode: "approval-required",
      interactionMode: "default",
    });
  });
});
