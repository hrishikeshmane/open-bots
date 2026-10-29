// @vitest-environment jsdom
/**
 * The owner row with an app a Bot uses signed out (shell design §2, review R4): the amber line shows
 * and opens Connect apps, the plug is named for it, the rail's avatar carries the dot; a phone's
 * token (it can't connect apps) shows none of it. The connector reads are stubbed; the line's
 * words are bot-kit's (`appsNeedingYou`, `appsNeedingYouLine`, tested there).
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const state = { phone: false, form: "open" as "open" | "rail", signedOut: true };
const ready = <A,>(value: A) => ({ status: "ready" as const, value, at: 0 });
const gmail = () => ({ id: "app_g", slug: "gmail", name: "Gmail", state: "connected", status: state.signedOut ? "signed_out" : "connected", requirements: [], accounts: [], tools: [], filtered: [], classes: {} });

vi.mock("../../lib/connectors", () => ({
  useExecutor: () => ready({ configured: true, reachable: true }),
  useConnectorCatalog: () => ready({ version: 1, configured: true, mode: "fake", apps: [gmail()] }),
  useConnectorsOverview: () => ready({ bots: [{ botId: "chief", allowlist: { version: 1, apps: [{ slug: "gmail", classes: ["read"] }] }, installed: true, snapshot: "s", installedAt: null, problem: null }] }),
}));
const opened: Array<unknown> = [];
vi.mock("../connectors/dialogStore", () => ({ openConnectApps: (view: unknown) => opened.push(view) }));
vi.mock("../../connection/control", async (importOriginal) => ({ ...(await importOriginal<object>()), useIsPhoneCredential: () => state.phone }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", sidebarForm: state.form }) }));
vi.mock("../connection/health", () => ({
  useActiveServer: () => ({ environment: { environmentId: "env", label: "my-laptop", httpBaseUrl: "http://127.0.0.1:4773" }, health: { state: "connected", label: "Connected" } }),
  shortHostLabel: (label: string) => label,
  hostInitials: () => "ML",
}));
vi.mock("../../lib/owner", () => ({ useOwnerName: () => ({ name: "Ada Lovelace", status: "ready" }), ownerDisplayName: (name: string | null) => name ?? "my-laptop", ownerInitials: () => "AL" }));
vi.mock("../settings/useRegistry", () => ({ useRegistry: () => null }));
vi.mock("../../connection/client", () => ({ t3: {} }));
vi.mock("../onboarding/useReadiness", () => ({ useReadiness: () => ({ report: { ready: true }, environment: null }) }));

const { AccountFooterRow } = await import("./AccountEntry");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  opened.length = 0;
  Object.assign(state, { phone: false, form: "open", signedOut: true });
});
async function render() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(AccountFooterRow)));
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
