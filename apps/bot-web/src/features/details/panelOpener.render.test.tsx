// @vitest-environment jsdom
/**
 * The shell's fallback for the Bot panel's code: on a page no Bot's chat asks from (Settings, Tasks,
 * home, or a chat that never loads), `PanelOpener` asks for it at idle PRELOAD_AFTER_MS after the
 * shell first draws, and not before.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const preloadBotPanelWhenIdle = vi.fn();
vi.mock("./lazyPanel", () => ({ preloadBotPanelWhenIdle: () => preloadBotPanelWhenIdle() }));
vi.mock("./panelNav", () => ({ usePanelOpening: () => null, clearPanelOpening: () => undefined }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ selection: { kind: "settings" }, setDetailsOpen: () => undefined }) }));
vi.mock("../../app/shell/appModal", () => ({ appModalOf: () => null }));
vi.mock("@tanstack/react-router", () => ({ useRouterState: () => false }));

const { PanelOpener, PRELOAD_AFTER_MS } = await import("./panelOpener");

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  preloadBotPanelWhenIdle.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
});

describe("PanelOpener's fallback preload", () => {
  it("asks for the panel's code at idle a while after the shell first draws, on a page that is not a chat", () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(createElement(PanelOpener)));
    act(() => void vi.advanceTimersByTime(PRELOAD_AFTER_MS - 1));
    expect(preloadBotPanelWhenIdle).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(preloadBotPanelWhenIdle).toHaveBeenCalledTimes(1);
  });

  it("asks nothing once the shell is gone before then", () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(createElement(PanelOpener)));
    act(() => root!.unmount());
    root = null;
    act(() => void vi.advanceTimersByTime(PRELOAD_AFTER_MS));
    expect(preloadBotPanelWhenIdle).not.toHaveBeenCalled();
  });
});
