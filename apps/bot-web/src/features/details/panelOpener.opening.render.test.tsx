// @vitest-environment jsdom
/**
 * A request to open a Bot's panel (a link that opens its Delete dialog) made while leaving a route
 * modal for that Bot's chat: the shell shows the old selection until the chat is drawn, and the
 * request waits for it instead of being dropped as stale. A page elsewhere still drops it.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const router = vi.hoisted(() => ({ pathname: "/bots/new", modal: true }));
const shell = vi.hoisted(() => ({ selection: { kind: "bot", slug: "notes" } as { kind: string; slug?: string }, opened: [] as Array<boolean> }));
vi.mock("@tanstack/react-router", () => ({
  useRouterState: (options: { readonly select: (state: unknown) => unknown }) =>
    options.select({ location: { pathname: router.pathname }, matches: router.modal ? [{ staticData: { modal: { kind: "new-bot" } } }] : [] }),
}));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ selection: shell.selection, setDetailsOpen: (open: boolean) => void shell.opened.push(open) }) }));
vi.mock("./lazyPanel", () => ({ preloadBotPanel: () => undefined, preloadBotPanelWhenIdle: () => undefined }));

const { PanelOpener } = await import("./panelOpener");
const { peekPanelPlace, requestPanelPlace } = await import("./panelNav");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  shell.opened.length = 0;
});
const draw = async () => {
  if (root === null) root = createRoot(document.createElement("div"));
  await act(async () => root!.render(createElement(PanelOpener)));
};

describe("the panel's open request", () => {
  it("waits for the chat it was asked for when a modal closes onto it, then opens the panel", async () => {
    router.pathname = "/bots/new";
    router.modal = true;
    shell.selection = { kind: "bot", slug: "notes" };
    await draw();
    requestPanelPlace({ slug: "old-helper", tab: "advanced", page: null, dialog: "delete" });
    await draw();
    // The modal closed and the router is at the chat, but the shell still shows the page under the modal.
    router.pathname = "/bots/old-helper";
    router.modal = false;
    await draw();
    expect(shell.opened).toEqual([]);
    // The chat is drawn: the panel opens where it was asked.
    shell.selection = { kind: "bot", slug: "old-helper" };
    await draw();
    expect(shell.opened).toEqual([true]);
    expect(peekPanelPlace()).toMatchObject({ slug: "old-helper", dialog: "delete" });
  });

  it("is dropped when another page took over before the panel could open", async () => {
    router.pathname = "/bots/new";
    router.modal = true;
    shell.selection = { kind: "bot", slug: "notes" };
    await draw();
    requestPanelPlace({ slug: "old-helper", tab: "advanced", page: null, dialog: "delete" });
    router.pathname = "/tasks";
    router.modal = false;
    shell.selection = { kind: "none" };
    await draw();
    // Coming to the chat later does not open it any more.
    router.pathname = "/bots/old-helper";
    shell.selection = { kind: "bot", slug: "old-helper" };
    await draw();
    expect(shell.opened).toEqual([]);
  });
});
