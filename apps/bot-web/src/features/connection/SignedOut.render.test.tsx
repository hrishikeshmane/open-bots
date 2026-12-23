// @vitest-environment jsdom
/**
 * A browser signed out while it is open (qa-fresh Q-06): the moment its connection reads
 * `unauthorized`, with no reload, the whole window says "This browser was signed out" and the app
 * behind it is inert; once connected again it goes by itself. Over /connect it stays away (another
 * server can be picked there). A signed-out browser shows no "Connect a browser?" either: it
 * approves nobody. Health, the router and the launcher are stubbed.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = { health: "connected", pathname: "/bots/chief" };
const listeners = new Set<() => void>();
const setHealth = (next: string) => {
  state.health = next;
  for (const listener of listeners) listener();
};

vi.mock("./health", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useActiveServer: () => {
      const health = useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => state.health,
      );
      return { environment: { environmentId: "env", label: "my-laptop", httpBaseUrl: "http://127.0.0.1:4773" }, health: { state: health, label: health, detail: null, rawDetail: null, retryAt: null } };
    },
    shortHostLabel: (label: string) => label,
  };
});
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Link: ({ to: _to, ...props }: Record<string, unknown>) => createElement("a", props),
}));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", pathname: state.pathname }) }));
vi.mock("./ConnectBrowser", () => ({
  ConnectBrowser: () => createElement("div", { "data-testid": "connect-browser" }),
  ownRequestId: () => null,
  withdrawOwnRequest: async () => undefined,
}));
vi.mock("../../connection/client", () => ({ t3: { servers: {} } }));
vi.mock("../../lib/reach", () => ({ appSavedHere: () => false, reachCopy: () => ({ title: "", body: "", command: null }), useAppReach: () => null, useOutageHealth: (health: unknown) => health, useServerRestarting: () => false, useServerStopping: () => false, useSteadyReason: (value: unknown) => value }));
vi.mock("../../connection/control", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useLauncherControl: () => ({ environmentId: "env", url: "http://127.0.0.1:4779", token: "t", device: false }),
  launcherControlClient: () => null,
}));
let catchingUp: "now" | null = null;
vi.mock("../../connection/launcherEvents", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useCatchingUp: () => catchingUp,
  useLauncherTopic: () => ({ status: "ready", value: { requests: [{ id: "opr_0123456789abcdef", origin: "http://127.0.0.1:5174", agent: "Chrome on Linux", createdAt: "", expiresAt: "" }] } }),
}));

const { heldWords, holdWords } = await import("../../connection/heldWords");
const { ConnectionNotice, SignedOutScreen } = await import("./ConnectionNotice");
const { BrowserRequests } = await import("./BrowserRequests");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let app: HTMLElement;
beforeEach(() => {
  Object.assign(state, { health: "connected", pathname: "/bots/chief" });
  app = document.createElement("div");
  app.id = "root";
  document.body.append(app);
  root = createRoot(app);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
});

const screen = () => document.querySelector<HTMLElement>("[data-testid=signed-out]");

describe("signed out while open", () => {
  it("covers the window the moment the connection reads unauthorized, and goes once connected again", async () => {
    await act(async () => root.render(createElement(SignedOutScreen)));
    expect(screen()).toBeNull();
    expect(app.hasAttribute("inert")).toBe(false);
    await act(async () => setHealth("unauthorized"));
    expect(screen()?.textContent).toContain("This browser was signed out");
    expect(screen()?.querySelector("[data-testid=connection-notice]")?.getAttribute("data-state")).toBe("unauthorized");
    expect(screen()?.querySelector("[data-testid=connect-browser]")).not.toBeNull();
    expect(app.contains(screen())).toBe(false);
    expect(app.hasAttribute("inert")).toBe(true);
    await act(async () => setHealth("connected"));
    expect(screen()).toBeNull();
    expect(app.hasAttribute("inert")).toBe(false);
  });

  it("drops the words held for a chat still on its way, as it comes up", async () => {
    await act(async () => root.render(createElement(SignedOutScreen)));
    holdWords("a chat", "typed just before");
    expect(heldWords("a chat")).toBe("typed just before");
    await act(async () => setHealth("unauthorized"));
    expect(heldWords("a chat")).toBe("");
  });

  it("says nothing while the connection is only down or still connecting", async () => {
    await act(async () => root.render(createElement(SignedOutScreen)));
    for (const health of ["connecting", "server-down", "offline", "syncing"]) {
      await act(async () => setHealth(health));
      expect(screen()).toBeNull();
    }
  });

  it("stays away from /connect, where another server can be picked", async () => {
    state.pathname = "/connect";
    state.health = "unauthorized";
    await act(async () => root.render(createElement(SignedOutScreen)));
    expect(screen()).toBeNull();
    expect(app.hasAttribute("inert")).toBe(false);
  });

  it("a signed-out browser asks nobody to type a code: no Connect a browser?", async () => {
    await act(async () => root.render(createElement(BrowserRequests)));
    expect(document.querySelector("[data-testid=browser-request-dialog]")).not.toBeNull();
    await act(async () => setHealth("unauthorized"));
    expect(document.querySelector("[data-testid=browser-request-dialog]")).toBeNull();
  });
});

describe("a tab shown again that hasn't heard yet", () => {
  it("asks for no code until it knows the request still waits", async () => {
    catchingUp = "now";
    await act(async () => root.render(createElement(BrowserRequests)));
    expect(document.querySelector("[data-testid=browser-request-dialog]")).toBeNull();
    catchingUp = null;
    await act(async () => root.render(createElement(BrowserRequests, { key: "again" })));
    expect(document.querySelector("[data-testid=browser-request-dialog]")).not.toBeNull();
  });
});

describe("the signed-out page's words", () => {
  it("names the way in as the sidebar does: Connect this browser, and Paste a link instead for /connect, never a server", async () => {
    state.health = "none";
    await act(async () => root.render(createElement(ConnectionNotice, { showNone: true, variant: "page" })));
    const notice = document.querySelector<HTMLElement>("[data-testid=connection-notice]")!;
    expect(notice.getAttribute("data-state")).toBe("none");
    expect(notice.textContent).toContain("Connect this browser");
    expect(document.querySelector("[data-testid=connect-paste-link]")?.textContent).toBe("Paste a link instead");
    expect(notice.textContent).not.toMatch(/server/i);
    await act(async () => setHealth("unauthorized"));
    expect(document.querySelector("[data-testid=connect-paste-link]")?.textContent).toBe("Paste a link instead");
    expect(document.querySelector<HTMLElement>("[data-testid=connection-notice]")!.textContent).not.toMatch(/server/i);
  });

  it("the card for a browser not connected yet says the same as the page, never a server", async () => {
    state.health = "none";
    await act(async () => root.render(createElement(ConnectionNotice, { showNone: true })));
    const notice = document.querySelector<HTMLElement>("[data-testid=connection-notice]")!;
    expect(notice.getAttribute("data-state")).toBe("none");
    expect(notice.textContent).toContain("Connect this browser");
    expect(document.querySelector("[data-testid=connect-paste-link]")?.textContent).toBe("Paste a link instead");
    expect(notice.textContent).not.toMatch(/server/i);
  });
});
