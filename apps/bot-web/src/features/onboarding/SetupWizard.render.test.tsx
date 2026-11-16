// @vitest-environment jsdom
/**
 * Setup's sign-in step on a new install whose Bots aren't signed in to Claude: no terminal setup
 * line, the owner's own Claude Code sign-in in words, and "Sign in to Claude" where the desktop
 * app can open Terminal, the command to copy where it can't.
 */
import { normalizeBotsProviderInfo } from "@open-bots/bot-kit/control";
import { readinessReport, setupWizard, type ReadinessInput } from "@open-bots/bot-kit/readiness";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const botsStatus = { instanceId: "claude-bots", configured: true, enabled: true, authenticated: false, authStatus: "unauthenticated", installed: true, status: "ready", message: null, homePath: null } as const;
const info = normalizeBotsProviderInfo({ instanceId: "claude-bots", loginCommand: "claude", settingsPresent: true, sandbox: { available: true, missing: [], required: true, reported: true } });
const keysReadable = { id: "executor_keys_readable", level: "warn" as const, message: "/Users/dana/.openbots/executor/data/keys.json (API key and vault encryption key) is readable by this user." };
const input: ReadinessInput = {
  connection: { state: "connected", label: "Connected", detail: null, rawDetail: null, retryAt: null },
  serverLabel: "127.0.0.1:4773",
  serverVersion: null,
  versionSkew: null,
  providers: [],
  bots: botsStatus,
  control: { state: "ok", url: "http://127.0.0.1:4779", launcher: "0.0.1", t3Version: "0.0.46", info },
  botCount: 0,
  cli: "openbots",
  pairCommand: "openbots pair",
  // A new install's managed Executor: keys.json for the owner's user only, denied to Bots.
  executor: {
    state: "ok",
    status: {
      configured: true,
      mode: "managed",
      url: "http://127.0.0.1:4312",
      version: "2.0.0-beta.37",
      reachable: true,
      error: null,
      keyFile: { path: "/k", ok: true, problem: null },
      dataDir: "/d",
      protection: { ok: true, uncovered: [], settings: "present" },
      sidecar: { running: true, pid: 1, restarts: 0, log: "/l", keys: { storage: "file", problem: null } },
      findings: [keysReadable],
      problems: [],
    },
  },
};
const report = readinessReport(input);

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => botsStatus }));
vi.mock("../../connection/client", () => ({ t3: { bots: { providerStatusAtom: () => null } } }));
vi.mock("../../connection/control", () => ({ useLauncherControl: () => ({}) }));
vi.mock("./useReadiness", () => ({
  useReadiness: () => ({ report, probe: { state: "ok" }, health: { state: "connected" }, environment: { environmentId: "env", httpBaseUrl: "http://127.0.0.1:4773" } }),
}));
vi.mock("./ReadinessChecklist", () => ({ ActionButton: () => null }));
vi.mock("../connection/launcher", () => ({ recheck: vi.fn(async () => ({ ok: true })) }));
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ status: "ready", records: [] }) }));
vi.mock("../../lib/prefs", () => ({ writePrefs: () => undefined }));
vi.mock("../../lib/toast", () => ({ toast: () => undefined }));
vi.mock("../bots/OpenBotStarter", () => ({ useOpenBotStart: () => ({ due: false }) }));
vi.mock("../bots/FirstBotOffer", () => ({ FirstBotOffer: () => null }));
vi.mock("../connection/firstRun", () => ({ takeJustPaired: () => false }));
vi.mock("../home/useLandingBot", () => ({ useLandingBot: () => null }));
vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    useNavigate: () => () => undefined,
    Link: (props: { readonly to: string; readonly children?: unknown }) => createElement("a", { href: props.to }, props.children as never),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let cleanup: (() => Promise<void>) | null = null;
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
  delete (window as { openbotsDesktop?: unknown }).openbotsDesktop;
});

/** Setup as it opens in a browser, or in the desktop app with `bridge` as its preload. */
async function openSetup(bridge?: Record<string, unknown>): Promise<HTMLElement> {
  if (bridge) (window as { openbotsDesktop?: unknown }).openbotsDesktop = { version: 1, platform: "darwin", role: "main", ...bridge };
  vi.resetModules();
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SetupWizard } = await import("./SetupWizard");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await React.act(async () => root.render(React.createElement(SetupWizard)));
  await React.act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  cleanup = async () => {
    await React.act(async () => root.unmount());
    host.remove();
  };
  const wizard = document.querySelector<HTMLElement>("[data-testid=setup-wizard]");
  expect(wizard).not.toBeNull();
  return wizard!;
}

describe("setup's sign-in step", () => {
  it("opens on Sign Bots in", () => {
    expect(setupWizard(report).steps[setupWizard(report).current]?.id).toBe("sign-in");
  });

  it("says the Bots use the owner's own Claude Code sign-in, offers no terminal setup, and warns about no keys.json", async () => {
    const wizard = await openSetup();
    expect(wizard.getAttribute("data-step")).toBe("sign-in");
    const text = wizard.textContent ?? "";
    expect(text).toContain("Your Bots use your own Claude Code sign-in and provider, never its hooks, tools or other settings.");
    expect(text).not.toMatch(/of their own|never yours/);
    expect(text).not.toMatch(/openbots setup|in a terminal/);
    expect(wizard.querySelector("[data-testid=wizard-sign-in-alt]")).toBeNull();
    expect(wizard.querySelector("[data-testid=wizard-safety]")).toBeNull();
    expect(text).not.toContain("keys.json");
  });

  it("in a browser: the command to copy, no button that can't do anything", async () => {
    const wizard = await openSetup();
    expect(wizard.querySelector("[data-testid=claude-sign-in]")).toBeNull();
    expect(wizard.querySelector("[data-testid=wizard-check-bots-login]")?.textContent).toContain("claude");
  });

  it("in a desktop build from before the sign-in bridge: the command to copy", async () => {
    const wizard = await openSetup({});
    expect(wizard.querySelector("[data-testid=claude-sign-in]")).toBeNull();
  });

  it("in the desktop app: Sign in to Claude opens Terminal and says the page moves on by itself", async () => {
    const signInToClaude = vi.fn();
    const wizard = await openSetup({ signInToClaude });
    const button = wizard.querySelector<HTMLButtonElement>("[data-testid=claude-sign-in]");
    expect(button?.textContent).toBe("Sign in to Claude");
    const React = await import("react");
    await React.act(async () => button!.click());
    expect(signInToClaude).toHaveBeenCalledTimes(1);
    expect(wizard.querySelector("[data-testid=claude-sign-in-opened]")?.textContent).toBe("Terminal is open. Sign in there, and this page moves on by itself.");
  });
});
