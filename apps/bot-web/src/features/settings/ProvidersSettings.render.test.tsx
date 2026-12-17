// @vitest-environment jsdom
/**
 * Settings › Models and usage draws its settled picture first: the Claude row opens by itself only
 * when Claude really needs you, never from a state that is still on its way (the launcher's report,
 * the server's providers). An open row stays open, so one provisional "needs you" decided the page.
 * Not signed in, the Connect Claude card is the one way in; signed in with Claude.ai, the row has a
 * quiet Sign in again (focused where a refused turn's Sign in lands) that runs that card's sign-in.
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
/** The address: `?row=claude#usage` is where a refused turn's Sign in goes. */
const location: { hash: string; search: Record<string, unknown> } = { hash: "", search: {} };
const phone = { current: false };
/** What the last Connect Claude card was given. */
type CardProps = { readonly otherWayAtOnce?: boolean; readonly again?: { readonly tab: Window | null; readonly onDone: (signedIn: boolean) => void } };
const lastConnect: { current: CardProps | null } = { current: null };

vi.mock("@tanstack/react-router", () => ({ useLocation: (options?: { select?: (value: typeof location) => unknown }) => (options?.select ? options.select(location) : location), Link: () => null }));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => phone.current }));
vi.mock("../connection/ui", () => ({ PHONE_TAP: "" }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: (atom: () => unknown) => atom() }));
vi.mock("../../connection/client", () => ({ t3: { bots: { providerStatusAtom: () => () => state.bots, codexProviderStatusAtom: () => () => null } } }));
vi.mock("../account/PlanCard", () => ({ ProviderUsage: () => null }));
vi.mock("../account/usePlan", () => ({ usePlan: () => ({ meter: null }) }));
vi.mock("../connection/launcher", () => ({ launcherInfo: (probe: ControlProbe) => (probe.state === "ok" ? probe.info : null) }));
vi.mock("../onboarding/ConnectClaude", () => ({
  ConnectClaude: (props: CardProps) => ((lastConnect.current = props), createElement("div", { "data-testid": "connect-claude" })),
  openSignInTab: () => window.open("", "_blank"),
}));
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
  location.hash = "";
  location.search = {};
  phone.current = false;
  lastConnect.current = null;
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

describe("Settings › Models and usage: one way to sign in, and Sign in again", () => {
  it("not signed in: the Connect Claude card is the way in, without the Bots login check's terminal way under it", () => {
    state.bots = status({ authenticated: false, authStatus: "unauthenticated" });
    state.providers = SERVER_PROVIDERS;
    state.probe = answered();
    draw();
    expect(host.querySelector("[data-testid=provider-claude] [data-testid=connect-claude]")).not.toBeNull();
    expect(host.querySelector("[data-check=bots-login]")).toBeNull();
    expect(host.querySelector("[data-check=bots-instance]")).not.toBeNull();
    expect(lastConnect.current?.otherWayAtOnce).toBe(true);
  });

  it("signed in with Claude.ai: the chat's Sign in link opens the row with a quiet Sign in again, focused", () => {
    state.bots = status();
    state.probe = answered();
    location.search = { row: "claude" };
    location.hash = "usage";
    draw();
    expect(claudeOpen()).toBe("true");
    const again = host.querySelector<HTMLButtonElement>("[data-testid=provider-claude-sign-in-again]");
    expect(again).not.toBeNull();
    expect(document.activeElement).toBe(again);
    expect(host.querySelector("[data-testid=connect-claude]")).toBeNull();
  });

  it("Sign in again runs the card's sign-in in the row, in the tab its click opened, and says so when it is done", () => {
    const tab = {} as Window;
    const open = vi.spyOn(window, "open").mockReturnValue(tab);
    state.bots = status();
    state.probe = answered();
    location.search = { row: "claude" };
    draw();
    act(() => host.querySelector<HTMLButtonElement>("[data-testid=provider-claude-sign-in-again]")!.click());
    expect(open).toHaveBeenCalledTimes(1);
    expect(host.querySelector("[data-testid=provider-claude] [data-testid=connect-claude]")).not.toBeNull();
    expect(lastConnect.current?.again?.tab).toBe(tab);
    expect(host.querySelector("[data-testid=provider-claude-sign-in-again]")).toBeNull();
    act(() => lastConnect.current!.again!.onDone(true));
    expect(host.querySelector("[data-testid=connect-claude]")).toBeNull();
    expect(host.querySelector("[data-testid=provider-claude-signed-in-again]")?.textContent).toContain("Signed in again");
    open.mockRestore();
  });

  it("closing the row puts a sign-in-again card away: opened again, it shows Sign in again, not a sign-in started by itself", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    state.bots = status();
    state.probe = answered();
    location.search = { row: "claude" };
    draw();
    act(() => host.querySelector<HTMLButtonElement>("[data-testid=provider-claude-sign-in-again]")!.click());
    expect(host.querySelector("[data-testid=connect-claude]")).not.toBeNull();
    const toggle = () => act(() => host.querySelector<HTMLButtonElement>("[data-testid=provider-claude] button[aria-expanded]")!.click());
    toggle();
    expect(claudeOpen()).toBe("false");
    toggle();
    expect(host.querySelector("[data-testid=connect-claude]")).toBeNull();
    expect(host.querySelector("[data-testid=provider-claude-sign-in-again]")).not.toBeNull();
    open.mockRestore();
  });

  it("a sign-in Claude refused (the launcher remembers the turn) while the server still says signed in: the row says so, opens by itself, Sign in again is its way", () => {
    state.bots = status();
    state.probe = answered({ signInRefused: { at: "2026-12-17T20:01:04.601Z" } });
    draw();
    expect(claudeOpen()).toBe("true");
    const row = host.querySelector("[data-testid=provider-claude]")!;
    expect(row.textContent).toContain("Sign-in refused");
    expect(row.textContent).not.toContain("Signed in · Claude.ai");
    expect(row.textContent).toContain("Claude refused your Bots' sign-in.");
    expect(host.querySelector("[data-testid=provider-claude-sign-in-again]")).not.toBeNull();
    // The row says it: the Bots login check (its own Sign in again link) isn't repeated under it.
    expect(host.querySelector("[data-check=bots-login]")).toBeNull();
    // On a phone (no Sign in again there) the check stays, with its words.
    phone.current = true;
    draw();
    expect(host.querySelector("[data-testid=provider-claude-sign-in-again]")).toBeNull();
    expect(host.querySelector("[data-check=bots-login]")).not.toBeNull();
    // Cleared (a turn worked, or a new sign-in): signed in again, as before.
    phone.current = false;
    state.probe = answered();
    draw();
    expect(host.querySelector("[data-testid=provider-claude]")!.textContent).toContain("Signed in · Claude.ai");
    expect(host.textContent).toContain("If a Bot asks you to sign in again.");
  });

  it("no Sign in again for a sign-in that isn't Claude's own (Amazon Bedrock), on a phone, or without the launcher", () => {
    location.search = { row: "claude" };
    state.probe = answered();
    state.bots = status({ authType: "bedrock" });
    draw();
    expect(host.textContent).toContain("Amazon Bedrock");
    expect(host.querySelector("[data-testid=provider-claude-sign-in-again]")).toBeNull();
    state.bots = status();
    phone.current = true;
    draw();
    expect(host.querySelector("[data-testid=provider-claude-sign-in-again]")).toBeNull();
    phone.current = false;
    state.probe = checking;
    draw();
    expect(host.querySelector("[data-testid=provider-claude-sign-in-again]")).toBeNull();
  });
});
