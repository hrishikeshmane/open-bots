// @vitest-environment jsdom
/**
 * The tab's beat against the launcher's memory (adv-opus C): the launcher forgets a report 45 s
 * after it arrived, so while a chat stays on screen one report lost on the way (the launcher
 * restarting, a network blip) must not let the next one arrive too late, or "watching" flaps and a
 * push goes out about the chat the owner is looking at.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../connection/control", () => ({ readLauncherControl: () => ({ environmentId: "env", url: "http://launcher.test", token: "token", device: false }) }));

const { usePresenceReporter } = await import("./presence");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** apps/openbots/src/notify/presence.mjs PRESENCE_TTL_MS: a report counts this long after it arrives. */
const LAUNCHER_TTL_MS = 45_000;

interface Arrival {
  readonly at: number;
  readonly body: { readonly view: { readonly slug: string } | null; readonly visible: boolean };
}

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function Reporter() {
  usePresenceReporter("level-check");
  return null;
}

/** Keeps the chat on screen for `forMs` while the launcher loses the reports numbered in `lost` (0: the first). */
function watch(forMs: number, lost: ReadonlySet<number>): ReadonlyArray<Arrival> {
  const arrived: Array<Arrival> = [];
  let sent = 0;
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    const index = sent++;
    if (lost.has(index)) return Promise.reject(new TypeError("Failed to fetch"));
    arrived.push({ at: Date.now(), body: JSON.parse(String(init.body)) as Arrival["body"] });
    return Promise.resolve({ ok: true, status: 200 } as Response);
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Reporter)));
  act(() => vi.advanceTimersByTime(forMs));
  return arrived;
}

/** The longest stretch the launcher would hold no report of this chat on screen. */
function longestLapse(arrived: ReadonlyArray<Arrival>, start: number, end: number): number {
  const times = [start, ...arrived.filter((arrival) => arrival.body.visible && arrival.body.view?.slug === "level-check").map((arrival) => arrival.at), end];
  let longest = 0;
  for (let index = 1; index < times.length; index += 1) longest = Math.max(longest, times[index]! - times[index - 1]!);
  return longest;
}

describe("presence: a chat on screen stays watched", () => {
  it("reports at once, then often enough that the launcher never forgets it", () => {
    const start = Date.now();
    const arrived = watch(300_000, new Set());
    expect(arrived[0]?.at).toBe(start);
    expect(longestLapse(arrived, start, start + 300_000)).toBeLessThan(LAUNCHER_TTL_MS);
  });

  it("one report lost on the way: the next still arrives before the launcher forgets the last", () => {
    const start = Date.now();
    // Report 1 is the first beat after the opening one.
    const arrived = watch(300_000, new Set([1]));
    expect(arrived.length).toBeGreaterThan(1);
    expect(longestLapse(arrived, start, start + 300_000)).toBeLessThan(LAUNCHER_TTL_MS);
  });
});

describe("presence: an answer nobody reads is let go (soak)", () => {
  it("cancels every report's answer body, so no request stays open in the tab", async () => {
    let sent = 0;
    let cancelled = 0;
    vi.stubGlobal("fetch", () => {
      sent += 1;
      return Promise.resolve({ ok: true, status: 200, body: { cancel: () => ((cancelled += 1), Promise.resolve()) } } as unknown as Response);
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(createElement(Reporter)));
    // Ten minutes of beats.
    for (let minute = 0; minute < 10; minute += 1) await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(sent).toBeGreaterThanOrEqual(30);
    expect(cancelled).toBe(sent);
  });
});
