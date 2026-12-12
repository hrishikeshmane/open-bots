// @vitest-environment jsdom
/**
 * Which failed app calls get a card under them (QA Q-27a): one that needs a sign-in (again), and
 * also one whose app this install doesn't have or whose apps aren't running, so the Bot's
 * "Reconnect it" is never a dead end. Not one whose app works (it failed for another reason).
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const facts = {
  executor: { configured: true, reachable: true } as Record<string, unknown>,
  apps: [] as Array<Record<string, unknown>>,
  allowlist: null as unknown,
};
vi.mock("../../lib/connectors", () => ({
  useExecutor: () => ({ status: "ready", value: facts.executor, at: 0 }),
  useConnectorCatalog: () => ({ status: "ready", value: { apps: facts.apps }, at: 0 }),
  useBotConnectors: () => ({ status: "ready", value: { allowlist: facts.allowlist }, at: 0 }),
  useConnectorsOverview: () => ({ status: "ready", value: { bots: [], policy: null }, at: 0 }),
}));
vi.mock("../../connection/hooks", () => ({ useServerInfo: () => ({ providers: [{ instanceId: "fake", driver: "acpRegistry" }] }) }));
vi.mock("../../connection/runtimeConfig", () => ({ runtimeConfig: () => ({ allowAnyBotProvider: true }) }));

const { useAppChat } = await import("./appChat");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});
async function context() {
  let seen: ReturnType<typeof useAppChat> = null;
  function Probe() {
    seen = useAppChat({ slug: "scout", botName: "Scout", environmentId: "env" as never, record: { spec: null, state: { providerInstanceId: "fake", trust: { origin: "created" } }, project: null, homeThread: null } as never, send: async () => true });
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(Probe)));
  return seen!;
}
const slack = (extra: Record<string, unknown>) => ({ id: "app_slack", slug: "slack", name: "Slack", state: "connected", status: "connected", icons: [], requirements: [], accounts: [], tools: [], filtered: [], classes: {}, ...extra });

describe("a failed app call's card", () => {
  it("shows for an app this install doesn't have, so Open Connect apps is there", async () => {
    facts.executor = { configured: true, reachable: true };
    facts.apps = [];
    expect((await context()).needsAttention("slack")).toBe(true);
  });

  it("shows while apps aren't running (Start apps)", async () => {
    facts.executor = { configured: false, reachable: false };
    expect((await context()).needsAttention("slack")).toBe(true);
  });

  it("does not show for an app that works: the call failed for another reason", async () => {
    facts.executor = { configured: true, reachable: true };
    facts.apps = [slack({})];
    facts.allowlist = { version: 1, apps: [{ slug: "slack", classes: ["read"] }] };
    expect((await context()).needsAttention("slack")).toBe(false);
  });
});
