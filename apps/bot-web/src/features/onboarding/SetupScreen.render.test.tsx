// @vitest-environment jsdom
/**
 * The one setup screen on a new install: only Connect Claude while Claude blocks, one primary
 * action at a time, the download's real progress, the sign-in page with its code field, a failure
 * in one sentence with Try again, and no plumbing words anywhere.
 */
import { LOCKED_DOWN_HINT } from "@open-bots/bot-kit/bots";
import { normalizeBotsProviderInfo, normalizeClaudeSetup, normalizeCodexBotsInfo } from "@open-bots/bot-kit/control";
import { readinessReport, type ReadinessInput } from "@open-bots/bot-kit/readiness";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { SetupScreen } from "./SetupScreen";

const status = { current: { instanceId: "claude-bots", configured: true, enabled: true, authenticated: false, authStatus: "unauthenticated", installed: true, status: "ready", message: null, homePath: null } as Record<string, unknown> };
const launcher = { current: normalizeClaudeSetup({ installed: true }) };
const codex = { current: null as null | { state: "ok"; info: { codex: { path: string } | null; loginCommand: string; sharedSignIn?: boolean } } };
const calls: Array<string> = [];
const READY = normalizeBotsProviderInfo({ instanceId: "claude-bots", loginCommand: "claude", settingsPresent: true, sandbox: { available: true, missing: [], required: true, reported: true } });
let info = READY;
/** What the launcher's probe says; null: answering, with `info`. */
let controlProbe: ReadinessInput["control"] | null = null;
/** The server's word on the Codex Bots' login; null: not told. */
let codexAuth: "authenticated" | "unauthenticated" | null = null;
const input = (): ReadinessInput => ({
  ...(codexAuth === null ? {} : { codexBots: { connected: true, status: { ...status.current, instanceId: "codex-bots", enabled: true, authenticated: codexAuth === "authenticated", authStatus: codexAuth, homePath: null } as never, probe: { state: "ok", info: normalizeCodexBotsInfo({ configPresent: true, ...codex.current?.info }) } } }),
  connection: { state: "connected", label: "Connected", detail: null, rawDetail: null, retryAt: null },
  serverLabel: "127.0.0.1:4773",
  serverVersion: null,
  versionSkew: null,
  providers: [],
  bots: status.current as never,
  control: controlProbe ?? { state: "ok", url: "http://127.0.0.1:4779", launcher: "0.0.1", t3Version: "0.0.46", info },
  botCount: 0,
  cli: "openbots",
  pairCommand: "openbots pair",
});

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => status.current }));
vi.mock("../../connection/client", () => ({ t3: { bots: { providerStatusAtom: () => null } } }));
const control = {};
vi.mock("../../connection/control", () => ({
  // No launcher sign-in in this browser while its probe says "missing" (paired by a code).
  useLauncherControl: () => (controlProbe?.state === "missing" ? null : control),
  launcherControlClient: () => ({
    claudeSetup: {
      get: async () => ({ ok: true, value: launcher.current }),
      install: async () => (calls.push("install"), { ok: true, value: launcher.current }),
      signIn: async () => (calls.push("sign-in"), { ok: true, value: launcher.current }),
      code: async (code: string) => (calls.push(`code:${code}`), { ok: true, value: launcher.current }),
      cancel: async () => (calls.push("cancel"), { ok: true, value: launcher.current }),
    },
  }),
}));
vi.mock("./useReadiness", () => ({
  useReadiness: () => ({ report: readinessReport(input()), probe: controlProbe?.state === "missing" ? { state: "missing" } : { state: "ok", info }, codexProbe: codex.current ?? { state: "missing" }, health: { state: "connected" }, environment: { environmentId: "env", httpBaseUrl: "http://127.0.0.1:4773" } }),
}));
vi.mock("./ReadinessChecklist", () => ({ ActionButton: () => null }));
vi.mock("../connection/launcher", () => ({ recheck: vi.fn(async () => ({ ok: true })), setUpBots: vi.fn(async () => ({ ok: true })) }));
const directoryRecords = vi.hoisted(() => ({ current: [] as Array<{ slug: string; project: object | null; state: { primary?: boolean } | null; homeThread: { createdAt: string; updatedAt: string; latestRunCompletedAt: string | null; latestRunStartedAt: string | null; latestUserMessageAt: string | null } | null }> }));
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ status: "ready", records: directoryRecords.current }), primarySlugOf: (records: ReadonlyArray<{ slug: string; state: { primary?: boolean } | null }>) => records.find((record) => record.state?.primary === true)?.slug ?? null }));
vi.mock("../../lib/prefs", () => ({ writePrefs: () => undefined }));
vi.mock("../../lib/toast", () => ({ toast: () => undefined }));
vi.mock("../bots/OpenBotStarter", () => ({ useOpenBotStart: () => ({ due: false }) }));
vi.mock("../bots/FirstBotOffer", () => ({ FirstBotOffer: () => null }));
vi.mock("../connection/firstRun", () => ({ takeJustPaired: () => false }));
vi.mock("../home/useLandingBot", () => ({ useLandingBot: () => null }));
const panelRequests = vi.hoisted(() => [] as Array<unknown>);
vi.mock("../details/panelNav", () => ({ requestPanelPlace: (place: unknown) => void panelRequests.push(place) }));
vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    useNavigate: () => async (to: unknown) => void panelRequests.push({ navigate: to }),
    // An anchor with every prop the caller gave it (a Button renders through it: its data-slot and classes).
    Link: ({ to, hash: _hash, children, ...rest }: { readonly to: string; readonly hash?: string; readonly children?: unknown } & Record<string, unknown>) => createElement("a", { href: to, ...rest }, children as never),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The screen is loaded once, with the file (a fresh import per test re-evaluated its whole graph
// inside each test's time, past the limit on a loaded machine), and its clocks are fake: the card's
// polls and waits run only when a test moves time on, never because the machine was slow.
let cleanup: (() => Promise<void>) | null = null;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
  vi.useRealTimers();
  calls.length = 0;
  codex.current = null;
  codexAuth = null;
  info = READY;
  controlProbe = null;
});

async function openSetup(): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  await act(async () => root.render(createElement(SetupScreen)));
  // The launcher's answer (a resolved promise) and the renders it causes; no poll comes due.
  await act(async () => vi.advanceTimersByTimeAsync(0));
  const screen = host.querySelector<HTMLElement>("[data-testid=setup-wizard]");
  expect(screen).not.toBeNull();
  return screen!;
}

const PLUMBING = /instance|provider|config dir|sandbox|probe|executor|\bT3\b|claude-bots/i;
const buttons = (screen: HTMLElement) => [...screen.querySelectorAll("button, a[data-slot=button]")].map((button) => button.textContent?.trim());

describe("the one setup screen", () => {
  it("signed out: one card, Connect Claude, in plain words", async () => {
    status.current = { ...status.current, installed: true, authenticated: false };
    launcher.current = normalizeClaudeSetup({ installed: true });
    const screen = await openSetup();
    expect(screen.getAttribute("data-step")).toBe("claude");
    expect(screen.querySelector("[data-testid=connect-claude]")?.getAttribute("data-step")).toBe("start");
    expect(screen.textContent).toContain("You'll sign in to your Claude account in your browser.");
    expect(screen.textContent).not.toMatch(PLUMBING);
    expect(buttons(screen).filter((text) => text === "Connect Claude")).toHaveLength(1);
    expect(screen.querySelector("[data-testid^=wizard-check-]")).toBeNull();
  });

  it("no Claude Code: the same card says OpenBots gets it; the click installs", async () => {
    status.current = { ...status.current, installed: false };
    launcher.current = normalizeClaudeSetup({ installed: false });
    const screen = await openSetup();
    expect(screen.textContent).toContain("OpenBots gets Claude Code for your Bots, then you sign in.");
    await act(async () => screen.querySelector<HTMLButtonElement>("[data-testid=connect-claude-start]")!.click());
    expect(calls).toEqual(["install"]);
  });

  it("Bots turned off, Claude Code signed in: the card turns them on and never says it fetches Claude Code", async () => {
    const before = status.current;
    onTestFinished(() => void (status.current = before));
    status.current = { ...status.current, enabled: false, installed: true, authenticated: true, authStatus: "authenticated" };
    launcher.current = normalizeClaudeSetup({ installed: true });
    const screen = await openSetup();
    expect(screen.querySelector("[data-testid=connect-claude]")?.getAttribute("data-step")).toBe("start");
    expect(screen.textContent).toContain("OpenBots sets your Bots up, and gets Claude Code if this computer has none.");
    expect(screen.textContent).not.toContain("OpenBots gets Claude Code for your Bots, then you sign in.");
  });

  it("no Claude Code but Codex here: one quiet line says Codex works too, its steps one tap away (onboarding-2)", async () => {
    status.current = { ...status.current, installed: false };
    launcher.current = normalizeClaudeSetup({ installed: false });
    codex.current = { state: "ok", info: { codex: { path: "/usr/bin/codex" }, loginCommand: "CODEX_HOME=~/.openbots/codex-bots codex login" } };
    const screen = await openSetup();
    expect(buttons(screen).filter((text) => text === "Connect Claude")).toHaveLength(1);
    expect(screen.querySelector("[data-testid=setup-codex-steps]")).toBeNull();
    await act(async () => screen.querySelector<HTMLButtonElement>("[data-testid=setup-codex-toggle]")!.click());
    expect(screen.querySelector("[data-testid=setup-codex-steps]")?.textContent).toContain("CODEX_HOME=~/.openbots/codex-bots codex login");
    expect(screen.querySelector("[data-testid=setup-codex-steps]")?.textContent).toContain("Start blank");
  });

  it("Codex here and signed in already: no sign-in step, only how to make the Bot", async () => {
    status.current = { ...status.current, installed: false };
    launcher.current = normalizeClaudeSetup({ installed: false });
    codex.current = { state: "ok", info: { codex: { path: "/usr/bin/codex" }, loginCommand: "codex login", sharedSignIn: true } };
    const screen = await openSetup();
    await act(async () => screen.querySelector<HTMLButtonElement>("[data-testid=setup-codex-toggle]")!.click());
    const steps = screen.querySelector("[data-testid=setup-codex-steps]")?.textContent;
    expect(steps).toContain("Codex is signed in, and your Bots can use that.");
    expect(steps).toContain("Start blank");
    expect(steps).not.toContain("codex login");
  });

  it.each([
    ["the Bots' own sign-in works", false, "authenticated", false],
    ["the person's own is shared and refused", true, "unauthenticated", true],
  ] as const)("Codex here, %s: the sign-in step shows only when it is needed", async (_name, sharedSignIn, auth, step) => {
    status.current = { ...status.current, installed: false };
    launcher.current = normalizeClaudeSetup({ installed: false });
    codex.current = { state: "ok", info: { codex: { path: "/usr/bin/codex" }, loginCommand: "codex login", sharedSignIn } };
    codexAuth = auth;
    const screen = await openSetup();
    await act(async () => screen.querySelector<HTMLButtonElement>("[data-testid=setup-codex-toggle]")!.click());
    expect(screen.querySelector("[data-testid=setup-codex-steps]")?.textContent?.includes("codex login")).toBe(step);
  });

  it("no Codex: no Codex line", async () => {
    status.current = { ...status.current, installed: false };
    launcher.current = normalizeClaudeSetup({ installed: false });
    const screen = await openSetup();
    expect(screen.querySelector("[data-testid=setup-codex]")).toBeNull();
  });

  it("sandbox tools missing: the command, and the guide one tap away for a computer where they can't run (onboarding-2)", async () => {
    const before = status.current;
    status.current = { ...status.current, installed: true, authenticated: true, authStatus: "authenticated" };
    onTestFinished(() => void (status.current = before));
    info = normalizeBotsProviderInfo({ instanceId: "claude-bots", loginCommand: "claude", settingsPresent: true, sandbox: { available: false, missing: ["bwrap", "socat"], required: true, reported: true } });
    const screen = await openSetup();
    expect(screen.getAttribute("data-step")).toBe("fix");
    expect(screen.querySelector("[data-testid=setup-fix]")?.textContent).toContain("openbots tools install");
    // The line is narrower than its title: its box is centred under it, not only the words in it.
    expect(screen.querySelector("[data-testid=setup-fix] h1")?.parentElement?.className).toContain("justify-items-center");
    const guide = screen.querySelector<HTMLAnchorElement>("[data-testid=setup-fix-guide]");
    expect(guide?.href).toMatch(/^https:\/\/github\.com\/.+\/docs\/guide\/sandbox-without-root\.md$/);
  });

  it("a check of the sandbox that ran out of time: says that and to run setup again, never that a tool is missing", async () => {
    const before = status.current;
    status.current = { ...status.current, installed: true, authenticated: true, authStatus: "authenticated" };
    onTestFinished(() => void (status.current = before));
    info = normalizeBotsProviderInfo({ instanceId: "claude-bots", loginCommand: "claude", settingsPresent: true, sandbox: { available: false, missing: ["bwrap", "socat"], required: true, reported: true, timedOut: true } });
    const screen = await openSetup();
    expect(screen.getAttribute("data-step")).toBe("fix");
    expect(screen.querySelector("#setup-fix-title")?.textContent).toBe("Your Bots' commands weren't checked in time");
    const fix = screen.querySelector("[data-testid=setup-fix]")?.textContent ?? "";
    expect(fix).toContain("openbots setup");
    expect(fix).not.toMatch(/missing|tools install|bwrap|socat/);
    // No guide for tools that can't run here: nothing says they can't.
    expect(screen.querySelector("[data-testid=setup-fix-guide]")).toBeNull();
  });

  it("a folder too deep for the sandbox: says to give OpenBots a shorter one, never that a tool is missing or to install it", async () => {
    const before = status.current;
    status.current = { ...status.current, installed: true, authenticated: true, authStatus: "authenticated" };
    onTestFinished(() => void (status.current = before));
    const tooLong = "the Bots' temp folder /home/someone-with-a-long-name/state/bot-tmp is too long for the sandbox's sockets (74 bytes, at most 72): give OpenBots a shorter folder (OPEN_BOTS_HOME)";
    info = normalizeBotsProviderInfo({ instanceId: "claude-bots", loginCommand: "claude", settingsPresent: true, sandbox: { available: false, missing: [tooLong], required: true, reported: true } });
    const screen = await openSetup();
    expect(screen.getAttribute("data-step")).toBe("fix");
    const fix = screen.querySelector("[data-testid=setup-fix]")?.textContent ?? "";
    expect(fix).toContain("The folder OpenBots keeps its data in is too deep for the sandbox they run in. Set OPEN_BOTS_HOME to a shorter folder in your home, then run openbots setup again.");
    expect(fix).not.toMatch(/missing|tools install|apt|`/);
    expect(screen.querySelector("[data-testid=setup-fix] code, [data-testid=setup-fix] pre")).toBeNull();
    expect(screen.querySelector<HTMLAnchorElement>("[data-testid=setup-fix-guide]")?.href).toMatch(/\/docs\/guide\/install\.md#another-state-dir$/);
  });

  it("paired by a code (the chats only): says what's left and shows the command whose link connects the rest", async () => {
    const before = status.current;
    status.current = { ...status.current, installed: true, authenticated: true, authStatus: "authenticated" };
    onTestFinished(() => void (status.current = before));
    controlProbe = { state: "missing" };
    const screen = await openSetup();
    expect(screen.getAttribute("data-step")).toBe("fix");
    const fix = screen.querySelector<HTMLElement>("[data-testid=setup-fix]")!;
    expect(fix.getAttribute("data-check")).toBe("control");
    expect(fix.querySelector("#setup-fix-title")?.textContent).toBe("Finish connecting this browser");
    expect(fix.textContent).toContain("This browser reaches your chats, but not your Bots yet. Run this on your computer and open the link it prints.");
    // The way out is on the screen: the pair command (its link connects the rest), then where to paste it.
    expect(fix.querySelector("[data-testid=command-line], code, pre")?.textContent).toContain("openbots pair");
    expect(fix.querySelector("a[href='/connect']")?.textContent).toBe("Paste the link");
  });

  it("every Bot locked down (more Bots than can be kept apart): says so and what to do, not that a tool is missing", async () => {
    const before = status.current;
    status.current = { ...status.current, installed: true, authenticated: true, authStatus: "authenticated" };
    onTestFinished(() => void (status.current = before));
    info = normalizeBotsProviderInfo({
      instanceId: "claude-bots",
      loginCommand: "claude",
      settingsPresent: true,
      sandbox: { available: true, missing: [], required: true, reported: true },
      settingsLimit: { bytes: 2_218_745, limit: 2_097_152, createLimit: 1_835_008, locked: true, lockedFolders: 0 },
    });
    const screen = await openSetup();
    expect(screen.getAttribute("data-step")).toBe("fix");
    const fix = screen.querySelector("[data-testid=setup-fix]")?.textContent ?? "";
    expect(fix).toContain("Too many Bots to keep apart");
    expect(fix).toContain(LOCKED_DOWN_HINT);
    expect(fix).not.toMatch(/missing|Run this|tools install/);
    expect(screen.querySelector("[data-testid=setup-fix-guide]")).toBeNull();
    // No Bot but the primary one to offer: no link.
    expect(screen.querySelector("[data-testid=setup-fix-delete]")).toBeNull();
  });

  it("every Bot locked down: one link to the Delete dialog of the Bot used least recently, never the primary Bot", async () => {
    const before = status.current;
    status.current = { ...status.current, installed: true, authenticated: true, authStatus: "authenticated" };
    const thread = (at: string, ran: string | null) => ({ createdAt: at, updatedAt: at, latestRunCompletedAt: ran, latestRunStartedAt: ran, latestUserMessageAt: ran });
    directoryRecords.current = [
      { slug: "chief", project: {}, state: { primary: true }, homeThread: thread("2026-01-01T00:00:00Z", null) },
      { slug: "notes", project: {}, state: null, homeThread: thread("2026-01-02T00:00:00Z", "2026-03-01T00:00:00Z") },
      { slug: "old-helper", project: {}, state: null, homeThread: thread("2026-01-03T00:00:00Z", "2026-02-01T00:00:00Z") },
      // A folder the server doesn't know (made on disk): no chat to open its panel over.
      { slug: "on-disk", project: null, state: null, homeThread: null },
    ];
    onTestFinished(() => {
      status.current = before;
      directoryRecords.current = [];
      panelRequests.length = 0;
    });
    info = normalizeBotsProviderInfo({
      instanceId: "claude-bots",
      loginCommand: "claude",
      settingsPresent: true,
      sandbox: { available: true, missing: [], required: true, reported: true },
      settingsLimit: { bytes: 2_218_745, limit: 2_097_152, createLimit: 1_835_008, locked: true, lockedFolders: 0 },
    });
    const screen = await openSetup();
    const link = screen.querySelector<HTMLAnchorElement>("[data-testid=setup-fix-delete]");
    expect(link?.textContent).toBe("Delete a Bot you don't use");
    expect(link?.getAttribute("href")).toBe("/bots/old-helper");
    // The screen's one way on is its one primary, the pill (bot-ui Button), not a quiet text link.
    expect(link?.getAttribute("data-slot")).toBe("button");
    expect(screen.querySelectorAll("[data-testid=setup-fix] [data-slot=button]")).toHaveLength(1);
    // Its chat, with the panel's Delete open over it (what `/bots/<slug>/delete` asks for, which from here would close back to this page).
    panelRequests.length = 0;
    await act(async () => link?.click());
    expect(panelRequests).toEqual([{ navigate: { to: "/bots/old-helper" } }, { slug: "old-helper", tab: "advanced", page: null, dialog: "delete" }]);
  });

  it("AppArmor blocks the sandbox (stock Ubuntu 23.10+): the one sudo step, why in plain words, and how to undo it one tap away", async () => {
    const before = status.current;
    status.current = { ...status.current, installed: true, authenticated: true, authStatus: "authenticated" };
    onTestFinished(() => void (status.current = before));
    const step = "sudo sh ~/.openbots/app/current/src/control/apparmor/apparmor-setup.sh";
    info = normalizeBotsProviderInfo({
      instanceId: "claude-bots",
      loginCommand: "claude",
      settingsPresent: true,
      sandbox: { available: false, missing: ["bwrap", "socat"], required: true, reported: true, fix: { id: "apparmor", command: step, undo: `${step} --remove`, why: "AppArmor" } },
    });
    const screen = await openSetup();
    expect(screen.getAttribute("data-step")).toBe("fix");
    const fix = screen.querySelector("[data-testid=setup-fix]")?.textContent ?? "";
    expect(fix).toContain(step);
    expect(fix).toContain("Your computer's AppArmor blocks the sandbox they run in. Run this on it once");
    expect(fix).not.toMatch(/tools install|apt/);
    const guide = screen.querySelector<HTMLAnchorElement>("[data-testid=setup-fix-guide]");
    expect(guide?.href).toMatch(/\/docs\/guide\/troubleshooting\.md#ubuntu-apparmor-blocks-the-sandbox$/);
    expect(guide?.textContent).toBe("What this changes, and how to undo it");
  });

  it("this computer's own sandbox tool is too old: the one sudo step, what it changes, and the guide's section one tap away", async () => {
    const before = status.current;
    status.current = { ...status.current, installed: true, authenticated: true, authStatus: "authenticated" };
    onTestFinished(() => void (status.current = before));
    const step = "sudo sh ~/.openbots/app/current/src/control/apparmor/apparmor-setup.sh";
    const old = "bwrap (/usr/bin/bwrap is 0.11.1, older than 0.12.0, which fixed CVE-2026-87766, and Claude Code runs it for the Bots' commands ahead of OpenBots' own build: update this computer's bubblewrap package to 0.12.0 or newer, or remove it)";
    info = normalizeBotsProviderInfo({
      instanceId: "claude-bots",
      loginCommand: "claude",
      settingsPresent: true,
      sandbox: { available: false, missing: [old], required: true, reported: true, fix: { id: "root-copy", command: `${step} --copy-only`, undo: `${step} --remove`, why: "old" } },
    });
    const screen = await openSetup();
    const fix = screen.querySelector("[data-testid=setup-fix]")?.textContent ?? "";
    expect(fix).toContain(`${step} --copy-only`);
    expect(fix).toContain("Your computer's own sandbox tool is too old, or doesn't say its version. Run this on it once");
    expect(fix).not.toMatch(/tools install|apt|AppArmor/);
    expect(screen.querySelector<HTMLAnchorElement>("[data-testid=setup-fix-guide]")?.href).toMatch(/troubleshooting\.md#the-sandbox-tool-claude-code-runs-has-a-known-flaw$/);
  });

  it("shows the download's real progress", async () => {
    status.current = { ...status.current, installed: false };
    launcher.current = normalizeClaudeSetup({ installed: false, install: { phase: "downloading", receivedBytes: 41_000_000, totalBytes: 402_000_000 } });
    const screen = await openSetup();
    expect(screen.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("10");
    expect(screen.textContent).toContain("41 of 402 MB");
  });

  it("waits for you on Claude's page: the code field is the primary action, the page one tap away", async () => {
    status.current = { ...status.current, installed: true };
    launcher.current = normalizeClaudeSetup({ installed: true, signIn: { phase: "waiting", url: "https://claude.ai/oauth/authorize?x=1", needsCode: true } });
    const screen = await openSetup();
    expect(screen.querySelector("[data-testid=connect-claude-code]")).not.toBeNull();
    expect(screen.querySelector<HTMLAnchorElement>("[data-testid=connect-claude-open]")?.getAttribute("href")).toBe("https://claude.ai/oauth/authorize?x=1");
    expect(screen.querySelector("[data-testid=connect-claude-copy]")).not.toBeNull();
    expect(screen.querySelector("[data-testid=connect-claude-cancel]")).not.toBeNull();
    expect(screen.textContent).not.toMatch(PLUMBING);
  });

  it("a failed download: one sentence, its next step, Try again", async () => {
    status.current = { ...status.current, installed: false };
    launcher.current = normalizeClaudeSetup({ installed: false, install: { phase: "failed", failure: { reason: "checksum", message: "The download didn't match its published checksum, so nothing was installed.", next: "Try again." } } });
    const screen = await openSetup();
    expect(screen.querySelector("[data-testid=connect-claude-failed]")?.textContent).toContain("nothing was installed");
    expect(buttons(screen)).toContain("Try again");
  });

  it("a refused older version says so, not that the download wasn't signed", async () => {
    status.current = { ...status.current, installed: false };
    launcher.current = normalizeClaudeSetup({ installed: false, install: { phase: "failed", failure: { reason: "older", message: "Claude Code's publisher offered an older version than the one on this computer, so nothing was changed.", next: "Your Claude Code still works. Try again later for the newer one." } } });
    const screen = await openSetup();
    const failed = screen.querySelector("[data-testid=connect-claude-failed]")?.textContent ?? "";
    expect(failed).toContain("older version than the one on this computer");
    expect(failed).toContain("Try again later");
    expect(failed).not.toMatch(/signed/);
  });

  it("a cancelled sign-in goes back to Try again, never a dead end", async () => {
    status.current = { ...status.current, installed: true };
    launcher.current = normalizeClaudeSetup({ installed: true, signIn: { phase: "cancelled", failure: { reason: "cancelled", message: "Signing in stopped.", next: "Try again when you're ready." } } });
    const screen = await openSetup();
    expect(screen.textContent).toContain("Signing in stopped.");
    await act(async () => screen.querySelector<HTMLButtonElement>("[data-testid=connect-claude-retry]")!.click());
    expect(calls).toEqual(["sign-in"]);
  });
});
