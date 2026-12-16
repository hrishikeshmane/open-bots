// @vitest-environment jsdom
/**
 * A page left open across `openbots stop` and `start`: while the server's connection is down and
 * this origin doesn't answer, nothing is retried; the moment it answers again, the connection tries
 * again once, at once, instead of waiting out its backoff (up to five minutes). Health, the probe
 * and the retry command are stubbed.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state: { health: string; reachable: boolean | null } = { health: "connected", reachable: null };
const listeners = new Set<() => void>();
const set = (next: Partial<typeof state>) => {
  Object.assign(state, next);
  for (const listener of listeners) listener();
};
const makeSubscribe = async () => {
  const { useSyncExternalStore } = await import("react");
  return (pick: () => unknown) =>
    useSyncExternalStore((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }, pick);
};
const subscribe = await makeSubscribe();

vi.mock("./health", () => ({
  useActiveServer: () => {
    const health = subscribe(() => state.health) as string;
    return { environment: { environmentId: "env", label: "my-laptop", httpBaseUrl: "http://127.0.0.1:4773" }, health: { state: health, label: health, detail: null, rawDetail: null, retryAt: null } };
  },
}));
const probedWhen: Array<boolean> = [];
vi.mock("../../lib/reach", () => ({
  useAppReach: (when: boolean) => {
    probedWhen.push(when);
    const reachable = subscribe(() => state.reachable) as boolean | null;
    return when ? reachable : null;
  },
}));
const retry = { name: "servers.retry" };
vi.mock("../../connection/client", () => ({ t3: { servers: { retry } } }));
const runCommand = vi.fn(async () => ({ ok: true }));
vi.mock("../../lib/commands", () => ({ runCommand }));

const { ReconnectWhenBack, retryWhenBack } = await import("./ReconnectWhenBack");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
beforeEach(async () => {
  Object.assign(state, { health: "connected", reachable: null });
  probedWhen.length = 0;
  runCommand.mockClear();
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(createElement(ReconnectWhenBack)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

describe("reconnect when the computer answers again", () => {
  it("tries again once, at once, when this origin answers while the server is down", async () => {
    await act(async () => set({ health: "server-down", reachable: false }));
    expect(probedWhen.at(-1)).toBe(true);
    expect(runCommand).not.toHaveBeenCalled();
    await act(async () => set({ reachable: true }));
    expect(runCommand).toHaveBeenCalledTimes(1);
    expect(runCommand).toHaveBeenCalledWith(retry, "env");
    // Still down, still answering: no second try from here (the connection's own tries go on).
    await act(async () => set({ reachable: true, health: "server-down" }));
    expect(runCommand).toHaveBeenCalledTimes(1);
  });

  it("does nothing while connected, or while nothing answers", async () => {
    await act(async () => set({ reachable: true }));
    expect(runCommand).not.toHaveBeenCalled();
    await act(async () => set({ health: "server-down", reachable: false }));
    await act(async () => set({ reachable: false }));
    expect(runCommand).not.toHaveBeenCalled();
  });

  it("asks again after the next stop", async () => {
    await act(async () => set({ health: "server-down", reachable: false }));
    await act(async () => set({ reachable: true }));
    await act(async () => set({ health: "connected" }));
    await act(async () => set({ health: "server-down", reachable: false }));
    await act(async () => set({ reachable: true }));
    expect(runCommand).toHaveBeenCalledTimes(2);
  });

  it("the rule: down, answering now, and not answering before", () => {
    expect(retryWhenBack({ down: true, reachable: true, wasReachable: false })).toBe(true);
    expect(retryWhenBack({ down: true, reachable: true, wasReachable: null })).toBe(true);
    expect(retryWhenBack({ down: true, reachable: true, wasReachable: true })).toBe(false);
    expect(retryWhenBack({ down: false, reachable: true, wasReachable: false })).toBe(false);
    expect(retryWhenBack({ down: true, reachable: false, wasReachable: false })).toBe(false);
    expect(retryWhenBack({ down: true, reachable: null, wasReachable: false })).toBe(false);
  });
});
