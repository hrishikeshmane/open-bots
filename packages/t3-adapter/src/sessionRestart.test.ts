import { describe, expect, it } from "vite-plus/test";

import { sessionRestartPlan } from "./sessionRestart.ts";

const run = (status: string, extra: Record<string, unknown> = {}) => ({ id: `run-${status}`, status, ...extra });
const session = (id: string, status = "ready") => ({ id, status });
const providerThread = (sessionId: string | null, pendingBackgroundTasks: ReadonlyArray<unknown> = []) => ({ id: `pt-${sessionId}`, providerSessionId: sessionId, pendingBackgroundTasks });
const plan = (input: { runs?: ReadonlyArray<unknown>; sessions?: ReadonlyArray<unknown>; threads?: ReadonlyArray<unknown> }) =>
  sessionRestartPlan({ runs: (input.runs ?? []) as never, providerSessions: (input.sessions ?? []) as never, providerThreads: (input.threads ?? []) as never });

describe("sessionRestartPlan", () => {
  it("detaches every live session of a quiet thread", () => {
    expect(plan({ runs: [run("completed"), run("interrupted")], sessions: [session("s1"), session("s2")], threads: [providerThread("s1")] })).toEqual({
      kind: "detach",
      sessionIds: ["s1", "s2"],
    });
  });

  it("has nothing to do without a live session (the next turn starts one)", () => {
    expect(plan({ runs: [run("completed")] })).toEqual({ kind: "none" });
    expect(plan({})).toEqual({ kind: "none" });
    // T3 stopped it (idle release, an error): nothing to restart, and its old roster holds nothing.
    const tasks = [{ taskId: "t1", kind: "command" }];
    expect(plan({ runs: [run("completed")], sessions: [session("s1", "stopped"), session("s2", "error")], threads: [providerThread("s1", tasks)] })).toEqual({ kind: "none" });
  });

  it("never touches a thread with a run in use: a detach would interrupt it or end its approval", () => {
    for (const status of ["preparing", "starting", "running", "waiting"]) {
      expect(plan({ runs: [run("completed"), run(status)], sessions: [session("s1")] })).toEqual({ kind: "busy", reason: "run" });
    }
  });

  it("waits for a queued run that is about to start, but not for a queue Stop held", () => {
    expect(plan({ runs: [run("completed"), run("queued")], sessions: [session("s1")] })).toEqual({ kind: "busy", reason: "queued" });
    expect(plan({ runs: [run("interrupted"), run("queued", { queueHeld: true })], sessions: [session("s1")] })).toEqual({ kind: "detach", sessionIds: ["s1"] });
  });

  it("waits while the session still runs background work the agent left (a subagent, a background command)", () => {
    const tasks = [{ taskId: "t1", kind: "command" }];
    expect(plan({ runs: [run("completed")], sessions: [session("s1")], threads: [providerThread("s1", tasks)] })).toEqual({ kind: "busy", reason: "background" });
    // Background work on a session that is gone no longer holds anything.
    expect(plan({ runs: [run("completed")], sessions: [session("s2")], threads: [providerThread("s1", tasks), providerThread("s2")] })).toEqual({ kind: "detach", sessionIds: ["s2"] });
  });
});
