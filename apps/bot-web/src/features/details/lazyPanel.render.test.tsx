// @vitest-environment jsdom
/**
 * The Bot panel's chunk asked for at idle (`preloadBotPanelWhenIdle`): never fetched in the caller's
 * own task (the chat that asks has just drawn its rows), fetched at the next idle moment (or a
 * moment later where the browser has no idle callbacks), asked once per page load; and once it is
 * in, the panel draws in its first commit with no loading lines.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, vi } from "vite-plus/test";

import { oneTestAtATime } from "../../lib/oneTest.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./BotPanel", () => ({
  BotPanelSection: () => createElement("div", { "data-testid": "bot-panel-section" }),
  PanelShare: () => null,
}));
vi.mock("./useSelectedBot", () => ({ DetailsLoading: () => createElement("div", { "data-testid": "details-loading" }) }));

type Idle = { readonly run: () => void; readonly timeout: number | undefined };
let idles: Array<Idle> = [];
const original = window.requestIdleCallback;
let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  vi.resetModules();
  idles = [];
  window.requestIdleCallback = ((run: () => void, options?: { timeout?: number }) => {
    idles.push({ run, timeout: options?.timeout });
    return idles.length;
  }) as typeof window.requestIdleCallback;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.requestIdleCallback = original;
  vi.useRealTimers();
});

const { test, step } = oneTestAtATime();

/** Lets the chunk's dynamic import settle. */
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await step(() => new Promise((resolve) => setTimeout(resolve, 10)));
};
/**
 * Opens the panel (its section) and says whether its first commit showed the loading lines: the
 * chunk was not in yet. Opening it fetches the chunk itself, so it is the last thing a test reads.
 */
async function opensWithLoadingLines() {
  const { BotPanelSlot } = await import("./lazyPanel");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(BotPanelSlot, {} as never)));
  const loading = host.querySelector("[data-testid=details-loading]") !== null;
  expect(loading || host.querySelector("[data-testid=bot-panel-section]") !== null, "the panel or its loading lines").toBe(true);
  return loading;
}

describe("preloadBotPanelWhenIdle", () => {
  test("fetches nothing in the caller's task: until the idle moment the panel would still show its loading lines", async () => {
    const { preloadBotPanelWhenIdle, PANEL_IDLE_TIMEOUT_MS } = await import("./lazyPanel");
    preloadBotPanelWhenIdle();
    await settle();
    expect(idles).toHaveLength(1);
    expect(idles[0]!.timeout).toBe(PANEL_IDLE_TIMEOUT_MS);
    expect(await opensWithLoadingLines()).toBe(true);
  });

  test("fetches the chunk at the next idle moment, asked once however often: the panel then draws in its first commit", async () => {
    const { preloadBotPanelWhenIdle } = await import("./lazyPanel");
    preloadBotPanelWhenIdle();
    preloadBotPanelWhenIdle();
    expect(idles, "asked once per page load").toHaveLength(1);
    idles[0]!.run();
    await settle();
    preloadBotPanelWhenIdle();
    expect(idles, "asked once per page load").toHaveLength(1);
    expect(await opensWithLoadingLines()).toBe(false);
  });

  test("waits a moment instead where the browser has no idle callbacks", async () => {
    vi.useFakeTimers();
    (window as { requestIdleCallback?: unknown }).requestIdleCallback = undefined;
    const { preloadBotPanelWhenIdle, PANEL_IDLE_FALLBACK_MS } = await import("./lazyPanel");
    preloadBotPanelWhenIdle();
    await vi.advanceTimersByTimeAsync(PANEL_IDLE_FALLBACK_MS);
    vi.useRealTimers();
    await settle();
    expect(await opensWithLoadingLines()).toBe(false);
  });

  test("not before that moment", async () => {
    vi.useFakeTimers();
    (window as { requestIdleCallback?: unknown }).requestIdleCallback = undefined;
    const { preloadBotPanelWhenIdle, PANEL_IDLE_FALLBACK_MS } = await import("./lazyPanel");
    preloadBotPanelWhenIdle();
    await vi.advanceTimersByTimeAsync(PANEL_IDLE_FALLBACK_MS - 1);
    vi.useRealTimers();
    await settle();
    expect(await opensWithLoadingLines()).toBe(true);
  });

  test("shows the loading lines when the panel opens with nothing asked before (the control), then the panel", async () => {
    expect(await opensWithLoadingLines()).toBe(true);
    await settle();
    expect(host!.querySelector("[data-testid=bot-panel-section]")).not.toBeNull();
  });
});

describe("usePanelContentsWait", () => {
  /** Renders the hook and returns what it says now. */
  async function contentsWait() {
    const { usePanelContentsWait } = await import("./lazyPanel");
    const seen: Array<boolean> = [];
    function Probe() {
      seen.push(usePanelContentsWait());
      return null;
    }
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(createElement(Probe)));
    return () => seen.at(-1);
  }
  const width = window.innerWidth;
  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  });
  afterEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  });

  test("makes the contents wait on a page that opened with the panel beside a loading chat, until that chat asks for the panel's code at idle", async () => {
    window.localStorage.setItem("openbots:details-open", "true");
    const { withOpenPanel, preloadBotPanelWhenIdle } = await import("./lazyPanel");
    await withOpenPanel(() => Promise.resolve("chat"))();
    const now = await contentsWait();
    expect(now()).toBe(true);
    act(() => preloadBotPanelWhenIdle());
    expect(now(), "not before the idle moment").toBe(true);
    act(() => idles[0]!.run());
    expect(now()).toBe(false);
  });

  test("never waits when the panel was not open with the page (it opens after the chat)", async () => {
    const { withOpenPanel } = await import("./lazyPanel");
    await withOpenPanel(() => Promise.resolve("chat"))();
    expect((await contentsWait())()).toBe(false);
  });
});
