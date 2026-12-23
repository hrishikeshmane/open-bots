// @vitest-environment jsdom
/**
 * A browser the launcher has no record of any more (unseen for 60 days, signed out over 30 days ago,
 * its list lost) gets no proof, as it would from another program on that port. It sends the server
 * nothing, so nothing else tells it: every screen that says so offers to connect it again.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({ port: "unproved" as string, pathname: "/" }));
const environment = { environmentId: "env", label: "my-laptop", httpBaseUrl: "http://127.0.0.1:4773" };
const health = { state: "server-down", label: "down", detail: null, rawDetail: null, retryAt: null };
vi.mock("./health", () => ({ useActiveServer: () => ({ environment, health }), useOnline: () => true, shortHostLabel: (label: string) => label }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: ({ to, ...props }: Record<string, unknown>) => createElement("a", { href: to, ...props }),
}));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", pathname: state.pathname }) }));
vi.mock("./ConnectBrowser", () => ({ ConnectBrowser: () => createElement("div", { "data-testid": "connect-browser" }), ownRequestId: () => null, withdrawOwnRequest: async () => undefined }));
vi.mock("./desktopStart", () => ({ onMac: false, startFromDesktop: null }));
vi.mock("../../connection/client", () => ({ t3: { servers: {} } }));
vi.mock("../../connection/serverPort", () => ({ useServerPort: () => state.port }));
vi.mock("../../lib/reach", async (load) => {
  const reach = await load<typeof import("../../lib/reach")>();
  return { ...reach, appSavedHere: () => false, useAppReach: () => true, useServerRestarting: () => false, useServerStopping: () => false, useSteadyReason: (reason: unknown) => reason };
});

const { ConnectionNotice } = await import("./ConnectionNotice");
const { ReachBanner } = await import("../pwa/ReachBanner");
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(state, { port: "unproved", pathname: "/" });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const draw = (element: Parameters<Root["render"]>[0]) => act(async () => root.render(element));
const link = () => host.querySelector("a[data-testid=connect-again]")?.getAttribute("href") ?? null;

describe("a browser OpenBots doesn't know any more", () => {
  it("Home says the two things it can be, how to tell, and connects it from there", async () => {
    await draw(createElement(ConnectionNotice, { variant: "page" }));
    expect(host.textContent).toContain("OpenBots doesn't recognize this browser");
    expect(host.textContent).toContain("another program answers on its port");
    expect(host.textContent).toMatch(/openbots( --)? status/);
    expect(host.querySelector("[data-testid=connect-browser]")).not.toBeNull();
  });

  it("Settings and a chat lead to where it is connected; that page itself doesn't lead to itself", async () => {
    await draw(createElement(ConnectionNotice));
    expect(link()).toBe("/connect");
    state.pathname = "/bots/trip-bot";
    await draw(createElement(ReachBanner));
    expect(host.querySelector("[data-testid=reach-banner]")?.textContent).toContain("OpenBots doesn't recognize this browser");
    expect(link()).toBe("/connect");
    state.pathname = "/connect";
    await draw(createElement(ConnectionNotice));
    expect(host.textContent).toContain("OpenBots doesn't recognize this browser");
    expect(link()).toBeNull();
  });

  it("a launcher that doesn't answer at all offers no such thing: there is nothing to ask", async () => {
    state.port = "silent";
    await draw(createElement(ConnectionNotice, { variant: "page" }));
    expect(host.textContent).toContain("This page can't reach all of OpenBots");
    expect(host.querySelector("[data-testid=connect-browser]")).toBeNull();
    state.pathname = "/bots/trip-bot";
    await draw(createElement(ReachBanner));
    expect(link()).toBeNull();
  });
});
