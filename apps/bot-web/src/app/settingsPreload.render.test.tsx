// @vitest-environment jsdom
/**
 * The Settings chunk's preload waits for the moment the Bot panel's code is fetched (after a Bot's
 * chat is in, at idle; features/details/lazyPanel), never the app's own first idle moment, which
 * on a cold load came before the chat could be typed in.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const settingsRoute = { id: "/settings" };
const loadRouteChunk = vi.fn((_route: unknown) => Promise.resolve());
vi.mock("./router", () => ({ router: { routesByPath: { "/settings": settingsRoute }, loadRouteChunk: (route: unknown) => loadRouteChunk(route) } }));
vi.mock("@tanstack/react-router", () => ({ RouterProvider: () => null }));
vi.mock("../connection/keptDataGuard", () => ({ watchKeptData: () => () => undefined }));
vi.mock("../features/details/BotPanel", () => ({ BotPanelSection: () => null, PanelShare: () => null }));
// The panel's loading lines, never drawn here: their module alone brings in most of the app (12 s of
// the 15 s this file took with nothing compiled yet).
vi.mock("../features/details/useSelectedBot", () => ({ DetailsLoading: () => null }));

type Idle = { readonly run: () => void };
let idles: Array<Idle> = [];
const original = window.requestIdleCallback;
let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  vi.resetModules();
  loadRouteChunk.mockClear();
  idles = [];
  window.requestIdleCallback = ((run: () => void) => {
    idles.push({ run });
    return idles.length;
  }) as typeof window.requestIdleCallback;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.requestIdleCallback = original;
});

/** Runs every idle callback asked for so far (and any they ask for). */
const runIdles = () => {
  while (idles.length > 0) idles.shift()!.run();
};

async function mountApp() {
  const { App } = await import("./App");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(App)));
}

// The first import of the App compiles what it draws with (the toasts, the tooltips): more than the default 5 s on a busy runner.
describe("the Settings chunk's preload", { timeout: 30_000 }, () => {
  it("is not fetched at the app's own idle moments, only once a chat asks for the panel's code", async () => {
    await mountApp();
    runIdles();
    await act(async () => undefined);
    expect(loadRouteChunk, "before the chat is in").not.toHaveBeenCalled();
    const { preloadBotPanelWhenIdle } = await import("../features/details/lazyPanel");
    preloadBotPanelWhenIdle();
    expect(loadRouteChunk, "never in the caller's own task").not.toHaveBeenCalled();
    runIdles();
    expect(loadRouteChunk).toHaveBeenCalledTimes(1);
    expect(loadRouteChunk).toHaveBeenCalledWith(settingsRoute);
  });

  it("is fetched at once by an App that mounts after that moment", async () => {
    const { preloadBotPanelWhenIdle } = await import("../features/details/lazyPanel");
    preloadBotPanelWhenIdle();
    runIdles();
    await mountApp();
    expect(loadRouteChunk).toHaveBeenCalledTimes(1);
  });

  it("asks nothing once the App is gone before then", async () => {
    await mountApp();
    act(() => root!.unmount());
    root = null;
    const { preloadBotPanelWhenIdle } = await import("../features/details/lazyPanel");
    preloadBotPanelWhenIdle();
    runIdles();
    expect(loadRouteChunk).not.toHaveBeenCalled();
  });
});
