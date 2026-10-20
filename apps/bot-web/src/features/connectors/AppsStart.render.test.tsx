// @vitest-environment jsdom
/**
 * Apps from nothing (v0.4 M10): the empty state says what apps are, the three steps and the
 * safety line, Turn on apps runs (a phone is told to use the computer), and a custom app's URL is
 * checked before anything is sent.
 */
import { appsSetupSteps } from "@open-bots/bot-kit/connectors";
import type { ExecutorStatus } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const calls = { enabled: [] as Array<boolean>, released: [] as Array<string>, turnOn: 0, custom: [] as Array<[string, string]>, catalog: [] as Array<string>, refreshed: 0 };
const device = { phone: false };
const available = { entries: [{ id: "cat_notion", package: "@c/notion", name: "Notion", description: "Pages", category: null, auth: [{ kind: "secrets", label: null }], added: false }] };

vi.mock("../../lib/connectors", () => ({
  turnOnApps: async () => {
    calls.turnOn += 1;
    return { ok: false, error: "npx could not fetch executor", status: 0 };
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
    return { ok: false, error: "x", status: 409, code: "name_taken" };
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
vi.mock("../../connection/launcherCli", () => ({ launcherCli: () => ({ cli: "openbots" }) }));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => device.phone }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, Link: (props: { readonly children?: unknown }) => createElement("a", {}, props.children as never) };
});

const { AddApps, AppsStart, HeldApps } = await import("./AppsStart");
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
  calls.enabled = [];
  calls.custom = [];
  calls.catalog = [];
  device.phone = false;
});
const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const start = () => createElement(AppsStart, { status: OFF, ...appsSetupSteps({ status: OFF, apps: null, overview: null }) });

describe("Connect apps from nothing", () => {
  it("says what apps are, the three steps (turn on first), the safety line and the Codex limit", async () => {
    await render(start());
    expect([...document.querySelectorAll("[data-testid=apps-step]")].map((step) => step.getAttribute("data-step"))).toEqual(["turn-on", "connect", "grant"]);
    expect(document.querySelector("[data-step=turn-on]")?.getAttribute("data-current")).toBe("true");
    expect($("apps-safety")?.textContent).toBe("Reads run. Writes, sends and deletes ask you first. Move money is off.");
    expect($("apps-codex-note")?.textContent).toContain("Codex Bots can't use apps yet");
    expect(document.body.textContent).not.toMatch(/\bT3\b|thread/);
  });

  it("on a computer that can't run Executor: no steps, the command for one run elsewhere, and Check again (QA MVP)", async () => {
    const old: ExecutorStatus = { ...OFF, hostProblem: "Connected apps need a newer system (glibc 2.35+); this machine has glibc 2.26" };
    await render(createElement(AppsStart, { status: old, ...appsSetupSteps({ status: old, apps: null, overview: null }) }));
    expect($("apps-steps")).toBeNull();
    expect($("turn-on-apps-unsupported")?.textContent).toContain("glibc 2.26");
    expect($("command-line")?.textContent).toContain("openbots executor setup --external");
    await act(async () => $("apps-check-again")!.click());
    expect(calls.refreshed).toBe(1);
  });

  it("Turn on apps runs and says why it failed; a phone gets no button", async () => {
    await render(start());
    await act(async () => $("turn-on-apps")!.click());
    expect(calls.turnOn).toBe(1);
    expect($("turn-on-apps-error")?.textContent).toContain("npx could not fetch executor");
    await act(async () => root?.unmount());
    device.phone = true;
    await render(start());
    expect($("turn-on-apps")).toBeNull();
    expect($("turn-on-apps-phone")?.textContent).toBe("Turn on apps from your computer.");
  });

  it("adds a catalog entry, and checks a custom app's URL before sending anything", async () => {
    const added: Array<string> = [];
    await render(createElement(AddApps, { status: ON, onAdded: (name: string) => added.push(name) }));
    await act(async () => $("catalog-entry-add")!.click());
    expect(calls.catalog).toEqual(["cat_notion"]);
    expect(added).toEqual(["Notion"]);
    await act(async () => $("add-custom-app")!.click());
    const type = (testId: string, value: string) =>
      act(async () => {
        const input = $(testId) as HTMLInputElement;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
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
    expect($("held-app")?.textContent).toContain("Remove “Team Chat” in Executor");
    expect($("held-app")?.textContent).toContain("no Bot gets slack");
    await act(async () => $("held-app-check")!.click());
    expect(calls.released).toEqual(["slack"]);
    expect($("held-app-error")?.textContent).toContain("still in Executor");
  });

  it("presets are one tap: they fill the form, and Add still sends only what the form holds (review r-m10 finding 2)", async () => {
    await render(createElement(AddApps, { status: ON, onAdded: () => undefined }));
    // Notion is in the (mocked) catalog already: not offered twice.
    expect([...document.querySelectorAll("[data-testid=mcp-preset]")].map((el) => el.getAttribute("data-preset"))).toEqual(["linear", "atlassian"]);
    await act(async () => document.querySelector<HTMLElement>("[data-preset=linear] [data-testid=mcp-preset-add]")!.click());
    expect(($("custom-app-name") as HTMLInputElement).value).toBe("Linear");
    expect(($("custom-app-url") as HTMLInputElement).value).toBe("https://mcp.linear.app/mcp");
    await act(async () => $("custom-app-submit")!.click());
    expect(calls.custom).toEqual([["Linear", "https://mcp.linear.app/mcp"]]);
    // The Executor-only apps are explained once, where a search for one finds nothing (calm-ui §1.7).
    expect($("no-preset-line")).toBeNull();
  });

  it("a search that finds no app says which apps are set up in Executor", async () => {
    await render(createElement(AddApps, { status: ON, onAdded: () => undefined, query: "gmail" }));
    expect($("no-preset-line")?.textContent).toContain("Open Executor");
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
