import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { sessionAllowsPlan, sessionRestartPlan } from "./sessionRestart.ts";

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

describe("sessionAllowsPlan: a Claude Bot's session that was told Allow this session", () => {
  const at = (minute: number) => DateTime.makeUnsafe(Date.UTC(2026, 9, 16, 12, minute));
  const claude = (extra: Record<string, unknown> = {}) => ({ id: "s1", status: "ready", providerInstanceId: "claude-bots", createdAt: at(10), ...extra });
  const answer = (extra: Record<string, unknown> = {}) => ({ id: "r1", decision: "acceptForSession", resolvedAt: at(12), responseCapability: { type: "live", providerSessionId: "s1" }, ...extra });
  const allows = (input: { runs?: ReadonlyArray<unknown>; sessions?: ReadonlyArray<unknown>; requests?: ReadonlyArray<unknown>; threads?: ReadonlyArray<unknown> }) =>
    sessionAllowsPlan({ runs: (input.runs ?? [run("completed")]) as never, providerSessions: (input.sessions ?? [claude()]) as never, runtimeRequests: (input.requests ?? [answer()]) as never, providerThreads: (input.threads ?? []) as never });

  it("ends it once the chat is quiet, whatever kind of card it was", () => {
    for (const kind of ["command", "file-change", "file-read", "permission"]) expect(allows({ requests: [answer({ kind })] }), kind).toEqual({ kind: "detach", sessionIds: ["s1"] });
  });

  it("leaves a session no card was answered so", () => {
    for (const decision of ["accept", "decline", "cancel", undefined]) expect(allows({ requests: [answer({ decision })] }), String(decision)).toEqual({ kind: "asks" });
    expect(allows({ sessions: [] })).toEqual({ kind: "none" });
    for (const requests of [[answer()], []]) expect(allows({ sessions: [claude({ status: "stopped" })], requests })).toEqual({ kind: "none" });
  });

  it("leaves another provider's session: its own answer is its own", () => {
    for (const providerInstanceId of ["codex-bots", "fake"]) expect(allows({ sessions: [claude({ providerInstanceId })] })).toEqual({ kind: "asks" });
  });

  it("leaves a session for what an earlier one was told, and finds one whose answer has no time on it", () => {
    expect(allows({ sessions: [claude({ createdAt: at(13) })] })).toEqual({ kind: "asks" });
    expect(allows({ requests: [answer({ responseCapability: { type: "live", providerSessionId: "s0" } })] })).toEqual({ kind: "asks" });
    expect(allows({ requests: [answer({ resolvedAt: null, responseCapability: { type: "not_resumable", reason: "x" } })] })).toEqual({ kind: "detach", sessionIds: ["s1"] });
  });

  it("cuts nothing short: a turn, a message about to start, a helper or a background command", () => {
    expect(allows({ runs: [run("running")] })).toEqual({ kind: "busy", reason: "run" });
    expect(allows({ runs: [run("completed"), run("queued")] })).toEqual({ kind: "busy", reason: "queued" });
    for (const kind of ["command", "subagent"]) expect(allows({ threads: [providerThread("s1", [{ taskId: "t1", kind }])] })).toEqual({ kind: "busy", reason: "background" });
  });
});
