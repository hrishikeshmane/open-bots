// @vitest-environment jsdom
/**
 * The owner row with an app a Bot uses signed out (shell design §2, review R4): the amber line shows
 * and opens Connect apps, the plug is named for it, the rail's avatar carries the dot; a phone's
 * token (it can't connect apps) shows none of it. The connector reads are stubbed; the line's
 * words are bot-kit's (`appsNeedingYou`, `appsNeedingYouLine`, tested there).
 */
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const state = { phone: false, form: "open" as "open" | "rail", signedOut: true, apps: 1, featuredConnected: false, path: "/", paired: true, health: { state: "connected", label: "Connected" } };
const ready = <A,>(value: A) => ({ status: "ready" as const, value, at: 0 });
const gmail = () => ({ id: "app_g", slug: "gmail", name: "Gmail", state: "connected", status: state.signedOut ? "signed_out" : "connected", requirements: [], accounts: [], tools: [], filtered: [], classes: {} });

vi.mock("../../lib/connectors", () => ({
  useExecutor: () => ready({ configured: true, reachable: true }),
  useConnectorCatalog: () => ready({ version: 1, configured: true, mode: "fake", apps: state.apps === 0 ? [] : [gmail()] }),
  useConnectorsOverview: () => ready({ bots: [{ botId: "chief", allowlist: { version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }, installed: true, snapshot: "s", installedAt: null, problem: null }] }),
}));
const opened: Array<unknown> = [];
vi.mock("../connectors/dialogStore", () => ({ openConnectApps: (view: unknown) => opened.push(view) }));
const card = (id: string) => ({ key: `entry:${id}`, name: id, tile: id, icons: [], state: state.featuredConnected ? "connected" : "connect", rank: 1, entry: { id }, app: null, preset: null });
vi.mock("../connectors/appsModel", () => ({ useAppCards: () => ({ cards: ["gmail", "google-calendar", "notion", "linear"].map(card), error: null, apps: [] }) }));
vi.mock("../connectors/parts", () => ({ AppMark: (props: { readonly slug: string }) => createElement("span", { "data-app": props.slug }) }));
vi.mock("./usePlan", () => ({ usePlan: () => ({ meter: { account: { plan: "Max" }, window: { id: "w", usedPercent: 38, resetsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(), kind: "weekly", label: "Weekly" }, windows: [] }, fallback: null }) }));
vi.mock("../../connection/control", async (importOriginal) => ({ ...(await importOriginal<object>()), useIsPhoneCredential: () => state.phone }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", sidebarForm: state.form, pathname: state.path }) }));
vi.mock("../connection/health", () => ({
  useActiveServer: () => (state.paired ? { environment: { environmentId: "env", label: "my-laptop", httpBaseUrl: "http://127.0.0.1:4773" }, health: state.health } : { environment: null, health: { state: "none", label: "Not connected" } }),
  shortHostLabel: (label: string) => label,
  hostInitials: () => "ML",
}));
vi.mock("../../lib/owner", () => ({ useOwnerName: () => ({ name: "Ada Lovelace", status: "ready" }), ownerDisplayName: (name: string | null) => name ?? "my-laptop", ownerInitials: () => "AL" }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Link: ({ to: _to, hash: _hash, ...props }: Record<string, unknown>) => createElement("a", props),
}));
vi.mock("../settings/useRegistry", () => ({ useRegistry: () => null }));
vi.mock("../../connection/client", () => ({ t3: {} }));
vi.mock("../onboarding/useReadiness", () => ({ useReadiness: () => ({ report: { ready: true, checks: [] }, environment: null }) }));

const { AccountFooterRow } = await import("./AccountEntry");
const { AccountSheetButton } = await import("./AccountSheet");
const { publishReachCause, reachCause } = await import("../../lib/reach");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  opened.length = 0;
  Object.assign(state, { phone: false, form: "open", signedOut: true, apps: 1, featuredConnected: false, path: "/", paired: true, health: { state: "connected", label: "Connected" } });
  publishReachCause(null);
  document.body.innerHTML = "";
});
async function render(element: ReactElement = createElement(AccountFooterRow)) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  return host;
}

describe("the owner row with an app a Bot uses signed out", () => {
  it("shows the amber line, which opens Connect apps on that app, and names the plug for it", async () => {
    const view = await render();
    const line = view.querySelector<HTMLButtonElement>("[data-testid=apps-attention]");
    expect(line?.textContent).toBe("Gmail is signed out");
    expect(line?.getAttribute("role")).toBeNull();
    expect(view.querySelector("[data-testid=connect-apps]")?.getAttribute("aria-label")).toBe("Connect apps, Gmail is signed out");
    await act(async () => line!.click());
    expect(opened).toEqual([{ kind: "detail", key: "app:app_g" }]);
  });

  it("has no line and a plain plug once the app works again", async () => {
    state.signedOut = false;
    const view = await render();
    expect(view.querySelector("[data-testid=apps-attention]")).toBeNull();
    expect(view.querySelector("[data-testid=connect-apps]")?.getAttribute("aria-label")).toBe("Connect apps");
  });

  it("puts the dot on the rail's avatar, which says it too", async () => {
    state.form = "rail";
    const view = await render();
    expect(view.querySelector("[data-testid=apps-attention-dot]")).not.toBeNull();
    expect(view.querySelector("[data-testid=account-button]")?.getAttribute("aria-label")).toBe("Account: Ada Lovelace, Gmail is signed out");
    expect(view.querySelector("[data-testid=apps-attention]")).toBeNull();
  });

  it("shows none of it with a phone's token, which can't connect apps", async () => {
    state.phone = true;
    let view = await render();
    expect(view.querySelector("[data-testid=apps-attention]")).toBeNull();
    expect(view.querySelector("[data-testid=connect-apps]")).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    state.form = "rail";
    view = await render();
    expect(view.querySelector("[data-testid=apps-attention-dot]")).toBeNull();
  });
});

describe("the owner's face while OpenBots can't be reached", () => {
  const SERVER_DOWN = { state: "server-down", label: "OpenBots' server isn't answering" };
  const said = (view: HTMLElement) => {
    const button = view.querySelector("[data-testid=account-button]")!;
    return { name: button.getAttribute("aria-label"), tooltip: button.getAttribute("title"), status: view.querySelector("[data-testid=connection-status]")!.textContent };
  };

  it("says the notice's own words: to a screen reader, in its tooltip and in its status, wide or as a rail", async () => {
    const stopped = reachCause("computer-unreachable", true)!;
    for (const form of ["open", "rail"] as const) {
      Object.assign(state, { form, signedOut: false, health: SERVER_DOWN });
      const view = await render();
      // Until the page knows the cause, the connection's own words, which are the notice's for that state.
      expect(SERVER_DOWN.label).toBe(reachCause("server-down", false));
      expect(said(view)).toEqual({ name: `Account: Ada Lovelace, ${SERVER_DOWN.label}`, tooltip: SERVER_DOWN.label, status: SERVER_DOWN.label });
      await act(async () => publishReachCause(stopped));
      expect(said(view)).toEqual({ name: `Account: Ada Lovelace, ${stopped}`, tooltip: stopped, status: stopped });
      await act(async () => root?.unmount());
      host?.remove();
      publishReachCause(null);
    }
  });

  it("says nothing of it while connected, or only connecting", async () => {
    state.signedOut = false;
    for (const health of [{ state: "connected", label: "Connected" }, { state: "connecting", label: "Connecting…" }]) {
      state.health = health;
      const view = await render();
      expect(said(view)).toEqual({ name: "Account: Ada Lovelace", tooltip: "Ada Lovelace", status: health.label });
      await act(async () => root?.unmount());
      host?.remove();
    }
  });
});

describe("the footer before and after an app is connected", () => {
  it("shows a wide Connect apps pill with three recommended apps' icons, and only your avatar, until one is", async () => {
    state.apps = 0;
    const view = await render();
    expect(view.querySelector("[data-testid=account-row]")?.getAttribute("data-state")).toBe("connect-apps");
    const pill = view.querySelector<HTMLButtonElement>("[data-testid=connect-apps]")!;
    expect(pill.textContent).toBe("Connect apps");
    expect([...pill.querySelectorAll("[data-app]")].map((icon) => icon.getAttribute("data-app"))).toEqual(["gmail", "google-calendar", "notion"]);
    expect(view.querySelector("[data-testid=account-row-name]")).toBeNull();
    await act(async () => pill.click());
    expect(opened).toEqual([{ kind: "grid" }]);
  });

  it("stays your face and the one pill once one is (shell design §2), the face naming you", async () => {
    state.signedOut = false;
    const view = await render();
    expect(view.querySelector("[data-testid=account-row]")?.getAttribute("data-state")).toBe("connect-apps");
    expect(view.querySelector("[data-testid=account-button]")?.getAttribute("aria-label")).toBe("Account: Ada Lovelace");
    expect(view.querySelector("[data-testid=account-row-name]")).toBeNull();
    expect(view.querySelector("[data-testid=connect-apps]")?.textContent).toBe("Connect apps");
  });

  it("drops the marks once every featured app is connected, and stays a pill", async () => {
    state.signedOut = false;
    state.featuredConnected = true;
    const view = await render();
    const pill = view.querySelector("[data-testid=connect-apps]")!;
    expect(pill.textContent).toBe("Connect apps");
    expect(view.querySelector("[data-testid=connect-apps-icons]")).toBeNull();
  });
});

const ids = (rows: Iterable<Element>) => [...rows].map((row) => row.getAttribute("data-testid"));

describe("the account menu", () => {
  it("lists one-line rows: Usage with the share used, Pair a phone, Help, Settings, Disconnect this browser", async () => {
    state.signedOut = false;
    const view = await render();
    await act(async () => view.querySelector<HTMLButtonElement>("[data-testid=account-button]")!.click());
    const popup = document.querySelector("[data-testid=account-popover]")!;
    const rows = [...popup.querySelectorAll("[data-slot=menu-item], [data-slot=menu-sub-trigger]")].map((row) => row.textContent);
    // Settings ends with its shortcut, which reads per platform (⌘, or Ctrl+,).
    expect(rows.map((row) => row?.replace(/^Settings.*$/, "Settings"))).toEqual(["Usage38% used", "Pair a phone", "Help", "Settings", "Disconnect this browser"]);
  });
});

describe("the phone's account sheet", () => {
  it("shows the menu's rows, in its order, with the usage figure in its row and no submenus", async () => {
    state.signedOut = false;
    const view = await render(createElement(AccountSheetButton, { mode: "phone" }));
    await act(async () => view.querySelector<HTMLButtonElement>("[data-testid=account-sheet-button]")!.click());
    const sheet = document.querySelector("[data-testid=account-sheet-rows]")!;
    const rows = sheet.querySelectorAll("a, button");
    expect(ids(rows)).toEqual(["account-usage", "account-pair-phone", "account-version", "account-settings", "account-forget"]);
    expect(rows[0]!.textContent).toMatch(/^Max.*38% used$/);
    expect(rows[0]!.textContent).toContain("Resets");
    expect(rows[4]!.textContent).toBe("Disconnect this browser");
    // A phone has no ⌘, to press.
    expect(rows[3]!.textContent).toBe("Settings");
    expect(document.querySelector("[data-testid=account-panel]")).toBeNull();
  });

  it("closes when a row is tapped", async () => {
    const view = await render(createElement(AccountSheetButton, { mode: "phone" }));
    await act(async () => view.querySelector<HTMLButtonElement>("[data-testid=account-sheet-button]")!.click());
    await act(async () => document.querySelector<HTMLElement>("[data-testid=account-settings]")!.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(document.querySelector("[data-testid=account-sheet-rows]")).toBeNull();
  });

  it("isn't drawn off the phone", async () => {
    const view = await render(createElement(AccountSheetButton, { mode: "desktop" }));
    expect(view.querySelector("[data-testid=account-sheet-button]")).toBeNull();
  });

  it("shows no Connect apps pill while setup's screen (Connect Claude) is up: nothing can run yet (D142.4)", async () => {
    state.signedOut = false;
    state.path = "/welcome";
    const view = await render();
    expect(view.querySelector("[data-testid=account-button]")).not.toBeNull();
    expect(view.querySelector("[data-testid=connect-apps]")).toBeNull();
  });

  it("shows the pill again everywhere else", async () => {
    state.signedOut = false;
    state.path = "/bots/openbot";
    expect((await render()).querySelector("[data-testid=connect-apps]")).not.toBeNull();
  });
});

describe("the owner row before this browser is connected", () => {
  it("says what the signed-out page says, Connect this browser, never another name for it", async () => {
    state.paired = false;
    const view = await render();
    const link = view.querySelector("[data-testid=account-connect]")!;
    expect(link.textContent).toContain("Not connected");
    expect(link.textContent).toContain("Connect this browser");
    expect(link.textContent).not.toMatch(/server/i);
    await act(async () => root?.unmount());
    host?.remove();
    state.form = "rail";
    const rail = await render();
    expect(rail.querySelector("[data-testid=account-connect]")?.getAttribute("aria-label")).toBe("Not connected: connect this browser");
  });
});
