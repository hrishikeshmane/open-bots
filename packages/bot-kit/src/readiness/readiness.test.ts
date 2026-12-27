// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import type { BotsProviderStatus, ProviderView, ServerConnectionView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { normalizeBotsProviderInfo, type BotsProviderInfo, type ExecutorStatus, type NotificationsInfo } from "../control/index.ts";
import { DEFAULT_PUSH_CONFIG } from "../notify/config.ts";
import { createRefusalWords, isCreateRefusalCode, LOCKED_DOWN_HINT, LOCKED_DOWN_SUMMARY } from "../bots/capacity.ts";
import {
  botRunBlocker,
  connectionHealth,
  explainRunFailure,
  matchesBlocker,
  trackBlockerSince,
  controlFailure,
  executorCheck,
  pushCheck,
  humanizeConnectionError,
  humanizePairingError,
  mcpWarnings,
  parseMcpServerNames,
  planWarning,
  readinessReport,
  reviewOptIns,
  safetyCheckNeedingLook,
  SANDBOX_TOOLS_STATUS,
  sandboxState,
  serverLinksHomeNotice,
  settingsWarnings,
  type ControlProbe,
  type ReadinessCheck,
  type ReadinessInput,
} from "./index.ts";
import { setupWizard } from "./wizard.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

const connection = (overrides: Partial<ServerConnectionView>): ServerConnectionView => ({
  phase: "connected",
  ready: true,
  error: null,
  errorReason: null,
  retryAt: null,
  ...overrides,
});

describe("connectionHealth", () => {
  it("names a down server instead of 'connecting' forever", () => {
    const down = connectionHealth({
      hasServer: true,
      connection: connection({ phase: "retrying", ready: false, error: "connect ECONNREFUSED 127.0.0.1:4773", errorReason: "network", retryAt: 42 }),
    });
    expect(down).toEqual({
      state: "server-down",
      label: "OpenBots' server isn't answering",
      detail: "The server did not answer: it is down, or not reachable from this browser.",
      rawDetail: "connect ECONNREFUSED 127.0.0.1:4773",
      retryAt: 42,
    });
    expect(connectionHealth({ hasServer: true, connection: connection({ phase: "idle", ready: false, error: "timeout" }) }).state).toBe("server-down");
  });

  it("tells unauthorized apart from other refusals", () => {
    const revoked = connection({ phase: "blocked", ready: false, error: "Session revoked", errorReason: "authentication" });
    expect(connectionHealth({ hasServer: true, connection: revoked }).state).toBe("unauthorized");
    expect(connectionHealth({ hasServer: true, connection: { ...revoked, errorReason: "permission" } }).state).toBe("unauthorized");
    expect(connectionHealth({ hasServer: true, connection: { ...revoked, errorReason: "unsupported" } })).toMatchObject({ state: "blocked", rawDetail: "Session revoked", detail: "The server no longer accepts this browser's session (revoked or expired). Connect again with a new link." });
  });

  it("covers none, connecting, syncing, connected and offline", () => {
    expect(connectionHealth({ hasServer: false, connection: null }).state).toBe("none");
    expect(connectionHealth({ hasServer: true, connection: null }).state).toBe("connecting");
    expect(connectionHealth({ hasServer: true, connection: connection({ ready: false }) }).state).toBe("syncing");
    expect(connectionHealth({ hasServer: true, connection: connection({}) }).state).toBe("connected");
    expect(connectionHealth({ hasServer: true, connection: connection({ phase: "offline", ready: false }), online: false }).state).toBe("offline");
    expect(connectionHealth({ hasServer: true, connection: connection({ phase: "offline", ready: false }), online: true }).state).toBe("server-down");
    expect(connectionHealth({ hasServer: true, connection: connection({ phase: "unknown", ready: false }) }).state).toBe("connecting");
  });
});

describe("humanizeConnectionError", () => {
  it("never shows a raw transport error", () => {
    const raw =
      "Failed to fetch remote environment endpoint http://127.0.0.1:4873/.well-known/t3/environment (HttpClientError: Transport error (GET http://127.0.0.1:4873/.well-known/t3/environment))";
    expect(humanizeConnectionError(raw)).toBe("The server did not answer: it is down, or not reachable from this browser.");
    expect(humanizeConnectionError("Request timed out after 15s")).toBe("The server did not answer in time.");
    expect(humanizeConnectionError("invalid_credential")).toBe("The server no longer accepts this browser's session (revoked or expired). Connect again with a new link.");
    // T3's own wording for a revoked session (the saved-servers list, QA-029).
    expect(humanizeConnectionError("The environment credential is invalid.")).toBe("The server no longer accepts this browser's session (revoked or expired). Connect again with a new link.");
    expect(humanizeConnectionError("The environment credential does not grant the required access.")).toContain("Connect again");
    expect(humanizeConnectionError("Unsupported protocol 3 (SchemaError: bad (x))")).toBe("Unsupported protocol 3");
    expect(humanizeConnectionError("  ")).toBeNull();
  });
});

describe("humanizePairingError", () => {
  it("says a wrong or expired code is one, and how to get a new one (QA-029)", () => {
    const pairCommand = "npm run t3 -- pair --web-port 5177";
    expect(humanizePairingError("The environment credential is invalid.", { pairCommand })).toBe(
      "That code is wrong, expired (they last 15 minutes) or already used. Make a new one on your computer with npm run t3 -- pair --web-port 5177.",
    );
    expect(humanizePairingError("invalid_grant", { pairCommand, kind: "link" })).toMatch(/^That link is wrong/);
    expect(humanizePairingError("Failed to fetch (HttpClientError: Transport error (POST http://x/oauth/token))", { pairCommand })).toBe(
      "The server did not answer: it is down, or not reachable from this browser.",
    );
    // Our own refusals are already sentences.
    expect(humanizePairingError("Port 3773 belongs to your own T3; pair with the OpenBots server instead.", { pairCommand })).toBe(
      "Port 3773 belongs to your own T3; pair with the OpenBots server instead.",
    );
    expect(humanizePairingError("", { pairCommand })).toBe("Couldn't connect.");
  });
});

describe("controlFailure", () => {
  it("maps status codes to states", () => {
    expect(controlFailure("u", { ok: false, status: 0, error: "x" }).state).toBe("unreachable");
    expect(controlFailure("u", { ok: false, status: 401, error: "x" }).state).toBe("unauthorized");
    expect(controlFailure("u", { ok: false, status: 500, error: "boom" })).toEqual({ state: "error", url: "u", status: 500, error: "boom" });
  });
});

// What the shared dev server reported on 2026-10-14 (AL2 host: no bwrap/socat, inherited Bedrock).
const devInfo = (overrides: Record<string, unknown> = {}): BotsProviderInfo =>
  normalizeBotsProviderInfo({
    instanceId: "claude-bots",
    configDir: "/home/u/opne-bots-dev/claude-bots",
    settingsPresent: true,
    loginCommand: "claude",
    options: { version: 1, sandbox: "required", userMcpServers: [] },
    sandbox: { available: false, missing: ["bwrap", "socat"], required: true },
    mcpServers: {
      allowed: ["t3-code", "connectors"],
      denied: ["agent-mcp", "home-mcp"],
      removedLastEnsure: [],
      configuredElsewhere: [{ file: "/home/u/.mcp.json", scope: "ancestor", servers: ["home-mcp"] }],
      widening: [],
      unexpected: [],
      unsafeNames: [],
    },
    unvalidatedSettingsKeys: [],
    problems: [],
    droppedSettings: [],
    ...overrides,
  });

const bots = (overrides: Partial<BotsProviderStatus> = {}): BotsProviderStatus => ({
  instanceId: "claude-bots",
  configured: true,
  enabled: true,
  authenticated: true,
  authStatus: "authenticated",
  authType: "bedrock",
  authLabel: "Amazon Bedrock",
  status: "ready",
  message: null,
  homePath: null,
  ...overrides,
});

const provider = (instanceId: string, driver: string, overrides: Partial<ProviderView> = {}): ProviderView => ({
  instanceId,
  driver,
  displayName: null,
  enabled: true,
  installed: true,
  status: "ready",
  authStatus: "authenticated",
  authLabel: "me@example.com",
  authType: "max",
  message: null,
  homePath: null,
  imageAttachments: false,
  models: [],
  ...overrides,
});

const okControl = (info: BotsProviderInfo | null = devInfo()): ControlProbe => ({ state: "ok", url: "http://127.0.0.1:4779", launcher: "0.0.1", t3Version: "0.0.46", info });

const input = (overrides: Partial<ReadinessInput> = {}): ReadinessInput => ({
  connection: { state: "connected", label: "Connected", detail: null, rawDetail: null, retryAt: null },
  serverLabel: "127.0.0.1:4773",
  serverVersion: "0.0.46-nightly.20261012.3021",
  versionSkew: null,
  // OpenBots' T3 as the launcher starts it: T3's built-in codex and claudeAgent off, Bots on claude-bots.
  providers: [provider("claudeAgent", "claudeAgent", { enabled: false }), provider("codex", "codex", { enabled: false, authStatus: "unknown", authLabel: null, authType: null }), provider("claude-bots", "claudeAgent")],
  bots: bots(),
  control: okControl(devInfo({ sandbox: { available: true, missing: [], required: true, reported: true } })),
  botCount: 2,
  cli: "npm run t3 --",
  pairCommand: "npm run t3 -- pair --web-port 5177",
  ...overrides,
});

const byId = (report: ReturnType<typeof readinessReport>, id: string) => report.checks.find((item) => item.id === id);

describe("readinessReport", () => {
  it("says the Bots' setup in a person's words: no instance id, no folder path", () => {
    const row = byId(readinessReport(input()), "bots-instance");
    expect(row).toMatchObject({ status: "ok", summary: "Ready, with Claude settings of their own." });
    expect(`${row?.summary} ${row?.hint ?? ""}`).not.toMatch(/claude-bots|\//);
  });

  it("is ready on a healthy setup and keeps the bots instance out of the provider list", () => {
    const report = readinessReport(input());
    expect(report.ready).toBe(true);
    expect(report.checks.map((item) => item.id)).toEqual([
      "server",
      "version",
      "provider:claudeAgent",
      "provider:codex",
      "control",
      "bots-instance",
      "bots-login",
      "sandbox",
      "mcp",
      "executor",
      "first-bot",
      "push",
    ]);
    expect(byId(report, "provider:claudeAgent")).toMatchObject({ status: "off", summary: "Off, so nothing here runs on your own ~/.claude.", action: null, commands: [] });
    expect(byId(report, "provider:codex")).toMatchObject({ status: "off", summary: "Off, so nothing here runs on your own ~/.codex." });
    expect(byId(report, "bots-login")).toMatchObject({ status: "ok", summary: "Inherited Amazon Bedrock" });
    expect(byId(report, "first-bot")).toMatchObject({ status: "ok", summary: "2 Bots on this server." });
    expect(report.attention).toBe(0);
  });

  it("flags T3's built-in Claude or Codex when it runs in OpenBots' T3, and keeps the login checks for a user's own instance", () => {
    const report = readinessReport(
      input({
        providers: [
          provider("claudeAgent", "claudeAgent", { homePath: "/home/u/.claude" }),
          provider("codex", "codex", { authStatus: "unauthenticated", authLabel: null, authType: null }),
          provider("claude-work", "claudeAgent", { displayName: "Work Claude" }),
          provider("codex-work", "codex", { authStatus: "unauthenticated", authLabel: null, authType: null }),
          provider("claude-bots", "claudeAgent"),
        ],
      }),
    );
    expect(byId(report, "provider:claudeAgent")).toMatchObject({ status: "error", blocking: false, commands: ["npm run t3 -- restart"] });
    expect(byId(report, "provider:claudeAgent")?.summary).toBe("On in OpenBots' server: it runs its checks with /home/u/.claude, and the CLI may write there.");
    expect(byId(report, "provider:codex")?.summary).toContain("your own ~/.codex");
    expect(byId(report, "provider:claude-work")).toMatchObject({ status: "ok", title: "Work Claude", summary: "me@example.com" });
    expect(byId(report, "provider:codex-work")).toMatchObject({ status: "warning", commands: ["codex login"] });
    // Not blocking: Bots never use them.
    expect(report.ready).toBe(true);
  });

  it("never lists the Bots' own instances (claude-bots, codex-bots) as the user's providers (FI-10)", () => {
    const report = readinessReport(
      input({
        providers: [
          provider("claudeAgent", "claudeAgent", { enabled: false }),
          provider("codex", "codex", { enabled: false }),
          provider("claude-bots", "claudeAgent"),
          provider("codex-bots", "codex", { displayName: "Bots (Codex)", authType: "amazonBedrock" }),
        ],
      }),
    );
    const providers = report.checks.filter((item) => item.group === "providers");
    expect(providers.map((item) => item.id)).toEqual(["provider:claudeAgent", "provider:codex"]);
    expect(providers.some((item) => item.title === "Bots (Codex)")).toBe(false);
  });

  it("blocks on the required sandbox when bwrap and socat are missing, and warns once opted out", () => {
    const blocked = readinessReport(input({ control: okControl(devInfo()) }));
    expect(blocked.ready).toBe(false);
    expect(blocked.blocked.map((item) => item.id)).toEqual(["sandbox"]);
    expect(byId(blocked, "sandbox")).toMatchObject({ status: "error", blocking: true, action: "sandbox" });
    expect(byId(blocked, "sandbox")?.summary).toContain("bwrap, socat");
    const optedOut = readinessReport(input({ control: okControl(devInfo({ options: { version: 1, sandbox: "optional", userMcpServers: [] }, sandbox: { available: false, missing: ["bwrap", "socat"], required: false } })) }));
    expect(byId(optedOut, "sandbox")).toMatchObject({ status: "warning", blocking: false });
    expect(optedOut.ready).toBe(true);
    expect(sandboxState(devInfo())).toBe("blocked");
    expect(sandboxState(null)).toBe("unknown");
  });

  it("says a bwrap older than 0.12.0 has a known flaw: blocking for the launcher's recorded one, a warning for the system's", () => {
    const flaw = "Your sandbox tool has a known flaw; run `openbots tools install` (bwrap 0.11.0 is older than 0.12.0, which fixed CVE-2026-87766)";
    const refused = readinessReport(input({ control: okControl(devInfo({ sandbox: { available: false, missing: [flaw, "bwrap"], required: true, reported: true } })) }));
    expect(byId(refused, "sandbox")).toMatchObject({ status: "error", blocking: true });
    expect(byId(refused, "sandbox")?.summary).toBe("Bots can't start: your sandbox tool has a known flaw (bubblewrap older than 0.12.0, CVE-2026-87766).");
    // Beside one that is no better, Claude Code does start: it is their commands that stop.
    const beside = readinessReport(input({ control: okControl(devInfo({ sandbox: { available: false, missing: [flaw], required: true, reported: true } })) }));
    expect(byId(beside, "sandbox")?.summary).toBe("Bots can't run commands: your sandbox tool has a known flaw (bubblewrap older than 0.12.0, CVE-2026-87766).");
    expect(byId(refused, "sandbox")?.hint).toContain("Run this on the computer your Bots live on");
    expect(byId(refused, "sandbox")?.commands.at(0)).toMatch(/ tools install$/);
    // The missing tools: something to copy (simplify review r1), the pinned prebuilt pair first.
    const missing = readinessReport(input({ control: okControl(devInfo({ sandbox: { available: false, missing: ["bwrap", "socat"], required: true, reported: true } })) }));
    expect(byId(missing, "sandbox")?.commands).toEqual([expect.stringMatching(/ tools install$/), "sudo apt install bubblewrap socat"]);
    expect(byId(missing, "sandbox")?.hint).toContain("sandbox-without-root");
    const warning = "/usr/bin/bwrap is bubblewrap 0.9.0, older than 0.12.0, which fixed CVE-2026-87766 (your distribution may have patched it): `openbots tools install` puts OpenBots' build first";
    const warned = readinessReport(input({ control: okControl(devInfo({ sandbox: { available: true, missing: [], required: true, reported: true, warnings: [warning] } })) }));
    expect(byId(warned, "sandbox")).toMatchObject({ status: "warning", blocking: false, hint: warning });
    expect(warned.blocked.map((item) => item.id)).not.toContain("sandbox");
  });

  it("on macOS, a failed Seatbelt trial blocks with no install command, and opted out says how to sandbox again", () => {
    const failed = "sandbox-exec (fails the sandbox trial: Seatbelt can't apply a profile here (sandbox-exec: sandbox_apply: Operation not permitted))";
    const blocked = readinessReport(input({ control: okControl(devInfo({ sandbox: { available: false, missing: [failed], required: true, reported: true } })) }));
    expect(byId(blocked, "sandbox")).toMatchObject({ status: "error", blocking: true, commands: [] });
    expect(byId(blocked, "sandbox")?.summary).toContain("macOS's sandbox failed its check");
    expect(byId(blocked, "sandbox")?.hint).toContain("inside another sandbox");
    const optedOut = readinessReport(input({ control: okControl(devInfo({ options: { version: 1, sandbox: "optional", userMcpServers: [] }, sandbox: { available: false, missing: [failed], required: false } })) }));
    expect(byId(optedOut, "sandbox")?.hint).toContain("outside any other sandbox");
    expect(byId(optedOut, "sandbox")?.hint).not.toContain("Install the missing tools");
  });

  it("offers set-up when the bots instance or its settings are missing", () => {
    const noSettings = readinessReport(input({ control: okControl(devInfo({ settingsPresent: false })), bots: bots({ configured: false, authenticated: false, authStatus: null }) }));
    expect(byId(noSettings, "bots-instance")).toMatchObject({ status: "todo", action: "ensure-bots", blocking: true });
    expect(byId(noSettings, "bots-login")?.status).toBe("off");
    expect(noSettings.ready).toBe(false);
    const notRegistered = readinessReport(input({ bots: bots({ configured: false, authenticated: false }) }));
    expect(byId(notRegistered, "bots-instance")).toMatchObject({ status: "todo", action: "ensure-bots" });
    const withoutControl = readinessReport(input({ control: { state: "missing" }, bots: bots({ configured: false, authenticated: false }) }));
    expect(byId(withoutControl, "bots-instance")?.action).toBeNull();
    // The setup wizard shows these: plain words, no instance ids (QA MVP).
    for (const report of [noSettings, notRegistered]) {
      for (const id of ["bots-instance", "bots-login"]) expect(byId(report, id)?.summary).not.toMatch(/claude-bots|instance|CLAUDE_CONFIG_DIR/);
    }
    expect(byId(notRegistered, "bots-instance")?.summary).toBe("Your Bots aren't set up yet.");
    // Settings › Models and usage before setup: no jargon or paths in the row (QA alpha.13, shot 10).
    for (const report of [noSettings, notRegistered]) {
      const row = byId(report, "bots-instance")!;
      expect(`${row.title} ${row.summary} ${row.hint ?? ""}`).not.toMatch(/instance|chat server|~\/|\/\./);
    }
    expect(byId(withoutControl, "control")).toMatchObject({ status: "warning", action: "pair-control", commands: ["npm run t3 -- pair --web-port 5177"] });
    expect(byId(withoutControl, "sandbox")).toMatchObject({ status: "unknown", blocking: true });
    // Without the launcher the sandbox cannot be verified: not ready, but not "failing" either.
    const unknownSandbox = readinessReport(input({ control: { state: "missing" } }));
    expect(unknownSandbox.ready).toBe(false);
    expect(unknownSandbox.blocked).toEqual([]);
    expect(unknownSandbox.unverified.map((item) => item.id)).toEqual(["sandbox"]);
  });

  it("says Claude refused the Bots' sign-in while the server's probe still says signed in (the launcher remembers the refused turn)", () => {
    const control = okControl(devInfo({ sandbox: { available: true, missing: [], required: true, reported: true }, signInRefused: { at: "2026-12-17T20:01:04.601Z" } }));
    const refused = readinessReport(input({ control, bots: bots({ authType: "max", authLabel: "Claude Pro" }) }));
    expect(byId(refused, "bots-login")).toMatchObject({ status: "error", blocking: true, summary: "Claude refused your Bots' sign-in.", hint: "Sign in again: Settings › Models and usage › Claude.", action: "sign-in-again" });
    expect(refused.ready).toBe(false);
    expect(refused.blocked.map((item) => item.id)).toContain("bots-login");
    // The refused turn's own card says to sign in again: no blocker rewrites it into the check's words.
    expect(botRunBlocker(refused)).toBeNull();
    // Nothing remembered (or an older launcher that sends nothing): signed in, as T3 says.
    expect(byId(readinessReport(input()), "bots-login")).toMatchObject({ status: "ok" });
    expect(normalizeBotsProviderInfo({ signInRefused: { at: 5 } }).signInRefused).toBeNull();
    expect(normalizeBotsProviderInfo({}).signInRefused).toBeNull();
    // Signed out by T3's own probe: that check's words, not this one's.
    const signedOut = readinessReport(input({ control, bots: bots({ authenticated: false, authStatus: "unauthenticated", authType: null }) }));
    expect(byId(signedOut, "bots-login")).toMatchObject({ status: "error", action: "refresh-bots" });
  });

  it("points a signed-out bots instance at the owner's own Claude Code sign-in and re-checks an unverified one", () => {
    const loggedOut = readinessReport(input({ bots: bots({ authenticated: false, authStatus: "unauthenticated", authType: null }) }));
    expect(byId(loggedOut, "bots-login")).toMatchObject({
      status: "error",
      blocking: true,
      commands: ["claude", "/login"],
    });
    // One sign-in: the owner's Claude Code (T3's own), never a second one in a folder of the Bots'.
    expect(byId(loggedOut, "bots-login")?.hint).toMatch(/your own Claude Code/);
    expect(byId(loggedOut, "bots-login")?.hint).not.toMatch(/Bots' own Claude folder|CLAUDE_CONFIG_DIR/);
    // The way in the app first; the terminal way is the command shown (the found path), never a bare `claude` in the words.
    expect(byId(loggedOut, "bots-login")?.hint).toMatch(/^Use Connect Claude, /);
    expect(byId(loggedOut, "bots-login")?.hint).not.toMatch(/`claude`/);
    const unverified = readinessReport(
      input({ bots: bots({ authenticated: false, authStatus: "unknown", authType: null, message: "Could not verify Claude authentication status from initialization result." }) }),
    );
    expect(byId(unverified, "bots-login")).toMatchObject({ status: "unknown", blocking: true, action: "refresh-bots" });
    // Bedrock is named only when the Bots inherit it (QA v0.5).
    expect(byId(unverified, "bots-login")?.hint).not.toContain("Bedrock");
    expect(byId(loggedOut, "bots-login")?.hint).not.toContain("Bedrock");
    const onBedrock = (status: "unknown" | "unauthenticated") =>
      readinessReport(
        input({
          control: okControl(devInfo({ bedrock: true, sandbox: { available: true, missing: [], required: true, reported: true } })),
          bots: bots({ authenticated: false, authStatus: status, authType: null }),
        }),
      );
    expect(byId(onBedrock("unknown"), "bots-login")?.hint).toContain("Bedrock");
    expect(byId(onBedrock("unauthenticated"), "bots-login")?.hint).toContain("Bedrock");
    expect(unverified.ready).toBe(false);
    expect(unverified.unverified.map((item) => item.id)).toEqual(["bots-login"]);
    expect(unverified.blocked).toEqual([]);
    // Not installed: say so and that OpenBots picks it up, with no installer or command to run.
    const missing = readinessReport(input({ bots: bots({ authenticated: false, authStatus: "unknown", authType: null, installed: false, message: "Claude Code was not found on PATH." }) }));
    expect(byId(missing, "bots-login")).toMatchObject({ status: "error", blocking: true, summary: "Claude Code isn't installed on the computer your Bots live on.", commands: [], action: "refresh-bots" });
    expect(byId(missing, "bots-login")?.hint).toMatch(/picks it up by itself/);
  });

  it("is never ready with the real dev host's state, even with the sandbox opted out (review round 1)", () => {
    // 4773 on 2026-10-14: login unknown (probe failed), no bwrap/socat, requirement switched off.
    const report = readinessReport(
      input({
        bots: bots({ authenticated: false, authStatus: "unknown", authType: null, status: "warning", message: "Could not verify Claude authentication status from initialization result." }),
        control: okControl(devInfo({ options: { version: 1, sandbox: "optional", userMcpServers: [] }, sandbox: { available: false, missing: ["bwrap", "socat"], required: false } })),
      }),
    );
    expect(byId(report, "sandbox")?.status).toBe("warning");
    expect(report.ready).toBe(false);
    expect(report.unverified.map((item) => item.id)).toEqual(["bots-login"]);
  });

  it("waits, never guessing 'needs you', while what decides the Bots' Claude is still coming", () => {
    const checking: ControlProbe = { state: "checking", url: "http://127.0.0.1:4779" };
    const pending = (report: ReturnType<typeof readinessReport>) => [byId(report, "bots-instance")?.status, byId(report, "bots-login")?.status];
    // The launcher's report is on its way: a dev launcher may keep Claude off on purpose, so not set up (or off) is no answer yet.
    expect(pending(readinessReport(input({ control: checking, bots: bots({ configured: false, enabled: false, authenticated: false, authStatus: null }) })))).toEqual(["pending", "pending"]);
    expect(pending(readinessReport(input({ control: checking, bots: bots({ enabled: false, authenticated: false, authStatus: "unknown" }) })))).toEqual(["pending", "pending"]);
    // The server hasn't said its providers: the Bots' status is only the empty default.
    expect(pending(readinessReport(input({ providers: null, bots: bots({ configured: false, enabled: false, authenticated: false, authStatus: null }) })))).toEqual(["pending", "pending"]);
    expect(readinessReport(input({ control: checking, bots: bots({ configured: false, enabled: false }) })).blocked.map((item) => item.id)).not.toContain("bots-instance");
    // Set up and on, nothing the launcher says can make it need you: no "Checking…" for a signed-in Claude.
    expect(pending(readinessReport(input({ control: checking })))).toEqual(["ok", "ok"]);
    // Once the launcher has answered, or there is none to ask, the answer stands.
    expect(pending(readinessReport(input({ control: { state: "missing" }, bots: bots({ configured: false, authenticated: false }) })))).toEqual(["todo", "off"]);
    expect(pending(readinessReport(input({ control: okControl(devInfo({ devWithClaude: false })), bots: bots({ configured: false, enabled: false, authenticated: false, authStatus: "unknown" }) })))).toEqual(["off", "off"]);
  });

  it("blocks on a disabled bots instance", () => {
    const report = readinessReport(input({ bots: bots({ enabled: false }) }));
    expect(byId(report, "bots-instance")).toMatchObject({ status: "error", blocking: true, action: "ensure-bots" });
    // Plain words, no instance id (QA v0.5).
    expect(byId(report, "bots-instance")?.summary).toBe("Bots are turned off, so none of them can run.");
    expect(report.ready).toBe(false);
    expect(report.blocked.map((item) => item.id)).toEqual(["bots-instance"]);
  });

  it("dev without --with-claude: the bots instance is off on purpose, with no Set up that would turn it on (RC2-03)", () => {
    const off = readinessReport(input({ bots: bots({ enabled: false, authenticated: false, authStatus: "unknown" }), control: okControl(devInfo({ devWithClaude: false })), cli: "npm run t3 --" }));
    expect(byId(off, "bots-instance")).toMatchObject({ status: "off", blocking: false, action: null, commands: ["npm run t3 -- restart --with-claude"] });
    expect(byId(off, "bots-instance")?.summary).toMatch(/fake agent.*titles go nowhere/);
    expect(byId(off, "bots-login")).toMatchObject({ status: "off", action: null });
    expect(off.blocked.map((item) => item.id)).not.toContain("bots-instance");
    // Not set up yet either: the fake agent runs Bots, so a new browser is never sent through setup for it.
    const fresh = readinessReport(input({ bots: bots({ configured: false, enabled: false, authenticated: false, authStatus: "unknown" }), control: okControl(devInfo({ devWithClaude: false })) }));
    expect(byId(fresh, "bots-instance")).toMatchObject({ status: "off", blocking: false, action: null });
    expect(byId(fresh, "bots-login")).toMatchObject({ status: "off" });
    expect(fresh.blocked.map((item) => item.id)).not.toContain("bots-instance");
    // With --with-claude (or a prod launcher, or one that does not say) a disabled instance is still an error Set up fixes.
    for (const devWithClaude of [true, null]) {
      const on = readinessReport(input({ bots: bots({ enabled: false }), control: okControl(devInfo({ devWithClaude })) }));
      expect(byId(on, "bots-instance")).toMatchObject({ status: "error", action: "ensure-bots" });
    }
    expect(devInfo().devWithClaude).toBeNull();
    expect(devInfo({ devWithClaude: "no" }).devWithClaude).toBeNull();
  });

  it("treats missing launcher data as unknown, not as a verdict", () => {
    // An older launcher: no sandbox block at all.
    const old = normalizeBotsProviderInfo({ configDir: "/s/claude-bots", settingsPresent: true, mcpServers: { allowed: ["t3-code", "connectors"] } });
    expect(old.sandbox.reported).toBe(false);
    expect(sandboxState(old)).toBe("unknown");
    const report = readinessReport(input({ control: okControl(old) }));
    expect(byId(report, "sandbox")).toMatchObject({ status: "unknown", blocking: true });
    expect(report.unverified.map((item) => item.id)).toEqual(["sandbox"]);
    // Health answered but GET /v1/bots-provider failed: the launcher check is not ok.
    const noInfo = readinessReport(input({ control: { state: "ok", url: "http://127.0.0.1:4779", launcher: "0.0.1", t3Version: null, info: null, infoError: "GET /v1/bots-provider failed (500)" } }));
    expect(byId(noInfo, "control")).toMatchObject({ status: "error" });
    expect(byId(noInfo, "control")?.summary).toContain("failed (500)");
    expect(noInfo.ready).toBe(false);
  });

  it("reports server-down, unauthorized and no server with fix-its", () => {
    const down = readinessReport(input({ connection: { state: "server-down", label: "OpenBots' server isn't answering", detail: "ECONNREFUSED", rawDetail: "ECONNREFUSED", retryAt: null } }));
    // Start first: the setup screen shows the first command, and the app's notice says start too.
    expect(byId(down, "server")).toMatchObject({ status: "error", commands: ["npm run t3 -- start", "npm run t3 -- status"] });
    expect(byId(down, "bots-instance")?.status).toBe("off");
    expect(down.ready).toBe(false);
    const unauthorized = readinessReport(input({ connection: { state: "unauthorized", label: "Not authorized", detail: null, rawDetail: null, retryAt: null } }));
    expect(byId(unauthorized, "server")).toMatchObject({ status: "error", action: "connect" });
    const none = readinessReport(input({ connection: { state: "none", label: "Not connected", detail: null, rawDetail: null, retryAt: null }, providers: null, serverVersion: null }));
    expect(byId(none, "server")).toMatchObject({ status: "todo", action: "connect" });
    expect(byId(none, "providers")?.status).toBe("off");
    expect(byId(none, "version")?.status).toBe("off");
  });

  it("warns on version skew without blocking", () => {
    const report = readinessReport(
      input({ versionSkew: { kind: "server-older", serverVersion: "0.0.45", expectedVersion: "0.0.46", message: "This server runs an older T3 (0.0.45)." } }),
    );
    expect(byId(report, "version")).toMatchObject({ status: "warning", summary: "This server runs an older T3 (0.0.45)." });
    expect(report.ready).toBe(true);
  });

  it("explains disabled and missing providers without counting them", () => {
    const report = readinessReport(input({ providers: [provider("claude-work", "claudeAgent", { enabled: false }), provider("claude-bots", "claudeAgent")] }));
    expect(byId(report, "provider:claude-work")).toMatchObject({ status: "off", action: null, hint: "Bots don't use it." });
    expect(byId(report, "provider:codex")).toMatchObject({ status: "off", summary: "Not configured on this server." });
    // The two providers, Executor and push (no launcher answer for them in this input: off).
    expect(report.total).toBe(report.checks.length - 4);
  });

  it("asks for a first Bot when there is none", () => {
    expect(byId(readinessReport(input({ botCount: 0 })), "first-bot")).toMatchObject({ status: "todo", action: "create-bot", blocking: false });
  });

  it("flags a Bot whose model can't run on this host (restricted models, as on Bedrock: Claude would run Opus instead, QA-2 B3)", () => {
    const restricted = okControl(devInfo({ sandbox: { available: true, missing: [], required: true, reported: true }, models: { restricted: true, available: ["claude-haiku-5-5", "claude-sonnet-5-5"], source: "modelOverrides" } }));
    const botModels = [
      { name: "Chief of Staff", model: { instanceId: "claude-bots", model: "claude-sonnet-5-5" } },
      { name: "Bad Model", model: { instanceId: "claude-bots", model: "us.anthropic.claude-nope-9-v1:0" } },
    ];
    const one = readinessReport(input({ control: restricted, botModels }));
    expect(byId(one, "first-bot")).toMatchObject({ status: "warning", title: "Your Bots", summary: "Bad Model's model isn't available on this computer.", blocking: false });
    expect(byId(one, "first-bot")?.hint).toContain("routines would quietly use Claude's default (Opus");
    expect(one.attention).toBe(1);
    expect(one.ready).toBe(true);
    const two = readinessReport(input({ control: restricted, botModels: [...botModels, { name: "Inbox", model: { instanceId: "claude-bots", model: "claude-opus-4-1" } }] }));
    expect(byId(two, "first-bot")).toMatchObject({ status: "warning", summary: "2 Bots' models aren't available on this computer." });
    expect(byId(two, "first-bot")?.hint).toContain("(Bad Model, Inbox)");
    // Unrestricted (the Anthropic API: a bad model fails at once), another instance, no list: nothing to flag.
    expect(byId(readinessReport(input({ botModels })), "first-bot")).toMatchObject({ status: "ok" });
    expect(byId(readinessReport(input({ control: restricted, botModels: [{ name: "Fake", model: { instanceId: "fake", model: "default" } }] })), "first-bot")).toMatchObject({ status: "ok" });
    expect(byId(readinessReport(input({ control: restricted })), "first-bot")).toMatchObject({ status: "ok" });
  });

  it("flags a routine whose own model can't run here, apart from its Bot's (review: routines were only flagged through the Bot)", () => {
    const restricted = okControl(devInfo({ sandbox: { available: true, missing: [], required: true, reported: true }, models: { restricted: true, available: ["claude-haiku-5-5", "claude-sonnet-5-5"], source: "modelOverrides" } }));
    const good = { instanceId: "claude-bots", model: "claude-sonnet-5-5" };
    const bad = { instanceId: "claude-bots", model: "claude-opus-4-1" };
    const one = readinessReport(input({ control: restricted, botModels: [{ name: "Chief of Staff", model: good }, { name: "Chief of Staff", model: bad, routine: "Morning brief" }] }));
    expect(byId(one, "first-bot")).toMatchObject({ status: "warning", summary: "A routine's model isn't available on this computer: “Morning brief” (Chief of Staff)." });
    expect(byId(one, "first-bot")?.hint).toContain("save it again, which puts it on the Bot's model");
    // A routine of a Bot that is stuck itself is that Bot's (switching it moves the routine): not listed twice.
    const both = readinessReport(input({ control: restricted, botModels: [{ name: "Bad Model", model: bad }, { name: "Bad Model", model: bad, routine: "Digest" }] }));
    expect(byId(both, "first-bot")).toMatchObject({ summary: "Bad Model's model isn't available on this computer." });
    const mixed = readinessReport(input({ control: restricted, botModels: [{ name: "Bad Model", model: bad }, { name: "Chief of Staff", model: bad, routine: "Morning brief" }] }));
    expect(byId(mixed, "first-bot")).toMatchObject({ status: "warning", summary: "2 Bots and routines are on models this computer doesn't have." });
    expect(byId(readinessReport(input({ control: restricted, botModels: [{ name: "Chief of Staff", model: good, routine: "Morning brief" }] })), "first-bot")).toMatchObject({ status: "ok" });
  });

  it("turns the control API's failures into checks", () => {
    const unreachable = readinessReport(input({ control: { state: "unreachable", url: "http://127.0.0.1:4779", status: 0, error: "fetch failed" } }));
    expect(byId(unreachable, "control")).toMatchObject({ status: "error" });
    expect(byId(unreachable, "control")?.commands).toContain("npm run t3 -- pair --web-port 5177");
    const rotated = readinessReport(input({ control: { state: "unauthorized", url: "http://127.0.0.1:4779", status: 401, error: "missing or wrong bearer token" } }));
    expect(byId(rotated, "control")).toMatchObject({ status: "error", action: "pair-control" });
  });
});

describe("cause first, no endless spinners (review round 2)", () => {
  it("blames a broken launcher, not the checks it cannot answer", () => {
    for (const control of [
      { state: "unauthorized", url: "http://127.0.0.1:4779", status: 401, error: "missing or wrong bearer token" },
      { state: "unreachable", url: "http://127.0.0.1:4779", status: 0, error: "fetch failed" },
      { state: "error", url: "http://127.0.0.1:4779", status: 500, error: "boom" },
      { state: "ok", url: "http://127.0.0.1:4779", launcher: "0.0.1", t3Version: null, info: null, infoError: "failed (500)" },
    ] as const) {
      const report = readinessReport(input({ control, bots: bots({ authenticated: false, authStatus: "unknown", authType: null }) }));
      expect(byId(report, "control"), control.state).toMatchObject({ status: "error", blocking: true });
      expect(report.blocked.map((item) => item.id), control.state).toEqual(["control"]);
      expect(report.ready).toBe(false);
    }
    // No token at all is a warning: T3-only setups can still run Bots.
    expect(byId(readinessReport(input({ control: { state: "missing" } })), "control")).toMatchObject({ status: "warning", blocking: false });
  });

  it("shows pending only while connecting or syncing", () => {
    const states = ["none", "server-down", "unauthorized", "blocked", "offline", "connecting", "syncing"] as const;
    for (const state of states) {
      const report = readinessReport(input({ connection: { state, label: state, detail: null, rawDetail: null, retryAt: null }, control: { state: "missing" } }));
      const spinning = report.checks.filter((item) => item.status === "pending").map((item) => item.id);
      if (state === "connecting" || state === "syncing") expect(spinning, state).toContain("bots-instance");
      else expect(spinning, state).toEqual([]);
    }
    const noInstance = readinessReport(input({ bots: bots({ configured: false, authenticated: false, authStatus: null }) }));
    expect(byId(noInstance, "bots-login")?.status).toBe("off");
    const launcherDown = readinessReport(input({ control: { state: "unreachable", url: "u", status: 0, error: "x" } }));
    expect(byId(launcherDown, "mcp")?.status).toBe("unknown");
    expect(launcherDown.checks.some((item) => item.status === "pending")).toBe(false);
  });
});

describe("MCP and settings warnings", () => {
  it("flags servers that reached a session, grouped by name, as an error check", () => {
    const info = devInfo({
      sandbox: { available: true, missing: [], required: true },
      mcpServers: {
        ...devInfo().mcpServers,
        unexpected: [
          { name: "home-mcp", session: "p1/s1.jsonl", signals: ["instructions", "tools"], at: "" },
          { name: "agent-mcp", session: "p1/s1.jsonl", signals: ["pending"], at: "2026-10-14T09:46:27.996Z" },
          { name: "home-mcp", session: "p2/s2.jsonl", signals: ["tools"], at: "" },
        ],
      },
    });
    const warnings = mcpWarnings(info);
    // Both names are denied by now (devInfo): history, so warnings, not errors.
    expect(warnings.filter((warning) => warning.id.startsWith("mcp-unexpected")).map((warning) => [warning.severity, warning.title, warning.items])).toEqual([
      ["warning", "home-mcp reached a Bot session", ["p1/s1.jsonl", "p2/s2.jsonl"]],
      ["warning", "agent-mcp reached a Bot session", ["2026-10-14 09:46 UTC · p1/s1.jsonl"]],
    ]);
    expect(warnings[0]?.detail).toContain("until it restarts");
    const report = readinessReport(input({ control: okControl(info) }));
    expect(byId(report, "mcp")).toMatchObject({ status: "warning", action: "mcp" });
    expect(byId(report, "mcp")?.summary).toContain("2 servers");
    // A name that got through and is not denied yet is an error.
    const fresh = { ...info, mcpServers: { ...info.mcpServers, denied: ["agent-mcp"] } };
    expect(mcpWarnings(fresh)[0]).toMatchObject({ severity: "error", title: "home-mcp reached a Bot session" });
    expect(byId(readinessReport(input({ control: okControl(fresh) })), "mcp")).toMatchObject({ status: "error", blocking: true });
    expect(readinessReport(input({ control: okControl(fresh) })).ready).toBe(false);
    expect(byId(report, "mcp")?.blocking).toBe(false);
    expect(byId(readinessReport(input({ control: okControl(fresh) })), "mcp")?.hint).toContain("home-mcp is not denied yet");
  });

  it("explains shadowed allowed names, widening files, unsafe names and host config", () => {
    const warnings = mcpWarnings(
      devInfo({
        mcpServers: {
          ...devInfo().mcpServers,
          configuredElsewhere: [{ file: "/home/u/.mcp.json", scope: "ancestor", servers: ["home-mcp", "connectors"], allowedNames: ["connectors"] }],
          widening: [
            { file: "/home/u/.mcp.json", keys: ["shadowsAllowed"], names: ["connectors"] },
            { file: "/p/bot/.claude/settings.json", keys: ["enableAllProjectMcpServers", "allowedMcpServers (command/url)"] },
          ],
          unsafeNames: ["evil__name"],
          removedLastEnsure: ["agent-mcp"],
        },
      }),
    );
    expect(warnings.map((warning) => [warning.id, warning.severity])).toEqual([
      ["mcp-shadow:/home/u/.mcp.json", "warning"],
      ["mcp-widening:/p/bot/.claude/settings.json", "warning"],
      ["mcp-unsafe-names", "warning"],
      ["mcp-elsewhere", "info"],
      ["mcp-removed", "info"],
    ]);
    expect(warnings.find((warning) => warning.id === "mcp-elsewhere")?.items).toEqual(["home-mcp in /home/u/.mcp.json"]);
    expect(warnings[1]?.detail).toContain("enableAllProjectMcpServers, allowedMcpServers (command/url)");
  });

  it("a Server settings row says the server's settings were cut off and set aside, with the file, until it is deleted (#195)", () => {
    const file = "~/.openbots/t3/userdata/settings.json.cut-2026-12-14T10-05-03-123Z";
    const info = devInfo({ setAside: [{ file, at: "2026-12-14T10:05:03.123Z" }] });
    const report = readinessReport(input({ control: okControl({ ...info, sandbox: { available: true, missing: [], required: true, reported: true } }), formatTime: () => "today at 10:05 AM" }));
    expect(byId(report, "set-aside")).toMatchObject({ group: "server", status: "warning", title: "Server settings", summary: "They were cut off today at 10:05 AM, so OpenBots kept them aside and started on its defaults.", blocking: false });
    expect(byId(report, "set-aside")?.hint).toBe(`Set your Bots up again, copy back anything else you need from that file, then delete it: ${file}`);
    expect(report.ready).toBe(true);
    const gone = readinessReport(input({ control: okControl({ ...devInfo({ setAside: [] }), sandbox: { available: true, missing: [], required: true, reported: true } }) }));
    expect(byId(gone, "set-aside")).toBeUndefined();
  });

  it("keeps permanent drops visible once, with the problems the last ensure reported", () => {
    const info = devInfo({
      droppedSettings: [{ key: "statusLine", expected: "an object with a string command", at: "2026-10-14T10:00:00.000Z" }],
      problems: [
        "settings.json statusLine dropped permanently: it was not an object with a string command, and Claude ignores the whole file over one invalid value; nothing re-adds it, restore a valid value by hand if it is needed",
        "launcher state reset (unreadable)",
      ],
      unvalidatedSettingsKeys: ["modelOverrides"],
    });
    const warnings = settingsWarnings(info);
    expect(warnings.map((warning) => [warning.severity, warning.title, warning.permanent])).toEqual([
      ["error", "settings.json statusLine dropped permanently", true],
      ["warning", "The last ensure reported a problem", false],
      ["info", "Settings OpenBots can't check", false],
    ]);
    expect(warnings[0]?.detail).toContain("restore a valid value by hand");
    expect(warnings[1]?.detail).toBe("launcher state reset (unreadable)");
    const report = readinessReport(input({ control: okControl({ ...info, sandbox: { available: true, missing: [], required: true, reported: true } }) }));
    expect(report.warnings[0]?.severity).toBe("error");
    expect(byId(report, "mcp")?.status).toBe("ok");
    expect(byId(report, "bots-instance")).toMatchObject({ status: "warning" });
    expect(byId(report, "bots-instance")?.summary).toBe("Their Claude settings: 1 key dropped permanently");
    expect(report.ready).toBe(true);
    const onlyUnvalidated = readinessReport(input({ control: okControl({ ...devInfo({ unvalidatedSettingsKeys: ["x"] }), sandbox: { available: true, missing: [], required: true, reported: true } }) }));
    expect(byId(onlyUnvalidated, "bots-instance")?.status).toBe("ok");
  });
});

describe("a Mac without Apple's command line tools", () => {
  it("the launcher's problem reads as what it means, a warning that keeps the Bots ready", () => {
    const missing = "Apple's command line tools aren't installed, so a Bot's git can't run (nor python3, unless you installed one of your own): run `xcode-select --install` once (no restart needed)";
    const info = devInfo({ problems: [missing, "launcher state reset (unreadable)"] });
    const warnings = settingsWarnings(info);
    expect(warnings.map((warning) => [warning.severity, warning.title, warning.detail])).toEqual([
      ["warning", "A Bot's git can't run on this Mac", missing],
      ["warning", "The last ensure reported a problem", "launcher state reset (unreadable)"],
    ]);
    const report = readinessReport(input({ control: okControl({ ...info, sandbox: { available: true, missing: [], required: true, reported: true } }) }));
    expect(report.ready).toBe(true);
  });
});

describe("text generation warning", () => {
  it("warns when T3 writes titles outside the bots instance, and is quiet on the pin", () => {
    const off = devInfo({ textGeneration: { instanceId: "codex", model: null, botsInstance: false, pinned: false, projectOverrides: [{ projectId: "p", instanceId: "claudeAgent" }], warning: "T3 writes thread titles on codex" } });
    const warning = settingsWarnings(off).find((entry) => entry.id === "text-generation");
    expect(warning).toMatchObject({ severity: "warning", detail: "T3 writes thread titles on codex", items: ["codex", "claudeAgent"] });
    const pinned = devInfo({ textGeneration: { instanceId: "claude-bots", model: "claude-haiku-4-5", botsInstance: true, pinned: true, projectOverrides: [], warning: null } });
    expect(settingsWarnings(pinned).some((entry) => entry.id === "text-generation")).toBe(false);
    expect(settingsWarnings(devInfo()).some((entry) => entry.id === "text-generation")).toBe(false);
  });

  it("titles it by what it is about: a missing instance fails titles, it doesn't move them (FI-09)", () => {
    const titled = (reason: string | null) =>
      settingsWarnings(devInfo({ textGeneration: { instanceId: "claude-bots", model: "claude-haiku-5-5", botsInstance: true, pinned: true, projectOverrides: [], warning: "w", reason: reason as never } })).find((entry) => entry.id === "text-generation")?.title;
    expect(titled("missing")).toBe("Chat titles wait until your Bots are set up");
    expect(titled("disabled")).toBe("Chat titles still run on your Bots' Claude, which is off");
    expect(titled("unresolved")).toBe("Chat titles run on a model this computer doesn't have");
    for (const reason of ["falls-back", "unhardened", "project-overrides", null]) expect(titled(reason), String(reason)).toBe("Chat titles may run outside your Bots' Claude");
  });

  it("with the Bots turned off, says the one step that fixes titles too, never the server's instance words", () => {
    const launcherWords = 'The server\'s text generation instance "claude-bots" is disabled, and the server has no other instance to fall back to, so it still runs a requested title there (the server does not check that the instance is on).';
    const detail = (reason: string) =>
      settingsWarnings(devInfo({ textGeneration: { instanceId: "claude-bots", model: "claude-haiku-5-5", botsInstance: true, pinned: true, projectOverrides: [], warning: launcherWords, reason: reason as never } })).find((entry) => entry.id === "text-generation")?.detail;
    expect(detail("disabled")).toBe("Set up fixes this too.");
    expect(detail("missing")).toBe("Set up fixes this too.");
    // Where titles really go somewhere else, the launcher's sentence names where: kept.
    expect(detail("falls-back")).toBe(launcherWords);
  });
});

describe("more Bots than OpenBots can keep apart", () => {
  const size = (overrides: Record<string, unknown> = {}) => ({ bytes: 1_000_000, written: 1_000_000, limit: 2_097_152, createLimit: 1_835_008, locked: false, lockedFolders: 0, ...overrides });
  const lockedProblem = "Every Bot is stopped from using tools: their safety settings would be 2306743 bytes, more than the 2097152 Claude reads, so OpenBots wrote a lock-down instead (no commands, no files, no apps). Delete Bots or group chats you no longer use, and they work again.";

  it("blocks on the sandbox row while every Bot is locked down, and a Bot's chat says what to do", () => {
    const locked = readinessReport(input({ control: okControl(devInfo({ sandbox: { available: true, missing: [], required: true, reported: true }, settingsLimit: size({ bytes: 2_306_743, locked: true }), problems: [lockedProblem] })) }));
    expect(locked.ready).toBe(false);
    expect(byId(locked, "sandbox")).toMatchObject({ status: "error", blocking: true, summary: LOCKED_DOWN_SUMMARY, hint: LOCKED_DOWN_HINT });
    expect(botRunBlocker(locked)).toMatchObject({ checkId: "sandbox", title: "Too many Bots to keep apart", message: `${LOCKED_DOWN_SUMMARY} ${LOCKED_DOWN_HINT}` });
    // The ensure's own sentence is not repeated as a problem.
    expect(settingsWarnings(devInfo({ settingsLimit: size({ locked: true }), problems: [lockedProblem] })).some((entry) => entry.detail === lockedProblem)).toBe(false);
    const fine = readinessReport(input({ control: okControl(devInfo({ sandbox: { available: true, missing: [], required: true, reported: true }, settingsLimit: size() })) }));
    expect(byId(fine, "sandbox")).toMatchObject({ status: "ok" });
  });

  it("warns that no Bot can be made past the create limit, and names Bots locked down by their own folder", () => {
    expect(settingsWarnings(devInfo({ settingsLimit: size({ bytes: 1_900_000 }) })).find((entry) => entry.id === "bots-full")).toMatchObject({ severity: "warning", title: "No room for another Bot" });
    expect(settingsWarnings(devInfo({ settingsLimit: size() })).some((entry) => entry.id === "bots-full")).toBe(false);
    expect(settingsWarnings(devInfo({ settingsLimit: size({ bytes: 2_306_743, locked: true }) })).some((entry) => entry.id === "bots-full")).toBe(false);
    const folder = settingsWarnings(devInfo({ settingsLimit: size({ lockedFolders: 2 }), problems: ["2 Bots are stopped from using tools: their own safety settings would be larger than Claude reads (a, b). Delete Bots or group chats you no longer use."] }));
    expect(folder.find((entry) => entry.id === "bots-folder-locked")).toMatchObject({ severity: "error", title: "2 Bots can't use their tools" });
    expect(folder.some((entry) => entry.id.startsWith("problem:"))).toBe(false);
    expect(devInfo().settingsLimit).toBeNull();
  });

  it("chooses the create's words by the launcher's code", () => {
    expect(createRefusalWords("bots_limit")).toMatch(/^You have as many Bots as OpenBots can keep safely apart on this computer\. Delete a Bot/);
    expect(createRefusalWords("sandbox_limit")).toMatch(/Delete a Bot you no longer use, then try again\.$/);
    expect(createRefusalWords("bot_exists")).toBeNull();
    expect(createRefusalWords(undefined)).toBeNull();
    // Either code gives the words their link to a Bot to delete; nothing else does.
    expect([isCreateRefusalCode("bots_limit"), isCreateRefusalCode("sandbox_limit"), isCreateRefusalCode("bot_exists"), isCreateRefusalCode(null)]).toEqual([true, true, false, false]);
  });
});

describe("temp isolation warning", () => {
  it("says plainly, once, when some Bots' temp dirs stay open to other Bots (over the per-Bot cap)", () => {
    const problem = "Some Bots' temp dirs aren't isolated: with more than 500 Bots' temp dirs (and leftovers) a Bot is denied only 500, so up to 101 of them stay readable.";
    const over = devInfo({ tempIsolation: { cap: 500, notDenied: 101 }, problems: [problem, "something else"] });
    const warnings = settingsWarnings(over);
    expect(warnings.find((entry) => entry.id === "temp-isolation")).toMatchObject({ severity: "error", title: "Some Bots' temp dirs aren't isolated" });
    expect(warnings.find((entry) => entry.id === "temp-isolation")?.detail).toMatch(/up to 101 of them stay readable and writable to other Bots' shells/);
    expect(warnings.filter((entry) => entry.detail === problem)).toEqual([]);
    expect(warnings.some((entry) => entry.detail === "something else")).toBe(true);
    expect(settingsWarnings(devInfo()).some((entry) => entry.id === "temp-isolation")).toBe(false);
    expect(devInfo().tempIsolation).toEqual({ cap: 0, notDenied: 0 });
  });
});

describe("saved rules that answer nothing", () => {
  it("names each Bot whose rules store is broken or audit altered, and why (step 3 review)", () => {
    const info = devInfo({ savedRules: { broken: [{ botId: "scout", reason: "the rules audit is altered (line 3 breaks the chain)" }] } });
    const warning = settingsWarnings(info).find((entry) => entry.id === "saved-rules:scout");
    expect(warning).toMatchObject({ severity: "warning", title: "scout's saved rules answer nothing" });
    expect(warning?.detail).toMatch(/line 3 breaks the chain/);
    expect(settingsWarnings(devInfo()).some((entry) => entry.id.startsWith("saved-rules:"))).toBe(false);
  });
});

describe("T3's built-in instances warning", () => {
  const instances = (claude: { enabled: boolean; isolated: boolean }, codex = { enabled: false, isolated: true }) => [
    { instanceId: "codex", configured: true, ...codex },
    { instanceId: "claudeAgent", configured: true, ...claude },
  ];

  it("is an error when one runs on the user's own home or a project turns one on, a warning when it runs isolated, info when an off one is not", () => {
    const exposed = devInfo({ builtInInstances: { instances: instances({ enabled: true, isolated: false }), projectOverrides: [], warning: "T3's built-in Claude instance is on" } });
    expect(settingsWarnings(exposed).find((entry) => entry.id === "builtin-instances")).toMatchObject({ severity: "error", title: "The server's built-in Claude or Codex is on", detail: "T3's built-in Claude instance is on", items: ["claudeAgent"] });
    const project = devInfo({ builtInInstances: { instances: instances({ enabled: false, isolated: true }), projectOverrides: [{ projectId: "p1", instanceId: "codex" }], warning: "1 project override turns T3's built-in Codex back on." } });
    expect(settingsWarnings(project).find((entry) => entry.id === "builtin-instances")).toMatchObject({ severity: "error", items: ["codex in project p1"] });
    const isolated = devInfo({ builtInInstances: { instances: instances({ enabled: true, isolated: true }), projectOverrides: [], warning: "on (in the empty home the launcher gave it)" } });
    expect(settingsWarnings(isolated).find((entry) => entry.id === "builtin-instances")?.severity).toBe("warning");
    const old = devInfo({ builtInInstances: { instances: instances({ enabled: false, isolated: false }), projectOverrides: [], warning: "off but still points at your own ~/.claude" } });
    expect(settingsWarnings(old).find((entry) => entry.id === "builtin-instances")).toMatchObject({ severity: "info", title: "The server's built-in Claude or Codex still points at your home", items: ["claudeAgent"] });
  });

  it("is quiet as the launcher writes them, and for an older launcher that does not report them", () => {
    const quiet = devInfo({ builtInInstances: { instances: instances({ enabled: false, isolated: true }), projectOverrides: [], warning: null } });
    expect(settingsWarnings(quiet).some((entry) => entry.id === "builtin-instances")).toBe(false);
    const older = normalizeBotsProviderInfo({ configDir: "/s/claude-bots", settingsPresent: true });
    expect(older.builtInInstances).toEqual({ instances: [], projectOverrides: [], warning: null });
    expect(settingsWarnings(older).some((entry) => entry.id === "builtin-instances")).toBe(false);
  });

  it("normalizes the launcher's answer", () => {
    const info = normalizeBotsProviderInfo({
      configDir: "/s/claude-bots",
      builtInInstances: {
        instances: [{ instanceId: "claudeAgent", enabled: true, configured: false, isolated: "yes" }, { enabled: true }, "x"],
        projectOverrides: [{ projectId: "p", instanceId: "codex" }, { projectId: 1 }],
        warning: "",
      },
    });
    expect(info.builtInInstances).toEqual({ instances: [{ instanceId: "claudeAgent", enabled: true, configured: false, isolated: false }], projectOverrides: [{ projectId: "p", instanceId: "codex" }], warning: null });
  });
});

describe("the server's HOME", () => {
  it("is an info line only when T3 runs with the user's own HOME, and unknown for an older launcher", () => {
    const own = devInfo({ serverHome: { path: "/Users/u", dedicated: false } });
    expect(settingsWarnings(own).find((entry) => entry.id === "server-home")).toMatchObject({ severity: "info", items: ["/Users/u"] });
    const dedicated = devInfo({ serverHome: { path: "/u/.openbots/home", dedicated: true } });
    expect(settingsWarnings(dedicated).some((entry) => entry.id === "server-home")).toBe(false);
    const older = normalizeBotsProviderInfo({ configDir: "/s/claude-bots" });
    expect(older.serverHome).toEqual({ path: null, dedicated: null });
    expect(settingsWarnings(older).some((entry) => entry.id === "server-home")).toBe(false);
    expect(normalizeBotsProviderInfo({ configDir: "/s", serverHome: { path: "/s/home", dedicated: true } }).serverHome).toEqual({ path: "/s/home", dedicated: true });
  });
});

describe("the server's links to other machines and guest sharing", () => {
  const pinned = (fields: Record<string, unknown>) => okControl(devInfo({ sandbox: { available: true, missing: [], required: true, reported: true }, pinnedOff: { on: [], warning: null, ...fields } }));
  const at = (iso: string) => `at ${iso.slice(11, 16)}`;

  it("is a readiness error about the chat server, for every install, not a Claude settings line (QA alpha.12 P2)", () => {
    const on = readinessReport(input({ control: pinned({ on: ["linkedEnvironmentsEnabled"], warning: "The server's links … are on." }) }));
    expect(byId(on, "server-links")).toMatchObject({
      group: "server",
      status: "error",
      blocking: false,
      summary: "Another computer could read your chats and start work here: OpenBots turns them off within a minute.",
    });
    // Bots still run (nothing to block), but Safety and the account menu say so.
    expect(on.ready).toBe(true);
    expect(safetyCheckNeedingLook(on)?.id).toBe("server-links");
    expect(settingsWarnings(devInfo({ pinnedOff: { on: ["linkedEnvironmentsEnabled"], warning: "on" } })).some((entry) => entry.id === "server-links")).toBe(false);
    // No Claude Bots at all (the fake agent, or Codex only): still there.
    const noClaude = readinessReport(input({ bots: bots({ configured: false, enabled: false, authenticated: false, authStatus: "unknown" }), providers: [provider("fake", "acpRegistry")], control: pinned({ on: ["guestSharingEnabled"], warning: "on" }) }));
    expect(byId(noClaude, "server-links")).toMatchObject({ status: "error", summary: "Someone outside could watch your chats: OpenBots turns it off within a minute." });
  });

  it("says when OpenBots last turned it back off (the last day), and is gone when nothing happened", () => {
    const after = readinessReport(input({ formatTime: at, control: pinned({ lastTurnedOffAt: "2026-10-29T11:59:00.000Z", lastKeys: ["linkedEnvironmentsEnabled", "guestSharingEnabled"], turnedOffLastHour: 1 }) }));
    expect(byId(after, "server-links")).toMatchObject({ status: "error", summary: "Another computer could read your chats and start work here, and someone outside could watch your chats: OpenBots turned them off again at 11:59." });
    expect(byId(after, "server-links")?.hint).toMatch(/server's own settings/);
    expect(byId(readinessReport(input({ control: pinned({}) })), "server-links")).toBeUndefined();
    expect(byId(readinessReport(input()), "server-links")).toBeUndefined();
  });

  it("agrees in number like the launcher's words and names both when both are on (review S1)", () => {
    const of = (fields: Record<string, unknown>) => byId(readinessReport(input({ formatTime: at, control: pinned(fields) })), "server-links");
    expect(of({ on: ["linkedEnvironmentsEnabled"], warning: "on" })).toMatchObject({ title: "Links to other machines", summary: "Another computer could read your chats and start work here: OpenBots turns them off within a minute." });
    expect(of({ on: ["guestSharingEnabled"], warning: "on" })?.summary).toBe("Someone outside could watch your chats: OpenBots turns it off within a minute.");
    const both = of({ lastTurnedOffAt: "2026-10-29T11:59:00.000Z", lastKeys: ["linkedEnvironmentsEnabled", "guestSharingEnabled"], turnedOffLastHour: 1 });
    expect(both).toMatchObject({
      title: "Links to other machines and guest sharing",
      summary: "Another computer could read your chats and start work here, and someone outside could watch your chats: OpenBots turned them off again at 11:59.",
    });
    expect(both?.hint).toMatch(/^Something turned links to your other machines and guest sharing on in the server's own settings\. Leave them off there; OpenBots keeps them off either way\.$/);
    const home = devInfo({ pinnedOff: { on: [], warning: null, lastTurnedOffAt: "2026-10-29T11:59:00.000Z", lastKeys: ["linkedEnvironmentsEnabled"], turnedOffLastHour: 3 } });
    expect(serverLinksHomeNotice(home, 0)).toBe("Links to other machines keep turning back on: OpenBots turned them off 3 times in the last hour.");
  });

  it("a pin that fails says restart OpenBots, and reaches where you land after about 2 minutes on (review S3)", () => {
    const since = "2026-10-29T12:00:00.000Z";
    const failing = { on: ["guestSharingEnabled"], warning: "on", pinFailingSince: since };
    const row = byId(readinessReport(input({ control: pinned(failing) })), "server-links");
    expect(row).toMatchObject({ status: "error", summary: "Someone outside could watch your chats: OpenBots couldn't turn it off. Restart OpenBots." });
    expect(row?.hint).toMatch(/Restart OpenBots/);
    const info = devInfo({ pinnedOff: { lastTurnedOffAt: null, lastKeys: [], turnedOffLastHour: 0, ...failing } });
    expect(serverLinksHomeNotice(info, Date.parse(since) + 60_000)).toBeNull();
    expect(serverLinksHomeNotice(info, Date.parse(since) + 2 * 60_000)).toBe("Guest sharing is on and OpenBots couldn't turn it off: restart OpenBots.");
    const links = devInfo({ pinnedOff: { warning: null, lastTurnedOffAt: null, lastKeys: [], turnedOffLastHour: 0, on: ["linkedEnvironmentsEnabled"], pinFailingSince: since } });
    expect(serverLinksHomeNotice(links, Date.parse(since) + 3 * 60_000)).toBe("Links to other machines are on and OpenBots couldn't turn them off: restart OpenBots.");
    // Off again (the setting no longer on): no longer failing words.
    expect(byId(readinessReport(input({ control: pinned({ pinFailingSince: since }) })), "server-links")).toBeUndefined();
    expect(normalizeBotsProviderInfo({ pinnedOff: { on: [], pinFailingSince: since } }).pinnedOff?.pinFailingSince).toBe(since);
  });

  it("reaches where you land only when it keeps coming back: 3 times in an hour", () => {
    const info = (count: number) => devInfo({ pinnedOff: { on: [], warning: null, lastTurnedOffAt: "2026-10-29T11:59:00.000Z", lastKeys: ["guestSharingEnabled"], turnedOffLastHour: count } });
    expect(serverLinksHomeNotice(info(2), 0)).toBeNull();
    expect(serverLinksHomeNotice(info(3), 0)).toBe("Guest sharing keeps turning back on: OpenBots turned it off 3 times in the last hour.");
    expect(serverLinksHomeNotice(null, 0)).toBeNull();
  });

  it("reads an older launcher's answer as nothing turned off", () => {
    expect(normalizeBotsProviderInfo({ pinnedOff: { on: ["guestSharingEnabled", 3], warning: "on" } }).pinnedOff).toEqual({ on: ["guestSharingEnabled"], warning: "on", lastTurnedOffAt: null, lastKeys: [], turnedOffLastHour: 0, pinFailingSince: null });
    expect(normalizeBotsProviderInfo({}).pinnedOff).toEqual({ on: [], warning: null, lastTurnedOffAt: null, lastKeys: [], turnedOffLastHour: 0, pinFailingSince: null });
    expect(normalizeBotsProviderInfo({ pinnedOff: { on: [], lastTurnedOffAt: "2026-10-29T11:59:00.000Z", lastKeys: ["linkedEnvironmentsEnabled"], turnedOffLastHour: 2 } }).pinnedOff).toMatchObject({ lastTurnedOffAt: "2026-10-29T11:59:00.000Z", lastKeys: ["linkedEnvironmentsEnabled"], turnedOffLastHour: 2 });
  });
});

describe("agent browser warning", () => {
  it("is an info line when T3 still lets agents use its browser, and quiet when it does not", () => {
    const on = devInfo({ agentBrowser: { allowed: false, t3Enabled: true, projectOverrides: [], warning: "T3 lets agents drive its preview browser" } });
    expect(settingsWarnings(on).find((entry) => entry.id === "agent-browser")).toMatchObject({ severity: "info", detail: "T3 lets agents drive its preview browser" });
    const off = devInfo({ agentBrowser: { allowed: false, t3Enabled: false, projectOverrides: [], warning: null } });
    expect(settingsWarnings(off).some((entry) => entry.id === "agent-browser")).toBe(false);
  });
});

describe("reviewOptIns", () => {
  it("flags names the policy denies, saw leak, or a host file configures", () => {
    const info = devInfo({
      options: { version: 1, sandbox: "required", userMcpServers: ["weather"] },
      mcpServers: {
        ...devInfo().mcpServers,
        unexpected: [{ name: "home-mcp", session: "p/s.jsonl", signals: ["tools"], at: "t" }],
      },
    });
    const review = reviewOptIns(info, ["home-mcp", "my-server"]);
    expect(review.removed).toEqual(["weather"]);
    expect(review.added).toEqual([
      {
        name: "home-mcp",
        flags: ["reached a Bot session before the policy caught it", "denied today", "configured in /home/u/.mcp.json (every Bot folder inherits it)"],
      },
      { name: "my-server", flags: [] },
    ]);
    expect(reviewOptIns(info, ["weather"])).toEqual({ added: [], removed: [] });
  });
});

describe("parseMcpServerNames", () => {
  it("splits, dedupes and validates names the launcher accepts", () => {
    expect(parseMcpServerNames("weather, agent-mcp\nweather  bad.name t3-code ünicode")).toEqual({
      names: ["weather", "agent-mcp"],
      invalid: ["bad.name", "ünicode"],
      implicit: ["t3-code"],
    });
    expect(parseMcpServerNames("   ")).toEqual({ names: [], invalid: [], implicit: [] });
  });
});

describe("executorCheck (connectors)", () => {
  const status = (overrides: Partial<ExecutorStatus> = {}): ExecutorStatus => ({
    configured: true,
    mode: "managed",
    url: "http://127.0.0.1:4312",
    version: "2.0.0-beta.37",
    reachable: true,
    error: null,
    keyFile: { path: "/home/u/.openbots/executor/secrets/api.key", ok: true, problem: null },
    dataDir: "/home/u/.openbots/executor/data",
    protection: { ok: true, uncovered: [], settings: "present" },
    sidecar: { running: true, pid: 42, restarts: 0, log: "/home/u/.openbots/executor/logs/executor.log" },
    findings: [],
    problems: [],
    ...overrides,
  });
  const run = (executor: Parameters<typeof executorCheck>[0]["executor"]) => executorCheck({ executor, cli: "openbots" });

  it("is never blocking, off until set up (Connect apps sets it up: no command), ok when sound", () => {
    expect(run(undefined)).toMatchObject({ status: "off", blocking: false });
    const off = run({ state: "ok", status: status({ configured: false, mode: null, url: null }) });
    expect(off).toMatchObject({ status: "off", blocking: false, commands: [], action: "connect-apps" });
    expect(run({ state: "ok", status: status() })).toMatchObject({ status: "ok", summary: "managed · 127.0.0.1:4312 · executor 2.0.0-beta.37", action: "connect-apps" });
    expect(run({ state: "ok", status: status({ mode: "fake", url: null, keyFile: null, protection: null, sidecar: null }) })).toMatchObject({ status: "ok", summary: "fake (dev)" });
    // A whole report stays ready with Executor down: Bots run without apps.
    const report = readinessReport(input({ executor: { state: "ok", status: status({ reachable: false, error: "ECONNREFUSED" }) } }));
    expect(report.ready).toBe(true);
    // A managed one starts again from Connect apps (one tap), so no command.
    expect(byId(report, "executor")).toMatchObject({ status: "error", commands: [], action: "connect-apps" });
  });

  it("while the launcher is still getting apps ready it waits, and the account menu asks for nothing", () => {
    const starting = (overrides: Partial<ExecutorStatus> = {}) =>
      ({ state: "ok" as const, status: status({ reachable: false, error: "ECONNREFUSED", turnOn: { state: "starting", error: null, at: null }, ...overrides }) });
    const report = readinessReport(input({ executor: starting() }));
    expect(byId(report, "executor")).toMatchObject({ status: "pending", blocking: false, summary: "Getting ready…" });
    expect(safetyCheckNeedingLook(report)).toBeNull();
    // It failed, or stopped later: said, as before.
    expect(run(starting({ turnOn: { state: "failed", error: "no", at: null } })).status).toBe("error");
    expect(run(starting({ turnOn: { state: "on", error: null, at: null } })).status).toBe("error");
    // Keys Bots could read are never waited out.
    expect(run(starting({ protection: { ok: false, uncovered: ["Read: /srv/keys/api.key"], settings: "present" } })).status).toBe("error");
    expect(run(starting({ keyFile: { path: "/k", ok: false, problem: "readable by others" } })).status).toBe("error");
  });

  it("errors when Bots could read its secrets or the key file is unsafe, warns on host findings", () => {
    expect(run({ state: "ok", status: status({ protection: { ok: false, uncovered: ["Read: /srv/keys/api.key"], settings: "present" } }) })).toMatchObject({ status: "error", action: "ensure-bots" });
    expect(run({ state: "ok", status: status({ keyFile: { path: "/k", ok: false, problem: "readable by group or others (mode 644); chmod 600 it" } }) })).toMatchObject({ status: "error", commands: ["chmod 600 /k"] });
    const codex = run({ state: "ok", status: status({ findings: [{ id: "codex_instances", level: "warn", message: "Codex is enabled next to the Executor vault." }] }) });
    expect(codex.status).toBe("warning");
    expect(codex.hint).toMatch(/Codex Bots can read Executor's vault/);
    expect(run({ state: "error", status: 404, error: "not found" })).toMatchObject({ status: "off", summary: "This version of OpenBots is too old for apps." });
  });

  it("without the sandbox apps are read-only, with the remedy that fits: install the tools, or require the sandbox again (review F5 round 2)", () => {
    const ok = { state: "ok" as const, status: status() };
    const missing = normalizeBotsProviderInfo({ options: { sandbox: "optional" }, sandbox: { available: false, missing: ["bwrap", "socat"], required: false } });
    const installed = normalizeBotsProviderInfo({ options: { sandbox: "optional" }, sandbox: { available: true, missing: [], required: false } });
    const off = executorCheck({ executor: ok, cli: "openbots" }, missing);
    expect(off).toMatchObject({ status: "warning", summary: "managed · 127.0.0.1:4312 · executor 2.0.0-beta.37 · apps are read-only: Bash runs without the sandbox" });
    expect(off.hint).toMatch(/Install bwrap and socat on the computer your Bots live on/);
    // macOS: Seatbelt is part of the OS, so there is nothing to install; where it fails its check, OpenBots runs inside another sandbox.
    const mac = normalizeBotsProviderInfo({ options: { sandbox: "required" }, sandbox: { available: false, missing: ["sandbox-exec (fails the sandbox trial: Seatbelt can't apply a profile here)"], required: true } });
    const macHint = executorCheck({ executor: ok, cli: "openbots" }, mac).hint ?? "";
    expect(macHint).toMatch(/Start OpenBots from a plain Terminal or its service/);
    expect(macHint).not.toMatch(/Install|bubblewrap|bwrap|socat/);
    const optional = executorCheck({ executor: ok, cli: "openbots" }, installed);
    expect(optional.summary).toMatch(/apps are read-only: the sandbox is not required$/);
    expect(optional.hint).toMatch(/Set the sandbox back to required \(Settings › Computer › Sandbox and tools\)/);
    expect(optional.hint).not.toMatch(/Install/);
    // Settings that run commands outside the sandbox: the remedy is removing them.
    for (const key of ["sandbox.excludedCommands", "sandbox.network.allowUnixSockets"]) {
      const escaping = normalizeBotsProviderInfo({ options: { sandbox: "required" }, sandbox: { available: true, missing: [], required: true }, connectors: { sandboxed: false, nonReadAllowed: false, escapes: [key] } });
      const escaped = executorCheck({ executor: ok, cli: "openbots" }, escaping);
      expect(escaped.summary).toMatch(/apps are read-only: the sandbox has exceptions$/);
      expect(escaped.hint).toContain(`Remove ${key} from the bots settings.json`);
    }
  });

  // check-host's finding on every managed install: Executor keeps keys.json 0600 for the owner's user.
  const keysReadable = { id: "executor_keys_readable", level: "warn" as const, message: "/home/u/.openbots/executor/data/keys.json (API key and vault encryption key) is readable by this user." };
  const fresh = { state: "ok" as const, status: status({ findings: [keysReadable], sidecar: { running: true, pid: 42, restarts: 0, log: "/l", keys: { storage: "file", problem: null } } }) };

  it("a new install's keys.json, denied to Bots, warns nowhere a first run looks; Diagnostics still names it", () => {
    const report = readinessReport(input({ executor: fresh }));
    expect(byId(report, "executor")?.status).toBe("ok");
    expect(byId(report, "executor-keys")).toBeUndefined();
    expect(safetyCheckNeedingLook(report)).toBeNull();
    expect(setupWizard(report).steps.flatMap((step) => step.rows).map((row) => row.id)).not.toContain("executor");
    expect(byId(report, "executor")?.hint).toContain("keys.json");
  });

  it("a keys.json Bots are not denied is still a warning (Codex next to the vault too)", () => {
    const exposed = readinessReport(input({ executor: { state: "ok", status: status({ findings: [keysReadable], protection: null }) } }));
    expect(byId(exposed, "executor")?.status).toBe("warning");
    // A safety cue: setup shows it.
    expect(setupWizard(exposed).steps.flatMap((step) => step.rows).map((row) => row.id)).toContain("executor");
    const codex = executorCheck({ executor: { state: "ok", status: status({ findings: [keysReadable, { id: "codex_instances", level: "warn", message: "Codex is enabled next to the Executor vault." }] }) }, cli: "openbots" });
    expect(codex).toMatchObject({ status: "warning", summary: "managed · 127.0.0.1:4312 · executor 2.0.0-beta.37 · Codex is enabled next to the Executor vault." });
  });

  it("a legacy data dir with its keys in the environment warns in Diagnostics only, never in setup or the account menu (review F5 round 2)", () => {
    const legacy = { state: "ok" as const, status: status({ problems: ["This Executor data dir takes its keys from the environment"], sidecar: { running: true, pid: 42, restarts: 0, log: "/l", keys: { storage: "env", problem: "This Executor data dir takes its keys from the environment" } } }) };
    const report = readinessReport(input({ executor: legacy }));
    expect(byId(report, "executor-keys")).toMatchObject({ status: "warning", blocking: false, summary: "This Executor data dir takes its keys from the environment" });
    expect(byId(report, "executor")?.status).toBe("ok");
    expect(safetyCheckNeedingLook(report)).toBeNull();
    expect(setupWizard(report).steps.flatMap((step) => step.rows).map((row) => row.id)).not.toContain("executor-keys");
  });
});

describe("the 80% plan-window warning", () => {
  const window = { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 83, resetsAt: "2026-10-16T16:00:00.000Z", windowDurationMins: 10_080 };
  it("is a readiness warning at 80%, nothing below or without windows", () => {
    const warn = readinessReport(input({ plan: { state: "warn", window, label: "Claude Max", text: "83% of this week's plan used", detail: "Resets Fri 9:00 AM." } }));
    expect(warn.warnings.find((warning) => warning.id === "plan-window")).toEqual({
      id: "plan-window",
      severity: "warning",
      title: "Claude Max: 83% of this week's plan used",
      detail: "Resets Fri 9:00 AM.",
      items: [],
      permanent: false,
    });
    expect(warn.ready).toBe(true);
    expect(planWarning({ state: "ok", window: { ...window, usedPercent: 40 }, label: "Claude Max", text: "40% of this week's plan used", detail: null })).toBeNull();
    expect(planWarning({ state: "not-reported", window: null, label: "Claude", text: "Plan usage: not reported", detail: "Amazon Bedrock does not report plan windows." })).toBeNull();
  });
});

describe("run failures a readiness blocker explains (QA-045)", () => {
  // The launcher's words (`openbots status`: "the sandbox isn't ready"; TOOLS_MISSING's next step), with the command readiness offers.
  const SANDBOX = "Bots can't start until the sandbox is ready. Install bubblewrap and socat, or run npm run t3 -- tools install on the computer your Bots run on, then try again.";
  const TOOLS_MISSING = "Install bubblewrap and socat, or run `openbots tools install` (docs/guide/sandbox-without-root.md). (TOOLS_MISSING)";

  const AUTH = "Claude could not authenticate. For subscription login, run `claude auth login` on this environment's machine, then start a new thread.";
  const SINCE = "2026-10-14T18:50:00.000Z";
  const auth = (at: string, fields: Record<string, unknown> = {}) => ({ instanceId: "claude-bots", failureClass: "provider_error", message: AUTH, at, ...fields });

  it("names the missing sandbox, the reason a Bot session refused to start", () => {
    const report = readinessReport(input({ control: okControl(devInfo()) }));
    expect(botRunBlocker(report, { sandbox: SINCE })).toEqual({ checkId: "sandbox", title: "The sandbox isn't ready", message: SANDBOX, details: TOOLS_MISSING, action: "sandbox", since: SINCE });
    // T3 reported the refused start as a login failure: on the bots instance it reads as the blocker.
    expect(explainRunFailure(auth("2026-10-14T18:55:00.000Z"), botRunBlocker(report, { sandbox: SINCE }), "claude-bots")?.message).toBe(SANDBOX);
  });

  it("says the launcher's status word and next step for missing sandbox tools, word for word (H7)", () => {
    const words = fs.readFileSync(path.join(repoRoot, "apps/openbots/src/statusWords.mjs"), "utf8");
    const step = /^\s*TOOLS_MISSING: "([^"]+)",$/mu.exec(words)?.[1];
    expect(step).toBeTruthy();
    expect(SANDBOX_TOOLS_STATUS).toBe(`${step} (TOOLS_MISSING)`);
    expect(TOOLS_MISSING).toBe(SANDBOX_TOOLS_STATUS);
  });

  it("explains the server's own start failure while the sandbox isn't ready: what 0.1.15 sends when Claude refuses to start (H7)", () => {
    // Captured from a claude-bots turn with no bwrap (claude-stale-session step 1, T3 0.1.15).
    const START_FAILED = "The provider could not start this turn. Retry the turn; if it keeps failing, check the provider setup and server logs.";
    const blocker = botRunBlocker(readinessReport(input({ control: okControl(devInfo()) })), { sandbox: SINCE });
    expect(explainRunFailure(auth("2026-10-14T19:00:00.000Z", { message: START_FAILED }), blocker, "claude-bots")?.message).toBe(SANDBOX);
    // Only that sentence, only for the sandbox: any other blocker, or no blocker, keeps the server's text.
    expect(matchesBlocker("sandbox", START_FAILED)).toBe(true);
    expect(matchesBlocker("bots-login", START_FAILED)).toBe(false);
    expect(matchesBlocker("mcp", START_FAILED)).toBe(false);
    expect(explainRunFailure(auth("2026-10-14T19:00:00.000Z", { message: START_FAILED }), null, "claude-bots")).toBeNull();
    expect(matchesBlocker("sandbox", "The provider event stream closed unexpectedly. Retry the turn; if it keeps failing, check the provider and server logs.")).toBe(false);
  });

  it("explains only a failure from while the blocker stood, with its signature; history keeps its text (R3-013)", () => {
    const blocker = botRunBlocker(readinessReport(input({ control: okControl(devInfo()) })), { sandbox: SINCE });
    // Last week's failure, before the blocker: its own text.
    expect(explainRunFailure(auth("2026-10-07T10:00:00.000Z"), blocker, "claude-bots")).toBeNull();
    // During the blocker, but not what it causes (a provider error, a timeout): its own text.
    expect(explainRunFailure(auth("2026-10-14T19:00:00.000Z", { message: "Provider returned 500: overloaded" }), blocker, "claude-bots")).toBeNull();
    // The sandbox's own words count too; a minute's slack before readiness noticed.
    expect(explainRunFailure(auth("2026-10-14T19:00:00.000Z", { message: "bwrap: setting up uid map: Permission denied" }), blocker, "claude-bots")).not.toBeNull();
    expect(explainRunFailure(auth("2026-10-14T18:49:30.000Z"), blocker, "claude-bots")).not.toBeNull();
    // No start known for the blocker, or no time for the failure: nothing is rewritten.
    expect(explainRunFailure(auth("2026-10-14T19:00:00.000Z"), { ...blocker!, since: null }, "claude-bots")).toBeNull();
    expect(explainRunFailure({ ...auth(""), at: null }, blocker, "claude-bots")).toBeNull();
    expect(matchesBlocker("bots-login", "Not logged in · Please run /login")).toBe(true);
    expect(matchesBlocker("bots-login", "Provider returned 500")).toBe(false);
    expect(matchesBlocker("server", AUTH)).toBe(false);
  });

  it("remembers when readiness first reported a blocker, keeps it while only unverified, drops it once resolved", () => {
    const report = (blocked: ReadonlyArray<string>, unverified: ReadonlyArray<string> = []) => ({ blocked: blocked.map((id) => ({ id })), unverified: unverified.map((id) => ({ id })) });
    const first = trackBlockerSince({}, report(["sandbox"]), SINCE);
    expect(first).toEqual({ sandbox: SINCE });
    expect(trackBlockerSince(first, report(["sandbox"]), "2026-10-14T20:00:00.000Z")).toBe(first);
    // The launcher unreachable for a moment: the sandbox can't be verified, the start stays.
    expect(trackBlockerSince(first, report([], ["sandbox"]), "2026-10-14T20:00:00.000Z")).toBe(first);
    expect(trackBlockerSince(first, report([]), "2026-10-14T20:00:00.000Z")).toEqual({});
    expect(trackBlockerSince(first, report(["sandbox", "bots-login"]), "2026-10-14T20:00:00.000Z")).toEqual({ sandbox: SINCE, "bots-login": "2026-10-14T20:00:00.000Z" });
  });

  it("is nothing when Bots can run, and never explains another instance, a usage limit or a bad request", () => {
    const ready = readinessReport(input());
    expect(ready.blocked).toEqual([]);
    expect(botRunBlocker(ready)).toBeNull();
    expect(botRunBlocker(null)).toBeNull();
    const blocker = botRunBlocker(readinessReport(input({ control: okControl(devInfo()) })), { sandbox: SINCE });
    const during = "2026-10-14T19:00:00.000Z";
    expect(explainRunFailure(auth(during, { instanceId: "fake" }), blocker, "claude-bots")).toBeNull();
    expect(explainRunFailure(auth(during, { failureClass: "usage_limit" }), blocker, "claude-bots")).toBeNull();
    expect(explainRunFailure(auth(during, { failureClass: "validation_error" }), blocker, "claude-bots")).toBeNull();
    expect(explainRunFailure(auth(during), null, "claude-bots")).toBeNull();
  });

  it("puts any other blocker of Bot sessions in the same words, the sandbox first", () => {
    const check = (id: string, title: string, summary: string) => ({ id, group: "bots" as const, title, status: "error" as const, summary, hint: null, commands: [], action: null, blocking: true });
    const login = botRunBlocker({ blocked: [check("bots-login", "Bots login", "Not logged in.")] });
    expect(login).toMatchObject({ checkId: "bots-login", title: "Bots login", message: "Not logged in. See Settings › Models and usage.", alone: "Bots login: Not logged in. See Settings › Models and usage." });
    const both = botRunBlocker({ blocked: [check("bots-login", "Bots login", "Not logged in."), check("sandbox", "Bash sandbox", "Bot sessions refuse to start")] });
    expect(both?.checkId).toBe("sandbox");
    // The server and launcher checks stop everything, not a run: not a run's cause.
    expect(botRunBlocker({ blocked: [check("server", "T3 server", "Offline")] })).toBeNull();
  });
});

describe("pushCheck (ntfy)", () => {
  const info = (fields: Partial<NotificationsInfo> = {}): NotificationsInfo => ({
    config: { ...DEFAULT_PUSH_CONFIG, enabled: true, topic: "openbots-abc" },
    tokenSet: false,
    configured: true,
    worker: { state: "running", detail: null, since: null },
    lastSent: null,
    counts: { sentLastDay: 0, suppressedLastDay: 0 },
    protection: { ok: true, uncovered: [], settings: "present" },
    server: { host: "ntfy.sh", private: false },
    defaultClickOrigin: "http://127.0.0.1:5174",
    problems: [],
    ...fields,
  });
  const run = (push: Parameters<typeof pushCheck>[0]["push"]) => pushCheck({ push, cli: "openbots" });

  it("a browser subscribed to Web Push counts as set up, ntfy or not; a device whose last push failed warns", () => {
    const device = { id: "wps_1", label: "Chrome on Android", endpointHost: "fcm.googleapis.com", createdAt: "x", lastOkAt: null, lastError: null };
    const webOnly = run({ state: "ok", info: info({ configured: false, webPush: { vapidPublicKey: "k", subscriptions: [device] } }) });
    expect(webOnly).toMatchObject({ status: "ok", summary: "1 device" });
    expect(run({ state: "ok", info: info({ webPush: { vapidPublicKey: "k", subscriptions: [device, { ...device, id: "wps_2" }] } }) }).summary).toBe("ntfy · ntfy.sh · 2 devices");
    const failed = run({ state: "ok", info: info({ configured: false, webPush: { vapidPublicKey: "k", subscriptions: [{ ...device, lastError: "the push service refused this launcher's key" }] } }) });
    expect(failed).toMatchObject({ status: "warning" });
    expect(failed.summary).toContain("Chrome on Android");
  });

  it("is off (not counted) until set up, and says how it works honestly", () => {
    expect(run(undefined)).toMatchObject({ status: "off", group: "next" });
    const off = run({ state: "ok", info: info({ configured: false }) });
    expect(off).toMatchObject({ status: "off", action: "notifications" });
    expect(off.hint).toContain("Anyone with the topic name can read it");
    expect(run({ state: "error", status: 404, error: "not found" })).toMatchObject({ status: "off", commands: ["openbots restart"] });
  });

  it("is ok while the worker runs, and never shows the topic", () => {
    const ok = run({ state: "ok", info: info() });
    expect(ok).toMatchObject({ status: "ok", summary: "ntfy · ntfy.sh" });
    expect(JSON.stringify(ok)).not.toContain("openbots-abc");
    expect(run({ state: "ok", info: info({ config: { ...DEFAULT_PUSH_CONFIG, enabled: true, topic: "t", privacy: "title-only" } }) }).summary).toBe("ntfy · ntfy.sh · titles only");
  });

  it("warns about a failed push, a reconnect or a damaged file; errors when Bots could read it or it can't run", () => {
    expect(run({ state: "ok", info: info({ lastSent: { at: "2026-10-14T12:00:00Z", ok: false, error: "ntfy answered 401", test: false } }) })).toMatchObject({
      status: "warning",
      summary: "ntfy · ntfy.sh · the last push failed: ntfy answered 401",
    });
    expect(run({ state: "ok", info: info({ worker: { state: "reconnecting", detail: null, since: null } }) }).status).toBe("warning");
    expect(run({ state: "ok", info: info({ problems: ["the token file is readable by others"] }) }).status).toBe("warning");
    expect(run({ state: "ok", info: info({ protection: { ok: false, uncovered: ["Read: /s/notifications"], settings: "present" } }) })).toMatchObject({ status: "error", action: "ensure-bots" });
    expect(run({ state: "ok", info: info({ worker: { state: "unavailable", detail: "no T3 session", since: null } }) }).status).toBe("error");
  });

  it("joins the report without counting while off", () => {
    const report = readinessReport(input({ push: { state: "ok", info: info({ configured: false }) } }));
    expect(report.checks.at(-1)?.id).toBe("push");
    expect(report.checks.filter((item) => item.status !== "off").some((item) => item.id === "push")).toBe(false);
  });
});

describe("safetyCheckNeedingLook (design review of M1: the account menu keeps Readiness while a safety check warns)", () => {
  const item = (id: string, status: ReadinessCheck["status"]): ReadinessCheck => ({ id, group: "bots", title: id, status, summary: "" }) as ReadinessCheck;
  it("finds a sandbox or apps check that warns or fails, even when Bots can run", () => {
    expect(safetyCheckNeedingLook({ checks: [item("server", "ok"), item("sandbox", "warning"), item("executor", "ok")] })?.id).toBe("sandbox");
    expect(safetyCheckNeedingLook({ checks: [item("sandbox", "ok"), item("executor", "error")] })?.id).toBe("executor");
  });
  it("is null while both are fine, or off, and ignores other checks that warn", () => {
    expect(safetyCheckNeedingLook({ checks: [item("sandbox", "ok"), item("executor", "off"), item("push", "warning"), item("mcp", "warning")] })).toBeNull();
  });
});
