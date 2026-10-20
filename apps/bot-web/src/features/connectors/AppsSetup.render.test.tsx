// @vitest-environment jsdom
/**
 * Apps in one tap (2026-10-20): no Turn on step and no command anywhere. Before apps are set up the
 * one-tap apps still show, and Connect sets apps up, adds the app and goes to its sign-in; setting
 * up shows one quiet progress line; a computer that can't run apps gets "Use another computer",
 * whose dialog checks user@host and says it's coming soon. A custom app's URL is checked before
 * anything is sent.
 */
import type { ExecutorStatus } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const calls = { enabled: [] as Array<boolean>, released: [] as Array<string>, turnOn: 0, ensure: 0, custom: [] as Array<[string, string]>, catalog: [] as Array<string>, refreshed: 0, remote: [] as Array<string>, connect: [] as Array<string> };
const setup = { ok: true };
const device = { phone: false };
const available = { entries: [{ id: "cat_notion", package: "@c/notion", name: "Notion", description: "Pages", category: null, auth: [{ kind: "secrets", label: null }], added: false }] };

vi.mock("../../lib/connectors", () => ({
  turnOnApps: async () => {
    calls.turnOn += 1;
    return { ok: false, error: "Apps couldn't be set up on this computer.", status: 0 };
  },
  ensureAppsOn: async () => {
    calls.ensure += 1;
    return setup.ok ? { ok: true, value: null } : { ok: false, error: "Apps couldn't be set up on this computer.", status: 0 };
  },
  readConnectorCatalog: async () => ({ apps: [{ id: "app_l", slug: "linear", name: "Linear", state: "not_connected", requirements: [{ name: "linear", providerName: "Linear" }], accounts: [], tools: [] }] }),
  connectRemoteComputer: async (host: string) => {
    calls.remote.push(host);
    return { ok: true, value: { state: "coming_soon", host, message: "Running apps on another computer is coming soon." } };
  },
  useAvailableApps: (enabled = true) => {
    calls.enabled.push(enabled);
    return enabled ? { status: "ready", value: { version: 1, configured: true, mode: "fake", entries: available.entries, custom: ["mcp"], at: "" }, at: 0 } : { status: "no-control" };
  },
  addCatalogApp: async (entry: string) => {
    calls.catalog.push(entry);
    return { ok: true, value: { app: { id: "app_n", slug: "notion", name: "Notion", needsAccount: true }, granted: [] } };
  },
  addCustomApp: async (name: string, url: string) => {
    calls.custom.push([name, url]);
    return name === "Linear" ? { ok: true, value: { app: { id: "app_l", slug: "linear", name: "Linear", needsAccount: true }, granted: [] } } : { ok: false, error: "x", status: 409, code: "name_taken" };
  },
  executorDashboardLink: async () => ({ ok: false, error: "no", status: 0 }),
  releaseHeldApp: async (slug: string) => {
    calls.released.push(slug);
    return { ok: false, error: "\u201cTeam Chat\u201d is still in Executor: remove it there first.", status: 409, code: "still_there" };
  },
  setUnsandboxedConnectors: async () => ({ ok: true, value: null }),
  refreshConnectors: async () => {
    calls.refreshed += 1;
  },
}));
vi.mock("./useConnectFlow", () => ({
  startAppConnect: async (app: { readonly id: string }) => {
    calls.connect.push(app.id);
  },
}));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => device.phone }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, Link: (props: { readonly children?: unknown }) => createElement("a", {}, props.children as never) };
});

const { AddApps, AppsSetupLine, HeldApps } = await import("./AppsSetup");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OFF: ExecutorStatus = { configured: false, mode: null, url: null, version: null, reachable: false, error: null, keyFile: null, dataDir: null, protection: null, sidecar: null, findings: [], problems: [], turnOn: { state: "idle", error: null, at: null } };
const ON: ExecutorStatus = { ...OFF, configured: true, mode: "fake", reachable: true };

let root: Root | null = null;
async function render(element: ReturnType<typeof createElement>) {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.innerHTML = "";
  calls.turnOn = 0;
  calls.ensure = 0;
  calls.enabled = [];
  calls.custom = [];
  calls.catalog = [];
  calls.remote = [];
  calls.connect = [];
  setup.ok = true;
  device.phone = false;
});
const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const type = (testId: string, value: string) =>
  act(async () => {
    const input = $(testId) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const OLD: ExecutorStatus = { ...OFF, hostProblem: "Connected apps need a newer system (glibc 2.35+); this machine has glibc 2.26" };

describe("apps in one tap", () => {
  it("before apps are set up, the one-tap apps show and ask the launcher nothing", async () => {
    await render(createElement(AddApps, { status: OFF, onAdded: () => undefined }));
    expect([...document.querySelectorAll("[data-testid=mcp-preset]")].map((el) => el.getAttribute("data-preset"))).toEqual(["notion", "linear", "atlassian"]);
    expect(calls.enabled.every((enabled) => !enabled)).toBe(true);
    expect(document.body.textContent).not.toMatch(/\bT3\b|Executor|openbots /);
  });

  it("Connect sets apps up, adds the app and goes straight to its sign-in", async () => {
    const added: Array<string> = [];
    await render(createElement(AddApps, { status: OFF, onAdded: (name: string) => added.push(name) }));
    await act(async () => document.querySelector<HTMLElement>("[data-preset=linear] [data-testid=mcp-preset-connect]")!.click());
    expect(calls.ensure).toBe(1);
    expect(calls.custom).toEqual([["Linear", "https://mcp.linear.app/mcp"]]);
    expect(calls.connect).toEqual(["app_l"]);
    expect(added).toEqual(["Linear"]);
  });

  it("a setup that fails adds nothing and says so on the tile", async () => {
    setup.ok = false;
    await render(createElement(AddApps, { status: OFF, onAdded: () => undefined }));
    await act(async () => document.querySelector<HTMLElement>("[data-preset=notion] [data-testid=mcp-preset-connect]")!.click());
    expect(calls.custom).toEqual([]);
    expect($("mcp-preset-error")?.textContent).toBe("Apps couldn't be set up on this computer.");
  });

  it("setting up is one quiet line with its progress", async () => {
    await render(createElement(AppsSetupLine, { status: { ...OFF, turnOn: { state: "starting", error: null, at: null, progress: 40 } } }));
    expect($("apps-setting-up")?.textContent?.trim()).toBe("Setting up apps… 40%");
    expect($("use-another-computer")).toBeNull();
  });

  it("a computer that can't run apps: one plain line and Use another computer, whose dialog says it's coming soon", async () => {
    await render(createElement(AppsSetupLine, { status: OLD }));
    expect($("apps-elsewhere")?.textContent).toContain("Apps need another computer");
    expect($("apps-elsewhere")?.textContent).not.toMatch(/glibc|Executor|openbots|executor setup/);
    expect($("apps-retry")).toBeNull();
    await act(async () => $("use-another-computer")!.click());
    expect($("remote-computer-dialog")).not.toBeNull();
    await type("remote-host", "-oProxyCommand=sh");
    await act(async () => $("remote-connect")!.click());
    expect(calls.remote).toEqual([]);
    expect($("remote-host-error")?.textContent).toContain("user@host");
    await type("remote-host", "me@desktop.local");
    await act(async () => $("remote-connect")!.click());
    expect(calls.remote).toEqual(["me@desktop.local"]);
    expect($("remote-result")?.textContent).toContain("coming soon");
  });

  it("a failed download offers Try again too", async () => {
    await render(createElement(AppsSetupLine, { status: { ...OFF, turnOn: { state: "failed", error: "sha256 mismatch", at: null, reason: "install" } } }));
    expect($("apps-elsewhere")?.getAttribute("data-kind")).toBe("install");
    await act(async () => $("apps-retry")!.click());
    expect(calls.turnOn).toBe(1);
  });

  it("adds a catalog entry, and checks a custom app's URL before sending anything", async () => {
    const added: Array<string> = [];
    await render(createElement(AddApps, { status: ON, onAdded: (name: string) => added.push(name) }));
    await act(async () => $("catalog-entry-add")!.click());
    expect(calls.catalog).toEqual(["cat_notion"]);
    expect(added).toEqual(["Notion"]);
    await act(async () => $("add-custom-app")!.click());
    await type("custom-app-name", "Wiki");
    await type("custom-app-url", "http://wiki.example.com/mcp");
    await act(async () => $("custom-app-submit")!.click());
    expect(calls.custom).toEqual([]);
    expect($("custom-app-field-error")?.textContent).toContain("https://");
    await type("custom-app-url", "https://wiki.example.com/mcp");
    await act(async () => $("custom-app-submit")!.click());
    expect(calls.custom).toEqual([["Wiki", "https://wiki.example.com/mcp"]]);
    expect($("custom-app-error")?.textContent).toContain("another name");
  });

  it("a held-back app says what to remove, and Check again asks the launcher", async () => {
    await render(createElement(HeldApps, { status: { ...ON, heldApps: [{ slug: "slack", appId: "app_x", name: "Team Chat", at: null }] } }));
    expect($("held-app")?.textContent).toContain("Remove “Team Chat” in the apps dashboard");
    expect($("held-app")?.textContent).toContain("no Bot gets slack");
    await act(async () => $("held-app-check")!.click());
    expect(calls.released).toEqual(["slack"]);
    expect($("held-app-error")?.textContent).toContain("still in Executor");
  });

  it("once apps are on, presets the catalog lists already aren't offered twice", async () => {
    await render(createElement(AddApps, { status: ON, onAdded: () => undefined }));
    expect([...document.querySelectorAll("[data-testid=mcp-preset]")].map((el) => el.getAttribute("data-preset"))).toEqual(["linear", "atlassian"]);
    // The dashboard-only apps are explained once, where a search for one finds nothing (calm-ui §1.7).
    expect($("no-preset-line")).toBeNull();
  });

  it("a search that finds no app says which apps are set up in the dashboard", async () => {
    await render(createElement(AddApps, { status: ON, onAdded: () => undefined, query: "gmail" }));
    expect($("no-preset-line")?.textContent).toContain("apps dashboard");
    expect(document.querySelectorAll("[data-testid=mcp-preset]").length).toBe(0);
  });

  it("a phone isn't offered Add an app, and asks the launcher nothing (review r-m10 finding 3)", async () => {
    device.phone = true;
    await render(createElement(AddApps, { status: ON, onAdded: () => undefined }));
    expect($("add-apps")).toBeNull();
    expect($("add-apps-phone")?.textContent).toBe("Add apps from your computer.");
    expect(calls.enabled.every((enabled) => !enabled)).toBe(true);
  });
});
