// @vitest-environment jsdom
/**
 * The disk holding OpenBots' data full or nearly (the launcher's `/v1/health` `disk`): one toast
 * that stays while it holds, changes when the state changes, and goes once there is room. The
 * health topic and the toast manager are stubbed.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Disk = "full" | "almost-full" | null | undefined;
const state: { status: "ready" | "loading"; disk: Disk } = { status: "ready", disk: null };
const listeners = new Set<() => void>();
const set = (next: Partial<typeof state>) => {
  Object.assign(state, next);
  for (const listener of listeners) listener();
};
const { useSyncExternalStore } = await import("react");
const snapshot = () => `${state.status}:${String(state.disk)}`;
vi.mock("../../connection/launcherEvents", () => ({
  useLauncherTopic: () => {
    useSyncExternalStore((listener) => (listeners.add(listener), () => listeners.delete(listener)), snapshot);
    return state.status === "ready" ? { status: "ready", value: { ok: true, api: 1, launcher: "x", t3Version: null, dev: false, disk: state.disk } } : { status: "loading" };
  },
}));
vi.mock("../../connection/launcherTopics", () => ({ healthTopic: {} }));
const signedOut = { shown: false };
vi.mock("./signedOut", () => ({ useSignedOutShown: () => signedOut.shown }));
const open = new Map<string, { type?: string; title?: string; description?: string; timeout?: number }>();
let next = 0;
vi.mock("../../lib/toast", () => ({
  toastManager: {
    add: (options: { type?: string; title?: string; description?: string; timeout?: number }) => {
      const id = `t${(next += 1)}`;
      open.set(id, options);
      return id;
    },
    close: (id: string) => void open.delete(id),
  },
}));

const { DISK_WORDS, DiskFullNotice } = await import("./DiskFullNotice");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
beforeEach(async () => {
  Object.assign(state, { status: "ready", disk: null });
  signedOut.shown = false;
  open.clear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(DiskFullNotice)));
});
afterEach(async () => {
  await act(async () => root.unmount());
});

describe("the disk-full notice", () => {
  it("says nothing while there is room, or before the launcher answered, or from an older launcher", async () => {
    expect(open.size).toBe(0);
    await act(async () => set({ status: "loading", disk: "full" }));
    expect(open.size).toBe(0);
    await act(async () => set({ status: "ready", disk: undefined }));
    expect(open.size).toBe(0);
  });

  it("one toast that stays while the disk is full, then goes once there is room", async () => {
    await act(async () => set({ disk: "full" }));
    expect([...open.values()]).toEqual([expect.objectContaining({ type: "error", title: "Your computer's disk is full", description: DISK_WORDS.full.description, timeout: 0 })]);
    await act(async () => set({ disk: "almost-full" }));
    expect([...open.values()]).toEqual([expect.objectContaining({ type: "warning", title: "Your computer's disk is almost full", timeout: 0 })]);
    await act(async () => set({ disk: null }));
    expect(open.size).toBe(0);
  });

  it("waits while the signed-out screen covers the window, and comes back once this browser is connected again", async () => {
    await act(async () => set({ disk: "full" }));
    expect(open.size).toBe(1);
    signedOut.shown = true;
    await act(async () => root.render(createElement(DiskFullNotice)));
    expect(open.size).toBe(0);
    // Signed out while the disk fills: still only the one screen.
    await act(async () => set({ disk: "almost-full" }));
    expect(open.size).toBe(0);
    signedOut.shown = false;
    await act(async () => set({ disk: "full" }));
    await act(async () => root.render(createElement(DiskFullNotice)));
    expect([...open.values()]).toEqual([expect.objectContaining({ title: "Your computer's disk is full" })]);
  });

  it("goes with the page", async () => {
    await act(async () => set({ disk: "full" }));
    expect(open.size).toBe(1);
    await act(async () => root.unmount());
    expect(open.size).toBe(0);
    root = createRoot(document.body.appendChild(document.createElement("div")));
  });
});
