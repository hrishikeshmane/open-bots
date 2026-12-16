// @vitest-environment jsdom
/**
 * Settings › Models and usage draws its settled picture first: the Claude row opens by itself only
 * when Claude really needs you, never from a state that is still on its way (the launcher's report,
 * the server's providers). An open row stays open, so one provisional "needs you" decided the page.
 */
import { readinessReport, type ControlProbe, type ReadinessInput } from "@open-bots/bot-kit/readiness";
import { normalizeBotsProviderInfo } from "@open-bots/bot-kit/control";
import type { BotsProviderStatus, ProviderView } from "@open-bots/t3-adapter/types";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const status = (overrides: Partial<BotsProviderStatus> = {}): BotsProviderStatus => ({
  instanceId: "claude-bots",
  configured: true,
  enabled: true,
  authenticated: true,
  authStatus: "authenticated",
  authType: "max",
  authLabel: null,
  installed: true,
  status: "ready",
  message: null,
  homePath: null,
  ...overrides,
});
const info = (overrides: Record<string, unknown> = {}) =>
  normalizeBotsProviderInfo({
    instanceId: "claude-bots",
    configDir: "/srv/bots/claude-bots",
    settingsPresent: true,
    loginCommand: "claude",
    options: { version: 1, sandbox: "required", userMcpServers: [] },
    sandbox: { available: true, missing: [], required: true },
    mcpServers: { allowed: [], denied: [], removedLastEnsure: [], configuredElsewhere: [], widening: [], unexpected: [], unsafeNames: [] },
    unvalidatedSettingsKeys: [],
    problems: [],
    droppedSettings: [],
    ...overrides,
  });
const checking: ControlProbe = { state: "checking", url: "http://127.0.0.1:4779" };
const answered = (overrides: Record<string, unknown> = {}): ControlProbe => ({ state: "ok", url: "http://127.0.0.1:4779", launcher: "0.0.1", t3Version: null, info: info(overrides) });
const SERVER_PROVIDERS: ReadonlyArray<ProviderView> = [{ instanceId: "claude-bots", driver: "claudeAgent", displayName: null, enabled: true, installed: true, status: "ready", authStatus: "authenticated", authLabel: null, authType: "max", message: null, homePath: null, models: [], imageAttachments: true }];

/** What the page reads now; each step of a test moves it on and renders again. */
const state: { probe: ControlProbe; bots: BotsProviderStatus; providers: ReadinessInput["providers"] } = { probe: checking, bots: status(), providers: SERVER_PROVIDERS };

vi.mock("@tanstack/react-router", () => ({ useLocation: () => "", Link: () => null }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: (atom: () => unknown) => atom() }));
vi.mock("../../connection/client", () => ({ t3: { bots: { providerStatusAtom: () => () => state.bots, codexProviderStatusAtom: () => () => null } } }));
vi.mock("../account/PlanCard", () => ({ ProviderUsage: () => null }));
vi.mock("../account/usePlan", () => ({ usePlan: () => ({ meter: null }) }));
vi.mock("../connection/launcher", () => ({ launcherInfo: (probe: ControlProbe) => (probe.state === "ok" ? probe.info : null) }));
vi.mock("../onboarding/ConnectClaude", () => ({ ConnectClaude: () => createElement("div", { "data-testid": "connect-claude" }) }));
vi.mock("../onboarding/ReadinessChecklist", () => ({ ActionButton: () => null, CheckRow: (props: { item: { id: string } }) => createElement("li", { "data-check": props.item.id }) }));
vi.mock("../onboarding/useReadiness", () => ({
  useReadiness: () => ({
    probe: state.probe,
    environment: { environmentId: "env-1", httpBaseUrl: "http://127.0.0.1:4773" },
    report: readinessReport({
      connection: { state: "connected", label: "Connected", detail: null, rawDetail: null, retryAt: null },
      serverLabel: null,
      serverVersion: null,
      versionSkew: null,
      providers: state.providers,
      bots: state.bots,
      control: state.probe,
      botCount: 1,
      cli: "openbots",
      pairCommand: "openbots pair",
    }),
  }),
}));

const { ProvidersSettings } = await import("./ProvidersSettings");

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const draw = () => act(() => root.render(createElement(ProvidersSettings)));
const claudeOpen = () => host.querySelector("[data-testid=provider-claude]")?.getAttribute("data-open");
const fresh = { configured: false, enabled: false, authenticated: false, authStatus: null } as const;

describe("Settings › Models and usage: the Claude row's first paint", () => {
  it("stays shut while the launcher's report is coming, when that report says Claude is off on purpose", () => {
    state.bots = status({ ...fresh });
    state.providers = SERVER_PROVIDERS;
    state.probe = checking;
    draw();
    expect(claudeOpen()).toBe("false");
    // A dev launcher without --with-claude: off on purpose, nothing needs you.
    state.probe = answered({ devWithClaude: false });
    draw();
    expect(claudeOpen()).toBe("false");
    expect(host.textContent).toContain("Off");
  });

  it("stays shut while the server hasn't said its providers, when Claude turns out signed in", () => {
    state.bots = status({ ...fresh });
    state.providers = null;
    state.probe = answered();
    draw();
    expect(claudeOpen()).toBe("false");
    state.bots = status();
    state.providers = SERVER_PROVIDERS;
    draw();
    expect(claudeOpen()).toBe("false");
    expect(host.textContent).toContain("Signed in");
  });

  it("still opens by itself once it is known that Claude needs you", () => {
    state.bots = status({ ...fresh });
    state.providers = SERVER_PROVIDERS;
    state.probe = checking;
    draw();
    state.probe = answered();
    draw();
    expect(claudeOpen()).toBe("true");
    expect(host.querySelector("[data-check=bots-instance]")).not.toBeNull();
  });
});
