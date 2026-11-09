import { describe, expect, it } from "vite-plus/test";

import { deliveryReadiness, runOfMessage } from "./delivery.ts";

const run = (ordinal: number, status: string, userMessageId: string, queueHeld = false) => ({ id: `run-${ordinal}`, ordinal, status, userMessageId, queueHeld });
const projection = (runs: ReadonlyArray<ReturnType<typeof run>>, background: ReadonlyArray<string> = []) =>
  ({
    runs,
    providerSessions: [{ id: "s-1", status: "ready" }],
    providerThreads: [{ id: "pt-1", providerSessionId: "s-1", pendingBackgroundTasks: background }],
  }) as never;

describe("deliveryReadiness: a fresh delivery goes only into a quiet chat", () => {
  it("is ready after finished runs, with the highest ordinal as the baseline", () => {
    expect(deliveryReadiness(projection([run(1, "completed", "m1"), run(2, "interrupted", "m2")]))).toEqual({ kind: "ready", baseline: 2 });
    expect(deliveryReadiness(projection([]))).toEqual({ kind: "ready", baseline: 0 });
  });
  it("waits for a run, a queued run that will start, and background work a fresh session would end", () => {
    expect(deliveryReadiness(projection([run(1, "running", "m1")]))).toEqual({ kind: "busy", reason: "run" });
    expect(deliveryReadiness(projection([run(1, "completed", "m1"), run(2, "queued", "m2")]))).toEqual({ kind: "busy", reason: "queued" });
    // A held queue (after Stop) doesn't start by itself.
    expect(deliveryReadiness(projection([run(1, "completed", "m1"), run(2, "queued", "m2", true)]))).toMatchObject({ kind: "ready" });
    expect(deliveryReadiness(projection([run(1, "completed", "m1")], ["task-1"]))).toEqual({ kind: "busy", reason: "background" });
  });
});

describe("runOfMessage", () => {
  it("finds the run T3 made for a delivered message", () => {
    const p = projection([run(1, "completed", "m1"), run(2, "running", "m-handoff")]);
    expect(runOfMessage(p, "m-handoff")).toEqual({ id: "run-2", status: "running", ordinal: 2 });
    expect(runOfMessage(p, "m-missing")).toBeNull();
  });
});
