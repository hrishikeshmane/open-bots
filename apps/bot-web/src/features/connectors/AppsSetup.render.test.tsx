// @vitest-environment jsdom
/**
 * Apps are on by default, with no command anywhere. While the launcher gets them ready, one quiet
 * progress line and no Turn on; apps the owner turned off get one line and Turn on; a computer that
 * can't run apps gets "Use another computer", whose dialog checks
 * user@host and says it's coming soon; a held-back app says what to remove. (The grid, its cards and
 * adding apps: AppsDialog.render.test.tsx.)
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

const { AppsSetupLine, HeldApps } = await import("./AppsSetup");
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
  it("while the launcher gets apps ready: one quiet line with its progress, and no Turn on", async () => {
    await render(createElement(AppsSetupLine, { status: { ...OFF, turnOn: { state: "starting", error: null, at: null, progress: 40 } } }));
    expect($("apps-setting-up")?.textContent?.trim()).toBe("Getting apps ready… 40%");
    expect($("apps-setting-up")?.getAttribute("data-progress")).toBe("40");
    expect($("apps-off")).toBeNull();
    expect($("apps-turn-on")).toBeNull();
    expect($("use-another-computer")).toBeNull();
  });

  it("before the download says how far it is: Getting apps ready…", async () => {
    await render(createElement(AppsSetupLine, { status: { ...OFF, turnOn: { state: "starting", error: null, at: null, progress: 0 } } }));
    expect($("apps-setting-up")?.textContent?.trim()).toBe("Getting apps ready…");
  });

  it("not set up and never turned off shows no gate", async () => {
    await render(createElement(AppsSetupLine, { status: OFF }));
    expect(document.body.textContent).toBe("");
  });

  it("apps the owner turned off: one line and Turn on, the way back", async () => {
    await render(createElement(AppsSetupLine, { status: { ...OFF, off: true } }));
    expect($("apps-off")?.textContent).toContain("Apps are off.");
    await act(async () => $("apps-turn-on")!.click());
    expect(calls.turnOn).toBe(1);
  });

  it("turned off on a computer that can't run apps says the computer, not Turn on", async () => {
    await render(createElement(AppsSetupLine, { status: { ...OLD, off: true } }));
    expect($("apps-turn-on")).toBeNull();
    expect($("apps-elsewhere")?.getAttribute("data-kind")).toBe("host");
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

  it("another program on the apps' port: one line naming it in its tooltip, and Try again, not another computer", async () => {
    const error = "port 4312 on this computer is in use by another program (pid 4242, python3)";
    await render(createElement(AppsSetupLine, { status: { ...OFF, configured: true, mode: "managed", turnOn: { state: "failed", error, at: null, reason: "port" } } }));
    expect($("apps-port")?.textContent).toContain("Apps can't start: another program on this computer is using their port.");
    expect($("apps-port")?.querySelector("p")?.getAttribute("title")).toBe(error);
    expect($("use-another-computer")).toBeNull();
    await act(async () => $("apps-retry")!.click());
    expect(calls.turnOn).toBe(1);
  });

  it("a held-back app says what to remove, and Check again asks the launcher", async () => {
    await render(createElement(HeldApps, { status: { ...ON, heldApps: [{ slug: "slack", appId: "app_x", name: "Team Chat", at: null }] } }));
    expect($("held-app")?.textContent).toContain("Remove “Team Chat” from your apps");
    expect($("held-app")?.textContent).toContain("no Bot gets slack");
    await act(async () => $("held-app-check")!.click());
    expect(calls.released).toEqual(["slack"]);
    expect($("held-app-error")?.textContent).toContain("still in Executor");
  });

});
