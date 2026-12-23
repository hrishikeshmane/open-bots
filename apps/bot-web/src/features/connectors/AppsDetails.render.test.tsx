// @vitest-environment jsdom
/**
 * Bot settings › Apps before the Bot has any app (QA Q-27c): the row shows the apps icon (not a
 * letter tile) and the apps this Bot's template suggests, a plain line only when it has none.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const bot = { spec: { requiredConnectors: [] as Array<{ app: string; classes: Array<string>; reason: string }> } };
vi.mock("../../lib/connectors", () => ({
  useExecutor: () => ({ status: "ready", value: { configured: true, reachable: true }, at: 0 }),
  useBotConnectors: () => ({ status: "ready", value: { allowlist: null }, at: 0 }),
  useConnectorCatalog: () => ({ status: "ready", value: { apps: [{ slug: "google_calendar", name: "Google Calendar", icons: [] }] }, at: 0 }),
  useBotAudit: () => ({ status: "ready", value: { entries: [] }, at: 0 }),
  useConnectorsOverview: () => ({ status: "ready", value: { bots: [], policy: null }, at: 0 }),
}));
vi.mock("../../lib/connectors/icons", () => ({ useAppIconSrc: () => null }));
vi.mock("../../lib/bots", () => ({ useBotRecord: () => ({ directory: { status: "ready", environmentId: "env" }, record: { spec: bot.spec, state: { providerInstanceId: "fake" } } }) }));
vi.mock("../../connection/hooks", () => ({ useServerInfo: () => ({ providers: [{ instanceId: "fake", driver: "claudeAgent" }] }) }));
const CONTROL = { environmentId: "env", url: "http://127.0.0.1:4779", token: "tok", device: false };
vi.mock("../../connection/control", () => ({ useLauncherControl: () => CONTROL }));
vi.mock("../../connection/runtimeConfig", () => ({ runtimeConfig: () => ({ allowAnyBotProvider: true }) }));
vi.mock("../details/fold", () => ({ useDetailsAttention: () => undefined }));
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, Link: (props: { readonly children?: unknown; readonly "data-testid"?: string }) => createElement("a", { "data-testid": props["data-testid"] }, props.children as never) };
});

const { AppsDetails } = await import("./AppsDetails");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});
async function render() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(AppsDetails, { selection: { kind: "bot", slug: "chief" } as never })));
  return document.querySelector<HTMLElement>('[data-testid="apps-details-empty"]')!;
}

describe("a Bot's Apps with no app yet", () => {
  it("suggests the apps its template works best with, under the apps icon", async () => {
    bot.spec.requiredConnectors = [
      { app: "gmail", classes: ["read"], reason: "" },
      { app: "google_calendar", classes: ["read"], reason: "" },
      { app: "slack", classes: ["read"], reason: "" },
    ];
    let row = await render();
    expect(row.textContent).toContain("Give it Gmail, Google Calendar, Slack");
    await act(async () => root?.unmount());
    // Not in the catalog yet: named as its template names it ("Google Calendar", not "Calendar").
    bot.spec.requiredConnectors = [
      { app: "gmail", classes: ["read"], reason: "" },
      { app: "google-calendar", classes: ["read"], reason: "" },
      { app: "slack", classes: ["read"], reason: "" },
    ];
    row = await render();
    expect(row.textContent).toContain("Give it Gmail, Google Calendar, Slack");
    expect(row.querySelector("[data-icon]")).toBeNull();
    expect(row.querySelector("svg")).not.toBeNull();
  });

  it("says it plainly for a Bot that suggests none", async () => {
    bot.spec.requiredConnectors = [];
    const row = await render();
    expect(row.textContent).toContain("Give it the apps it needs");
    expect(row.textContent).not.toContain("Notion");
  });
});
