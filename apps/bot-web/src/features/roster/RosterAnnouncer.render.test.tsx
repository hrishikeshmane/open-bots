// @vitest-environment jsdom
/**
 * The roster's announcer (research 29 #16): silent on open, each change once, and silent again on a
 * reconnect: what changed while the roster wasn't ready is the new baseline, never read out.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ selection: { kind: "none" } }) }));

const { RosterAnnouncer } = await import("./RosterAnnouncer");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roster = (status: "ready" | "loading", rowStatus: "working" | "idle") =>
  ({ status, error: null, environmentId: null, view: { order: [{ slug: "ana", name: "Ana", status: rowStatus, pendingRequestId: null, handoffWaiting: false }] } }) as never;

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
});
const show = async (value: never) => act(async () => root!.render(createElement(RosterAnnouncer, { roster: value })));
const said = () => host!.querySelector("[data-testid=roster-announcer]")!.textContent;

describe("RosterAnnouncer", () => {
  it("says a change once, and nothing for what changed while it reconnected", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await show(roster("ready", "working"));
    await act(async () => vi.advanceTimersByTime(2_000));
    await show(roster("ready", "working"));
    expect(said()).toBe("");
    await show(roster("ready", "idle"));
    expect(said()).toBe("Ana is done");
    await act(async () => vi.advanceTimersByTime(8_000));
    expect(said()).toBe("");
    // Works again, then the connection drops; Ana finishes meanwhile; it reconnects.
    await show(roster("ready", "working"));
    expect(said()).toBe("");
    await show(roster("loading", "working"));
    await act(async () => vi.advanceTimersByTime(5_000));
    await show(roster("ready", "idle"));
    await act(async () => vi.advanceTimersByTime(2_000));
    await show(roster("ready", "idle"));
    expect(said()).toBe("");
  });
});
