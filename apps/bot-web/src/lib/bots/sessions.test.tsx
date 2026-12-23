// @vitest-environment jsdom
/**
 * After a persona or memory save, every thread of the Bot restarts its provider session so the
 * next turn reads the files (real-Claude QA RC-02): quiet threads now, busy ones once T3's shell
 * says they are quiet (SessionRestarter), across a reload (localStorage).
 */
import { RegistryContext } from "@effect/atom-react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { shellAtom, runCommand, outcomes, lastBotRecord } = vi.hoisted(() => ({
  shellAtom: { current: null as unknown },
  outcomes: new Map<string, string>(),
  runCommand: vi.fn(async (_command: unknown, _input: { threadId: string }) => ({ ok: true as const, value: { outcome: "restarted", busy: null } as unknown })),
  lastBotRecord: vi.fn((_slug: string): unknown => null),
}));

vi.mock("../../connection/client", () => ({
  t3: { shell: { atom: () => shellAtom.current }, bots: { restartIdleSession: { label: "restart-idle-session" } } },
}));
vi.mock("../commands", () => ({ runCommand }));
vi.mock("./directory", () => ({ lastBotRecord }));

const { Atom } = await import("effect/reactivity");
const { appAtomRegistry } = await import("../atomRegistry");
const { forgetPendingSessionRestarts, mayRestartHere, pendingSessionRestarts, restartBotSessions, restartSessionsForEdit, SessionRestarter } = await import("./sessions");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Row = { id: string; projectId: string; activeRunId: string | null; activityRunStatus: string | null; status?: string; backgroundTasks?: number };
const shell = Atom.make<{ status: string; loaded: boolean; threads: ReadonlyArray<Row> }>({ status: "live", loaded: true, threads: [] });
shellAtom.current = shell;
const setThreads = (threads: ReadonlyArray<Row>, status = "live") => appAtomRegistry.set(shell, { status, loaded: true, threads });
const row = (id: string, projectId = "p1", busy = false): Row => ({ id, projectId, activeRunId: busy ? `run-${id}` : null, activityRunStatus: busy ? "running" : null });
const env = "env-1" as never;
const flush = async () => {
  for (let index = 0; index < 5; index += 1) await act(async () => await Promise.resolve());
};

beforeEach(() => {
  window.localStorage.clear();
  forgetPendingSessionRestarts();
  outcomes.clear();
  runCommand.mockReset();
  // What T3 answers per thread: "restarted", "none", "busy" (a run) or "background".
  runCommand.mockImplementation(async (_command, input) => {
    const answer = outcomes.get(input.threadId) ?? "restarted";
    return { ok: true, value: answer === "background" ? { outcome: "busy", busy: "background" } : { outcome: answer, busy: answer === "busy" ? "run" : null } };
  });
  setThreads([]);
});
afterEach(() => vi.useRealTimers());

describe("mayRestartHere (Codex Bots without Web Locks)", () => {
  it("lets only the saving tab restart a codex-bots thread when there are no Web Locks", async () => {
    setThreads([row("home", "p1", true)]);
    outcomes.set("home", "busy");
    await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home" });
    const [mine] = pendingSessionRestarts();
    expect(typeof mine!.tab).toBe("string");
    expect(mayRestartHere(mine!, "codex-bots", false)).toBe(true);
    // Another tab's entry (or a reload's: a new page id): left to the tab that saved it.
    expect(mayRestartHere({ tab: "another-tab" }, "codex-bots", false)).toBe(false);
    // Claude Bots, an entry from before tabs were recorded, and Web Locks: any tab, as before.
    expect(mayRestartHere({ tab: "another-tab" }, "claude-bots", false)).toBe(true);
    expect(mayRestartHere({}, "codex-bots", false)).toBe(true);
    expect(mayRestartHere({ tab: "another-tab" }, "codex-bots", true)).toBe(true);
  });
});

describe("restartBotSessions", () => {
  it("asks T3 for every thread of the Bot, and keeps the busy ones for later", async () => {
    setThreads([row("home"), row("side", "p1", true), row("other", "p2")]);
    outcomes.set("side", "busy");
    const report = await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home" });
    expect(report).toEqual({ applied: 1, waiting: 1, background: 0, failed: 0 });
    expect(runCommand.mock.calls.map(([, input]) => (input as { threadId: string }).threadId).toSorted()).toEqual(["home", "side"]);
    expect(pendingSessionRestarts().map((entry) => [entry.threadId, entry.slug])).toEqual([["side", "rc-main"]]);
    expect(JSON.parse(window.localStorage.getItem("openbots.sessionRestarts.v1") ?? "[]")).toHaveLength(1);
  });

  it("homeOnly: asks for its chat alone, and leaves the others' kept restarts be", async () => {
    setThreads([row("home"), row("side", "p1", true)]);
    outcomes.set("side", "busy");
    await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home" });
    runCommand.mockClear();
    expect(await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home", homeOnly: true })).toEqual({ applied: 1, waiting: 0, background: 0, failed: 0 });
    expect(runCommand.mock.calls.map(([, input]) => input.threadId)).toEqual(["home"]);
    expect(pendingSessionRestarts().map((entry) => entry.threadId)).toEqual(["side"]);
  });

  it("says when a thread waits on background work the agent left running", async () => {
    setThreads([row("home")]);
    outcomes.set("home", "background");
    const report = await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home" });
    expect(report).toEqual({ applied: 0, waiting: 1, background: 1, failed: 0 });
    expect(pendingSessionRestarts()).toHaveLength(1);
  });

  it("includes the home thread before the shell lists it, and keeps a thread T3 couldn't reach", async () => {
    runCommand.mockImplementation(async () => ({ ok: false, error: "socket closed" }) as never);
    const report = await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home" });
    // Not busy: T3 couldn't be reached. Kept all the same, and retried once the thread is quiet.
    expect(report).toEqual({ applied: 0, waiting: 0, background: 0, failed: 1 });
    expect(pendingSessionRestarts().map((entry) => entry.threadId)).toEqual(["home"]);
  });

  it("restartSessionsForEdit restarts only for a file a session loads at its start", async () => {
    lastBotRecord.mockReturnValue({ environmentId: env, record: { project: { id: "p1" }, homeThread: { id: "home" } } });
    expect(await restartSessionsForEdit("rc-main", "memory/trips.md")).toBeNull();
    expect(runCommand).not.toHaveBeenCalled();
    expect(await restartSessionsForEdit("rc-main", "MEMORY.md")).toEqual({ applied: 1, waiting: 0, background: 0, failed: 0 });
    expect(runCommand).toHaveBeenCalledTimes(1);
    // A note MEMORY.md imports loads at session start too.
    expect(await restartSessionsForEdit("rc-main", "memory/trips.md", env, new Set(["MEMORY.md", "USER.md", "memory/trips.md"]))).toEqual({ applied: 1, waiting: 0, background: 0, failed: 0 });
    // Another server's Bot of the same name is not this one.
    expect(await restartSessionsForEdit("rc-main", "MEMORY.md", "env-2" as never)).toBeNull();
    expect(runCommand).toHaveBeenCalledTimes(2);
  });
});

describe("SessionRestarter", () => {
  const mount = () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() => root.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(SessionRestarter))));
    return root;
  };

  it("restarts a busy thread once the shell has shown it quiet for a moment, then forgets it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"] });
    setThreads([row("home", "p1", true)]);
    outcomes.set("home", "busy");
    await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home" });
    runCommand.mockClear();
    outcomes.set("home", "restarted");
    const root = mount();
    await flush();
    // Still running: nothing is asked.
    expect(runCommand).not.toHaveBeenCalled();
    act(() => setThreads([row("home")]));
    await flush();
    // Quiet for an instant isn't enough: a queued run or a wake starts right after a run ends.
    expect(runCommand).not.toHaveBeenCalled();
    act(() => setThreads([row("home", "p1", true)]));
    await act(async () => {
      vi.advanceTimersByTime(2_500);
    });
    await flush();
    expect(runCommand).not.toHaveBeenCalled();
    act(() => setThreads([row("home")]));
    await act(async () => {
      vi.advanceTimersByTime(2_100);
    });
    await flush();
    expect(runCommand).toHaveBeenCalledTimes(1);
    expect(pendingSessionRestarts()).toEqual([]);
    act(() => root.unmount());
  });

  it("keeps an entry past its age cap while the thread is still busy", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"] });
    setThreads([row("home", "p1", true)]);
    outcomes.set("home", "busy");
    await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home" });
    runCommand.mockClear();
    const root = mount();
    await act(async () => {
      vi.advanceTimersByTime(7 * 3_600_000);
    });
    await flush();
    expect(pendingSessionRestarts()).toHaveLength(1);
    act(() => root.unmount());
  });

  it("keeps a thread T3 still found busy, and tries again later", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"] });
    setThreads([row("home", "p1", true)]);
    outcomes.set("home", "busy");
    await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home" });
    runCommand.mockClear();
    const root = mount();
    // The shell already says quiet, T3's projection still says busy (the run's end raced it).
    act(() => setThreads([row("home")]));
    await act(async () => {
      vi.advanceTimersByTime(2_100);
    });
    await flush();
    expect(runCommand).toHaveBeenCalledTimes(1);
    expect(pendingSessionRestarts()).toHaveLength(1);
    outcomes.set("home", "restarted");
    await act(async () => {
      vi.advanceTimersByTime(21_000);
    });
    await flush();
    expect(runCommand).toHaveBeenCalledTimes(2);
    expect(pendingSessionRestarts()).toEqual([]);
    act(() => root.unmount());
  });

  it("doesn't ask while the shell shows background work, and backs off when T3 finds work the shell doesn't show", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"] });
    setThreads([{ ...row("home"), status: "completed", backgroundTasks: 1 }]);
    outcomes.set("home", "background");
    await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home" });
    runCommand.mockClear();
    const root = mount();
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await flush();
    // The shell says a background command still runs: nothing is asked.
    expect(runCommand).not.toHaveBeenCalled();
    // The shell stops showing it, T3 still has it: asked at 2 s quiet, then after 3, 6, 12, 24 s…
    act(() => setThreads([row("home")]));
    for (let second = 0; second < 60; second += 1) {
      await act(async () => {
        vi.advanceTimersByTime(1_000);
      });
    }
    await flush();
    expect(runCommand.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(runCommand.mock.calls.length).toBeLessThanOrEqual(5);
    expect(pendingSessionRestarts()).toHaveLength(1);
    act(() => root.unmount());
  });

  it("waits longer while the owner has a message half-written in that chat", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"] });
    setThreads([row("home", "p1", true)]);
    outcomes.set("home", "busy");
    await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home" });
    runCommand.mockClear();
    outcomes.set("home", "restarted");
    window.sessionStorage.setItem("openbots.draft.v1:env-1/home", "Also, could you");
    const root = mount();
    act(() => setThreads([row("home")]));
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    await flush();
    expect(runCommand).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(11_000);
    });
    await flush();
    expect(runCommand).toHaveBeenCalledTimes(1);
    window.sessionStorage.clear();
    act(() => root.unmount());
  });

  it("drops a thread a live shell no longer has (deleted), never on a cached one", async () => {
    setThreads([row("home", "p1", true)]);
    outcomes.set("home", "busy");
    await restartBotSessions({ environmentId: env, projectId: "p1", slug: "rc-main", homeThreadId: "home" });
    runCommand.mockClear();
    act(() => setThreads([], "cached"));
    const root = mount();
    await flush();
    expect(pendingSessionRestarts()).toHaveLength(1);
    act(() => setThreads([], "live"));
    await flush();
    expect(pendingSessionRestarts()).toEqual([]);
    expect(runCommand).not.toHaveBeenCalled();
    act(() => root.unmount());
  });
});
