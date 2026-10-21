import { describe, expect, it } from "vite-plus/test";

import { toRoutineWebhook, toWebhookUpsertInput, withThread } from "./routineMapping.ts";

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

describe("webhook routines (the launcher's event triggers)", () => {
  it("is Supervised and signed: HMAC-SHA256, hex, sha256= in the launcher's header", () => {
    const input = toWebhookUpsertInput({ title: "Triage", prompt: "Look.", enabled: true, projectId: "p1" as never, threadId: null, model: { instanceId: "claude-bots", model: "haiku" }, signature: { header: "x-openbots-signature", secret: "s".repeat(64) } });
    expect(input).toMatchObject({
      schedule: { type: "webhook", signature: { header: "x-openbots-signature", encoding: "hex", prefix: "sha256=", secret: "s".repeat(64) }, maxDeliveryAgeMinutes: null },
      runtimeMode: "approval-required",
      threadId: null,
    });
    expect(input).not.toHaveProperty("id");
    // An update without a secret keeps the stored one (T3 keeps it when `secret` is absent).
    const update = toWebhookUpsertInput({ id: "task-a", title: "Triage", prompt: "Look.", enabled: false, projectId: "p1" as never, threadId: "t1" as never, model: { instanceId: "fake", model: "default" }, signature: { header: "x-openbots-signature" } });
    expect(update).toMatchObject({ id: "task-a", requireExisting: true });
    expect((update.schedule as { signature: object }).signature).not.toHaveProperty("secret");
  });

  it("reads a task's endpoint", () => {
    expect(toRoutineWebhook({ id: "task-a", projectId: "p1", enabled: true, webhook: { path: "/api/hooks/task-a/tok", url: null, hasSecret: true } } as never)).toEqual({ id: "task-a", projectId: "p1", enabled: true, path: "/api/hooks/task-a/tok", hasSecret: true });
    expect(toRoutineWebhook({ id: "task-b", projectId: "p1", enabled: true } as never).path).toBeNull();
  });
});
