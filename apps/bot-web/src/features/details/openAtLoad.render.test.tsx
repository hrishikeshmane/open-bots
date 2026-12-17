// @vitest-environment jsdom
/**
 * A page that opens with the Bot panel already open (a desktop window, the column left open): the
 * Bot's route asks for the panel's code together with the chat's, in the chunk load the router
 * waits for before the route first draws, so the panel is in the shell's first commit with no
 * loading lines. Closed, or on a window too narrow for the column, it fetches only the chat's.
 */
import { createRootRoute, type AnyRoute } from "@tanstack/react-router";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fakePanel = () => ({
  BotPanelSection: () => createElement("div", { "data-testid": "bot-panel-section" }),
  PanelShare: () => null,
});
vi.mock("./BotPanel", () => fakePanel());
vi.mock("./useSelectedBot", () => ({ DetailsLoading: () => createElement("div", { "data-testid": "details-loading" }) }));
const loadBotChatPage = vi.fn(() => Promise.resolve({ page: "chat" }));
vi.mock("../chat/hosts", () => ({ CHAT_HOSTS: [], loadBotChatPage: () => loadBotChatPage(), loadRoomChatPage: () => Promise.resolve({}) }));

const KEY = "openbots:details-open";
const width = window.innerWidth;
let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  vi.resetModules();
  loadBotChatPage.mockClear();
  window.localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  vi.doMock("./BotPanel", () => fakePanel());
});

/** The chunk load the router waits for before `path` first draws (TanStack's `component.preload`). */
async function routeChunkLoad(path: string) {
  const { default: chat } = await import("../chat/register");
  const routes = chat.routes!({ root: createRootRoute(), shell: createRootRoute() as AnyRoute });
  const route = routes.find((candidate) => (candidate.options as { path?: string }).path === path)!;
  return (route.options.component as { preload: () => Promise<void> }).preload();
}

/** Lets a dynamic import settle. */
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
};

/** Draws the panel's section and says whether its first commit showed the loading lines. */
async function panelFirstCommitShowsLines() {
  const { BotPanelSlot } = await import("./lazyPanel");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(BotPanelSlot, {} as never)));
  const loading = host.querySelector("[data-testid=details-loading]") !== null;
  expect(loading || host.querySelector("[data-testid=bot-panel-section]") !== null, "the panel or its loading lines").toBe(true);
  return loading;
}

// The first import of the chat's routes transforms their module graph: more than the default 5 s on a busy runner.
describe("a page that opens with the Bot panel open", { timeout: 30_000 }, () => {
  it.each(["/bots/$slug", "/bots/$slug/chats/$threadId"])("%s: the route's chunk load brings the panel's code, so the panel is in the shell's first commit", async (path) => {
    window.localStorage.setItem(KEY, "true");
    await routeChunkLoad(path);
    expect(loadBotChatPage).toHaveBeenCalledTimes(1);
    expect(await panelFirstCommitShowsLines()).toBe(false);
  });

  it("with the panel closed the route fetches only the chat's code (the control)", async () => {
    await routeChunkLoad("/bots/$slug");
    await settle();
    expect(loadBotChatPage).toHaveBeenCalledTimes(1);
    expect(await panelFirstCommitShowsLines()).toBe(true);
  });

  it("on a window too narrow for the column (the panel is a sheet there, closed) it fetches only the chat's code", async () => {
    window.localStorage.setItem(KEY, "true");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 979 });
    await routeChunkLoad("/bots/$slug");
    await settle();
    expect(await panelFirstCommitShowsLines()).toBe(true);
  });

  it("a panel fetch that fails never fails the chat's: the route still draws", async () => {
    vi.doMock("./BotPanel", () => {
      throw new Error("the panel's chunk did not load");
    });
    window.localStorage.setItem(KEY, "true");
    await expect(routeChunkLoad("/bots/$slug")).resolves.toBeUndefined();
    expect(loadBotChatPage).toHaveBeenCalledTimes(1);
  });
});
