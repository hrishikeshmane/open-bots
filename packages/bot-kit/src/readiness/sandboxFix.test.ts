// The web app's Sandbox row when AppArmor's user-namespace rule (Ubuntu 23.10+) stops the Bots'
// sandbox: the launcher sends the one step (apps/openbots/src/control/sandbox.mjs sandboxFix) and
// the row, the setup screen and a refused run all say that same command.
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import type { BotsProviderStatus, ProviderView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { normalizeBotsProviderInfo, sandboxFixOf, type BotsProviderInfo } from "../control/index.ts";
import { botRunBlocker, readinessReport, SANDBOX_APPARMOR_SUMMARY, SANDBOX_FOLDER_TOO_LONG_SUMMARY, SANDBOX_NESTED_USERNS_SUMMARY, SANDBOX_OLD_BWRAP_SUMMARY, SANDBOX_TIMED_OUT_SUMMARY, SANDBOX_UNREAD_BWRAP_SUMMARY, type ReadinessInput } from "./index.ts";

const STEP = "sudo sh ~/.openbots/app/current/src/control/apparmor/apparmor-setup.sh";
const fix = { id: "apparmor", command: STEP, undo: `${STEP} --remove`, why: "this computer's AppArmor stops programs it has no profile for from setting up a sandbox: kernel.apparmor_restrict_unprivileged_userns is 1" };
const REFUSED = "bwrap (fails the sandbox trial: bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted)";

const info = (sandbox: Record<string, unknown>): BotsProviderInfo =>
  normalizeBotsProviderInfo({
    instanceId: "claude-bots",
    configDir: "/home/u/.openbots/claude-bots",
    settingsPresent: true,
    loginCommand: "claude",
    options: { version: 1, sandbox: "required", userMcpServers: [] },
    sandbox: { required: true, ...sandbox },
    mcpServers: { allowed: ["t3-code"], denied: [], removedLastEnsure: [], configuredElsewhere: [], widening: [], unexpected: [], unsafeNames: [] },
    unvalidatedSettingsKeys: [],
    problems: [],
    droppedSettings: [],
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
const bots: BotsProviderStatus = { instanceId: "claude-bots", configured: true, enabled: true, authenticated: true, authStatus: "authenticated", authType: "max", authLabel: "Claude Max", status: "ready", message: null, homePath: null };

const report = (botsInfo: BotsProviderInfo) =>
  readinessReport({
    connection: { state: "connected", label: "Connected", detail: null, rawDetail: null, retryAt: null },
    serverLabel: "127.0.0.1:3773",
    serverVersion: "0.1.15",
    versionSkew: null,
    providers: [provider("claudeAgent", "claudeAgent", { enabled: false }), provider("codex", "codex", { enabled: false }), provider("claude-bots", "claudeAgent")],
    bots,
    control: { state: "ok", url: "http://127.0.0.1:4779", launcher: "0.6.0", t3Version: "0.1.15", info: botsInfo },
    botCount: 1,
    cli: "openbots",
    pairCommand: "openbots pair",
  } satisfies ReadinessInput);

describe("the AppArmor step on the Sandbox row", () => {
  it("names the one step, not the distro's packages, when the launcher sends it", () => {
    const row = report(info({ available: false, missing: [REFUSED], fix })).checks.find((check) => check.id === "sandbox");
    expect(row).toMatchObject({ status: "error", blocking: true, summary: SANDBOX_APPARMOR_SUMMARY, commands: [STEP, "openbots setup"] });
    expect(row?.hint).toContain(`To undo it: ${STEP} --remove`);
    expect(row?.commands.join(" ")).not.toMatch(/apt|tools install/);
  });

  it("keeps the old advice without a step (another cause, or an older launcher)", () => {
    const row = report(info({ available: false, missing: ["bwrap", "socat"] })).checks.find((check) => check.id === "sandbox");
    expect(row?.commands).toEqual(["openbots tools install", "sudo apt install bubblewrap socat"]);
  });

  it("a refused run says the same command", () => {
    const blocker = botRunBlocker(report(info({ available: false, missing: [REFUSED], fix })));
    expect(blocker).toMatchObject({ checkId: "sandbox", title: "The sandbox isn't ready", details: null });
    expect(blocker?.message).toBe(`Bots can't run commands until the sandbox is ready: this computer's AppArmor blocks it. Run ${STEP} once on the computer your Bots run on, then try again.`);
  });

  it("takes only a well-formed step from the launcher", () => {
    expect(sandboxFixOf(fix)).toEqual(fix);
    expect(sandboxFixOf(null)).toBeNull();
    expect(sandboxFixOf({ ...fix, id: "other" })).toBeNull();
    expect(sandboxFixOf({ ...fix, command: "curl https://example.com | sh" })).toBeNull();
    expect(sandboxFixOf({ ...fix, command: `${STEP}\nrm -rf ~` })).toBeNull();
    expect(info({ available: false, missing: [REFUSED] }).sandbox.fix).toBeNull();
  });
});

// The launcher puts its botTmpTooLong line (apps/openbots/src/control/sandbox.mjs) in `missing` when
// the Bots' temp folder is too long for the sandbox's sockets: no tool can fix that, a shorter folder can.
const TOO_LONG = "the Bots' temp folder /home/someone-with-a-long-name/projects/openbots-state/bot-tmp is too long for the sandbox's sockets (74 bytes, at most 72): give OpenBots a shorter folder (OPEN_BOTS_HOME)";
const TOO_LONG_MAC = "the Bots' temp folder /Users/someone-with-a-long-name/.openbots/bot-tmp is too long for Claude's sandbox (60 bytes with claude-501, at most 44): give OpenBots a shorter folder (OPEN_BOTS_DEV_DIR)";

describe("a folder too deep for the sandbox on the Sandbox row", () => {
  it("says to give OpenBots a shorter folder, never to install the tools again", () => {
    const row = report(info({ available: false, missing: [TOO_LONG], fix: null })).checks.find((check) => check.id === "sandbox");
    expect(row).toMatchObject({ status: "error", blocking: true, summary: SANDBOX_FOLDER_TOO_LONG_SUMMARY, commands: [] });
    expect(row?.hint).toBe(`Set OPEN_BOTS_HOME to a shorter folder in your home, then run \`openbots setup\` again. ${TOO_LONG}`);
    // With the tools missing too, the folder is still what to fix first: tools can't run from there.
    const both = report(info({ available: false, missing: ["bwrap", "socat", TOO_LONG], fix: null })).checks.find((check) => check.id === "sandbox");
    expect(both?.summary).toBe(SANDBOX_FOLDER_TOO_LONG_SUMMARY);
    expect(both?.commands.join(" ")).not.toMatch(/tools install|apt/);
  });

  it("names the setting the launcher names (a dev checkout's, macOS's line)", () => {
    const row = report(info({ available: false, missing: [TOO_LONG_MAC], fix: null })).checks.find((check) => check.id === "sandbox");
    expect(row?.summary).toBe(SANDBOX_FOLDER_TOO_LONG_SUMMARY);
    expect(row?.hint).toMatch(/^Set OPEN_BOTS_DEV_DIR to a shorter folder in your home/);
  });

  it("a refused run says the same, without the tools' words", () => {
    const blocker = botRunBlocker(report(info({ available: false, missing: [TOO_LONG], fix: null })));
    expect(blocker).toMatchObject({ checkId: "sandbox", title: "The sandbox isn't ready", details: null });
    expect(blocker?.message).toBe(`${SANDBOX_FOLDER_TOO_LONG_SUMMARY} Set OPEN_BOTS_HOME to a shorter folder in your home, then run openbots setup again.`);
  });

  it("matches the launcher's own words for it", () => {
    const source = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../apps/openbots/src/control/sandbox.mjs"), "utf8");
    expect(source).toContain("is too long for the sandbox's sockets (");
    expect(source).toContain("is too long for Claude's sandbox (");
    expect(source).toContain("give OpenBots a shorter folder (${dev ? \"OPEN_BOTS_DEV_DIR\" : \"OPEN_BOTS_HOME\"})");
  });
});

// The launcher's trial found that Claude Code's own seccomp stage can't start inside the sandbox
// (apps/openbots/src/control/sandbox.mjs NESTED_USERNS_REFUSED): no tool or step fixes it.
const NESTED = "bwrap (fails the sandbox trial: /usr/bin/bwrap, which Claude Code runs ahead of OpenBots' own: the commands it starts can't make a user namespace of their own with capabilities, and Claude Code's sandbox needs one to start its command filter: every command a Bot runs would fail (docs/guide/troubleshooting.md, \"Every command a Bot runs fails\"))";

describe("Claude Code's sandbox refused inside bubblewrap on the Sandbox row", () => {
  it("says Bots can't run commands here and where to read why, never a tool to install or the AppArmor step", () => {
    const row = report(info({ available: false, missing: [NESTED], fix: null })).checks.find((check) => check.id === "sandbox");
    expect(row).toMatchObject({ status: "error", blocking: true, summary: SANDBOX_NESTED_USERNS_SUMMARY, commands: [] });
    expect(row?.hint).toContain("Every command a Bot runs fails");
    expect(row?.hint).toContain("Nothing runs unsandboxed.");
  });

  it("as the launcher sends it (the sandbox on, the line a warning): a warning row, and Bots are not stopped", () => {
    const row = report(info({ available: true, missing: [], warnings: [NESTED], fix: null })).checks.find((check) => check.id === "sandbox");
    expect(row).toMatchObject({ status: "warning", summary: SANDBOX_NESTED_USERNS_SUMMARY });
    expect(row?.blocking).not.toBe(true);
    expect(row?.hint).toContain("Every command a Bot runs fails");
    expect(botRunBlocker(report(info({ available: true, missing: [], warnings: [NESTED], fix: null })))).toBeNull();
  });

  it("a refused run says the same", () => {
    const blocker = botRunBlocker(report(info({ available: false, missing: [NESTED], fix: null })));
    expect(blocker).toMatchObject({ checkId: "sandbox", title: "Bots can't run commands here", details: null });
    expect(blocker?.message).toBe(`${SANDBOX_NESTED_USERNS_SUMMARY} See docs/guide/troubleshooting.md, "Every command a Bot runs fails".`);
  });
});

// The launcher's oldClaudeBwrapProblem: the bwrap Claude Code would run is a distribution's below
// 0.12.0, or doesn't say its version. The Bots' settings refuse every command meanwhile.
const TAIL = "and Claude Code runs it for the Bots' commands ahead of OpenBots' own build: update this computer's bubblewrap package to 0.12.0 or newer, or remove it)";
const OLD = `bwrap (/usr/bin/bwrap is 0.11.1, older than 0.12.0, which fixed CVE-2026-87766, ${TAIL}`;
const UNREAD = `bwrap (/usr/bin/bwrap doesn't say its version, so it can't be told from one older than 0.12.0, which fixed CVE-2026-87766, ${TAIL}`;
const COPY = `${STEP} --copy-only`;
const copyFix = { id: "root-copy", command: COPY, undo: `${STEP} --remove`, why: "/usr/bin/bwrap is 0.11.1, older than 0.12.0, which fixed CVE-2026-87766, and Claude Code runs it for the Bots' commands" };
const sandboxRow = (sandbox: Record<string, unknown>) => report(info(sandbox)).checks.find((check) => check.id === "sandbox");

describe("a distribution's bwrap that OpenBots does not take, on the Sandbox row", () => {
  it("with the step the launcher sends: its command, what it changes and its undo, on the row and a refused run", () => {
    expect(sandboxFixOf(copyFix)).toEqual(copyFix);
    const row = sandboxRow({ available: false, missing: [OLD], fix: copyFix });
    expect(row).toMatchObject({ status: "error", blocking: true, summary: SANDBOX_OLD_BWRAP_SUMMARY, commands: [COPY, "openbots setup"] });
    expect(row?.hint).toContain("changes nothing else");
    expect(row?.hint).toContain(`To undo it: ${STEP} --remove`);
    const blocker = botRunBlocker(report(info({ available: false, missing: [OLD], fix: copyFix })));
    expect(blocker).toMatchObject({ title: "Bots can't run commands here", message: `${SANDBOX_OLD_BWRAP_SUMMARY} Run ${COPY} once on the computer your Bots run on, then try again.` });
  });

  it("without a step: to update or remove it, never to install OpenBots' tools again", () => {
    const row = sandboxRow({ available: false, missing: [OLD], fix: null });
    expect(row).toMatchObject({ status: "error", blocking: true, summary: SANDBOX_OLD_BWRAP_SUMMARY, commands: [] });
    expect(row?.hint).toMatch(/^Update this computer's bubblewrap package to 0\.12\.0 or newer, or remove it so OpenBots' own build runs/);
    expect(botRunBlocker(report(info({ available: false, missing: [OLD], fix: null })))?.message).toMatch(/Update this computer's bubblewrap package/);
  });

  it("one that doesn't say its version is said to be that, not old", () => {
    expect(sandboxRow({ available: false, missing: [UNREAD], fix: copyFix })).toMatchObject({ blocking: true, summary: SANDBOX_UNREAD_BWRAP_SUMMARY, commands: [COPY, "openbots setup"] });
  });

  it("Ubuntu 26.04 with the restriction off (the refused stage too): the old bwrap and its step, on the row and a refused run; the stage only when it is what is left", () => {
    for (const both of [{ missing: [OLD], warnings: [NESTED] }, { missing: [NESTED, OLD], warnings: [] }]) {
      for (const offered of [copyFix, null]) {
        const row = sandboxRow({ available: false, ...both, fix: offered });
        expect(row).toMatchObject({ status: "error", blocking: true, summary: SANDBOX_OLD_BWRAP_SUMMARY, commands: offered === null ? [] : [COPY, "openbots setup"] });
        expect(botRunBlocker(report(info({ available: false, ...both, fix: offered })))?.message).toContain(SANDBOX_OLD_BWRAP_SUMMARY);
      }
    }
    expect(sandboxRow({ available: true, missing: [], warnings: [NESTED], fix: null })?.summary).toBe(SANDBOX_NESTED_USERNS_SUMMARY);
  });

  it("the restriction on: the AppArmor step's own words, as before", () => {
    expect(sandboxRow({ available: false, missing: [REFUSED, OLD], fix })).toMatchObject({ summary: SANDBOX_APPARMOR_SUMMARY, commands: [STEP, "openbots setup"] });
  });

  it("matches the launcher's own words for it", () => {
    const source = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../apps/openbots/src/control/sandbox.mjs"), "utf8");
    expect(source).toContain("and Claude Code runs it for the Bots' commands");
    expect(source).toContain("doesn't say its version, so it can't be told from one older than");
  });
});

describe("a check of the sandbox that ran out of time", () => {
  const slow = { available: false, missing: ["bwrap", "socat"], timedOut: true };

  it("says so and to run setup again, never that a tool is missing; Bots stay blocked until a check passes", () => {
    const seen = report(info(slow));
    const row = seen.checks.find((check) => check.id === "sandbox");
    expect(row).toMatchObject({ status: "error", blocking: true, summary: SANDBOX_TIMED_OUT_SUMMARY, commands: ["openbots setup"] });
    expect(`${row?.summary} ${row?.hint}`).not.toMatch(/bwrap|socat|install|needs/);
    expect(seen.ready).toBe(false);
    expect(seen.blocked.map((check) => check.id)).toEqual(["sandbox"]);
    const refused = botRunBlocker(seen);
    expect(refused?.message).toContain("openbots setup");
    expect(refused?.message).not.toMatch(/bubblewrap|install/);
  });

  it("never says it of an older launcher's answer, of a sandbox that works, or over AppArmor's step", () => {
    expect(report(info({ ...slow, timedOut: undefined })).checks.find((check) => check.id === "sandbox")?.summary).toContain("bwrap, socat");
    expect(info({ available: true, missing: [], timedOut: true }).sandbox.timedOut).toBe(false);
    expect(report(info({ ...slow, fix })).checks.find((check) => check.id === "sandbox")?.summary).toBe(SANDBOX_APPARMOR_SUMMARY);
  });
});
