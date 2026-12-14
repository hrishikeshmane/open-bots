// The web app's Sandbox row when AppArmor's user-namespace rule (Ubuntu 23.10+) stops the Bots'
// sandbox: the launcher sends the one step (apps/openbots/src/control/sandbox.mjs sandboxFix) and
// the row, the setup screen and a refused run all say that same command.
import type { BotsProviderStatus, ProviderView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { normalizeBotsProviderInfo, sandboxFixOf, type BotsProviderInfo } from "../control/index.ts";
import { botRunBlocker, readinessReport, SANDBOX_APPARMOR_SUMMARY, type ReadinessInput } from "./index.ts";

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
    expect(blocker?.message).toBe(`Bots can't start until the sandbox is ready: this computer's AppArmor blocks it. Run ${STEP} once on the computer your Bots run on, then try again.`);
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
