import { describe, expect, it } from "vite-plus/test";

import { deliveryReadiness, nativeThreadIds, startCheck } from "./delivery.ts";

// A handoff's run must start in an agent conversation no earlier run had (docs/hld/handoffs-rooms.md
// "Review round 1": the e2e once saw a delivery run in the owner's session after a detach the
// projection showed done).
const run = (ordinal: number, status: string, userMessageId: string) => ({ id: `run-${ordinal}`, ordinal, status, userMessageId, queueHeld: false });
const projection = (runs: ReadonlyArray<ReturnType<typeof run>>, natives: ReadonlyArray<[runId: string, native: string | null]>) =>
  ({
    runs,
    providerSessions: [],
    providerThreads: [{ id: "pt-1", providerSessionId: "s-1", nativeThreadRef: { nativeId: natives.at(-1)?.[1] ?? null }, pendingBackgroundTasks: [] }],
    attempts: natives.map(([runId, native]) => ({ id: `a-${runId}`, runId, providerThreadId: "pt-1", ...(native === null ? {} : { nativeThreadId: native }) })),
  }) as never;

describe("startCheck: the agent's own conversation", () => {
  it("is fresh only in a conversation none of the earlier runs had", () => {
    const before = projection([run(1, "completed", "m-owner")], [["run-1", "native-a"]]);
    const ready = deliveryReadiness(before);
    expect(ready).toEqual({ kind: "ready", baseline: 1, priorNatives: ["native-a"] });
    const priorNatives = ready.kind === "ready" ? ready.priorNatives : [];
    const fresh = projection([run(1, "completed", "m-owner"), run(2, "running", "m-handoff")], [["run-1", "native-a"], ["run-2", "native-b"]]);
    expect(startCheck(fresh, { messageId: "m-handoff", baseline: 1, priorNatives })).toMatchObject({ kind: "fresh" });
    const reused = projection([run(1, "completed", "m-owner"), run(2, "running", "m-handoff")], [["run-1", "native-a"], ["run-2", "native-a"]]);
    expect(startCheck(reused, { messageId: "m-handoff", baseline: 1, priorNatives })).toMatchObject({ kind: "stale", reason: "it ran in an agent session an earlier run had" });
    // Not known yet: still starting; over without one: stale.
    const unknown = projection([run(1, "completed", "m-owner"), run(2, "running", "m-handoff")], [["run-1", "native-a"]]);
    expect(startCheck(unknown, { messageId: "m-handoff", baseline: 1, priorNatives })).toMatchObject({ kind: "preparing" });
    const ended = projection([run(1, "completed", "m-owner"), run(2, "completed", "m-handoff")], [["run-1", "native-a"]]);
    expect(startCheck(ended, { messageId: "m-handoff", baseline: 1, priorNatives })).toMatchObject({ kind: "stale" });
    // A pending attempt says nothing, though its provider thread row still names the earlier
    // conversation (T3 reuses the row until the new session reports its own): still starting.
    const pending = { ...(fresh as { attempts: Array<Record<string, unknown>> }), attempts: [{ id: "a-run-1", runId: "run-1", providerThreadId: "pt-1", nativeThreadId: "native-a", status: "completed" }, { id: "a-run-2", runId: "run-2", providerThreadId: "pt-1", nativeThreadId: "pending:run-2", status: "pending" }], providerThreads: [{ id: "pt-1", nativeThreadRef: { nativeId: "native-a" } }] } as never;
    expect(startCheck(pending, { messageId: "m-handoff", baseline: 1, priorNatives })).toMatchObject({ kind: "preparing" });
    // Without priorNatives (a delivery an older build recorded): run order only.
    expect(startCheck(reused, { messageId: "m-handoff", baseline: 1 })).toMatchObject({ kind: "fresh" });
    expect(nativeThreadIds(fresh)).toEqual(["native-b", "native-a"]);
  });
});
