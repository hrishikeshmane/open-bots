import { describe, expect, it } from "vite-plus/test";

import { assertWorktreeInstance, invocationPid, isWorktreeInstance, processAlive, staleInstances, staleSessions } from "./instance.ts";

describe("the provider-instance guard", () => {
  it("accepts only this tooling's own worktree instances", () => {
    for (const id of ["fake-wt-72cae0a6", "fake-wt-72cae0a6-12345"]) expect(isWorktreeInstance(id), id).toBe(true);
    for (const id of [
      "fake",
      "claude-bots",
      "claudeAgent",
      "codex",
      "fake-wt",
      "fake-wt-",
      "fake-wt-72cae0a",
      "fake-wt-72cae0a6a",
      "fake-wt-72CAE0A6",
      "fake-wt-72cae0a6-",
      "fake-wt-72cae0a6-12a",
      "fake-wt-72cae0a6-1-2",
      " fake-wt-72cae0a6",
      "fake-wt-72cae0a6\n",
      "x-fake-wt-72cae0a6",
    ]) {
      expect(isWorktreeInstance(id), JSON.stringify(id)).toBe(false);
    }
  });

  it("refuses shared instances with a message that says why", () => {
    expect(() => assertWorktreeInstance("fake")).toThrow(/refusing to change provider instance "fake"/);
    expect(() => assertWorktreeInstance("claude-bots")).toThrow(/never shared ones/);
    expect(() => assertWorktreeInstance("fake-wt-72cae0a6-1")).not.toThrow();
  });
});

describe("the dead-wrapper sweep", () => {
  const alive = (pid: number) => pid === 100;

  it("picks invocation instances whose wrapper pid is gone, never stable or shared ones", () => {
    expect(invocationPid("fake-wt-72cae0a6-42")).toBe(42);
    expect(invocationPid("fake-wt-72cae0a6")).toBeNull();
    expect(
      staleInstances(["fake", "claude-bots", "fake-wt-72cae0a6", "fake-wt-72cae0a6-100", "fake-wt-0badf00d-200"], alive),
    ).toEqual(["fake-wt-0badf00d-200"]);
  });

  it("picks the bearer sessions of dead wrappers by their label", () => {
    const sessions = [
      { sessionId: "a", client: { label: "fake-agent-smoke-200" } },
      { sessionId: "b", client: { label: "fake-agent-instance-op-200" } },
      { sessionId: "c", client: { label: "fake-agent-instance-200" } },
      { sessionId: "d", client: { label: "fake-agent-smoke-100" } },
      { sessionId: "e", client: { label: "openbots-scripts" } },
      { sessionId: "f", client: { label: "bot-web" } },
      { sessionId: "g", client: { label: "fake-agent-other-200" } },
      { sessionId: "h", client: null },
    ];
    expect(staleSessions(sessions, alive)).toEqual(["a", "b", "c"]);
  });

  it("knows this process is alive", () => {
    expect(processAlive(process.pid)).toBe(true);
  });
});
