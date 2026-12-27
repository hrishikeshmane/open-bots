// @effect-diagnostics-next-line nodeBuiltinImport:off
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import { normalizeCodexBotsInfo } from "../control/codexBots.ts";
import { CODEX_VERIFY_COMMAND, CODEX_WRAPPER_GUIDE, codexBotBlocker, codexReadinessChecks, codexReadinessWarnings, codexRunBlocker, codexWarningsOf, type CodexReadinessInput } from "./codex.ts";

const status = (over: Partial<CodexReadinessInput["status"]> = {}): CodexReadinessInput["status"] => ({
  instanceId: "codex-bots",
  configured: true,
  enabled: true,
  authenticated: true,
  authStatus: "authenticated",
  authType: null,
  authLabel: "Amazon Bedrock",
  status: "ready",
  message: null,
  homePath: "/s/codex-bots",
  ...over,
});
const info = (over: Record<string, unknown> = {}) =>
  normalizeCodexBotsInfo({ codexHome: "/s/codex-bots", configPresent: true, loginCommand: "CODEX_HOME=/s/codex-bots codex login", sandbox: { available: true, problem: null }, verified: { state: "verified", reason: null, stamp: { codexVersion: "0.162.1" } }, ...over });
const input = (over: Partial<CodexReadinessInput> = {}): CodexReadinessInput => ({ connected: true, status: status(), probe: { state: "ok", info: info() }, ...over });
const byId = (checks: ReturnType<typeof codexReadinessChecks>) => Object.fromEntries(checks.map((c) => [c.id, c]));

describe("codexReadinessChecks", () => {
  it("is all ok for a set-up, logged-in instance with a working sandbox, and never blocks the report", () => {
    const checks = codexReadinessChecks(input());
    expect(checks.map((c) => [c.id, c.status])).toEqual([
      ["codex-bots-instance", "ok"],
      ["codex-bots-login", "ok"],
      ["codex-sandbox", "ok"],
      ["codex-approvals", "ok"],
    ]);
    expect(checks.every((c) => c.blocking === false)).toBe(true);
    expect(byId(checks)["codex-bots-login"]!.summary).toMatch(/Bedrock/);
    expect(codexRunBlocker(checks)).toBeNull();
  });

  it("says the Codex Bots' setup in a person's words: no instance id, no folder path", () => {
    const row = byId(codexReadinessChecks(input()))["codex-bots-instance"]!;
    expect(row.summary).toBe("Ready, with Codex settings of their own.");
    expect(`${row.summary} ${row.hint ?? ""}`).not.toMatch(/codex-bots|\/s\//);
  });
  it("asks for Set up before the config exists, then before T3 has the instance", () => {
    expect(byId(codexReadinessChecks(input({ probe: { state: "ok", info: info({ configPresent: false }) } })))["codex-bots-instance"]).toMatchObject({ status: "todo", action: "ensure-codex-bots" });
    expect(byId(codexReadinessChecks(input({ status: status({ configured: false }) })))["codex-bots-instance"]).toMatchObject({ status: "todo", action: "ensure-codex-bots" });
    // Plain words, no instance ids (QA MVP).
    for (const checks of [codexReadinessChecks(input({ probe: { state: "ok", info: info({ configPresent: false }) } })), codexReadinessChecks(input({ status: status({ configured: false }) }))]) {
      for (const id of ["codex-bots-instance", "codex-bots-login"]) expect(byId(checks)[id]!.summary).not.toMatch(/codex-bots|instance|CODEX_HOME/);
    }
  });
  it("flags a CODEX_HOME other than the launcher's (that would be ~/.codex)", () => {
    const check = byId(codexReadinessChecks(input({ status: status({ homePath: "/home/u/.codex" }) })))["codex-bots-instance"]!;
    expect(check.status).toBe("error");
    expect(check.summary).toMatch(/\/home\/u\/\.codex/);
  });
  it("blocks Codex Bots while T3's entry differs from the managed one (other launch args, a shadow home…)", () => {
    const checks = codexReadinessChecks(input({ instanceProblem: "its launch args are not the managed ones" }));
    expect(byId(checks)["codex-bots-instance"]).toMatchObject({ status: "error", action: "ensure-codex-bots" });
    expect(byId(checks)["codex-bots-instance"]!.summary).toMatch(/launch args/);
    expect(codexRunBlocker(checks)).toMatchObject({ checkId: "codex-bots-instance" });
    expect(byId(codexReadinessChecks(input({ instanceProblem: null })))["codex-bots-instance"]!.status).toBe("ok");
  });
  it("a Codex older than Codex Bots need is not ready: it says too old and how to update, and stops their sessions", () => {
    const old = info({ tooOld: { version: "0.144.3", floor: "0.166.0" } });
    expect(old.tooOld).toEqual({ version: "0.144.3", floor: "0.166.0" });
    const checks = codexReadinessChecks(input({ probe: { state: "ok", info: old } }));
    expect(byId(checks)["codex-bots-instance"]).toMatchObject({ status: "error", summary: "Codex 0.144.3 is too old for Bots: they need Codex 0.166.0 or newer.", action: "ensure-codex-bots" });
    expect(byId(checks)["codex-bots-instance"]!.hint).toMatch(/Update Codex .*then Re-check/u);
    expect(codexRunBlocker(checks)).toMatchObject({ checkId: "codex-bots-instance", message: expect.stringMatching(/too old for Bots/u) });
    // An odd or empty answer from the launcher is "not known", never "too old".
    for (const tooOld of [null, {}, { version: "", floor: "0.166.0" }, { version: "0.144.3" }, "0.144.3"]) expect(info({ tooOld }).tooOld).toBeNull();
    expect(byId(codexReadinessChecks(input()))["codex-bots-instance"]!.status).toBe("ok");
    // Set up first, and a dev launcher that keeps Codex off on purpose stays "off": too old matters only where Codex Bots would run.
    expect(byId(codexReadinessChecks(input({ probe: { state: "ok", info: info({ tooOld: { version: "0.144.3", floor: "0.166.0" }, configPresent: false }) } })))["codex-bots-instance"]!.status).toBe("todo");
    expect(byId(codexReadinessChecks(input({ status: status({ enabled: false }), probe: { state: "ok", info: info({ tooOld: { version: "0.144.3", floor: "0.166.0" }, devWithCodex: false }) } })))["codex-bots-instance"]!.status).toBe("off");
  });
  it("gives the login command (never ~/.codex) and a re-check when not logged in", () => {
    const check = byId(codexReadinessChecks(input({ status: status({ authenticated: false, authStatus: "unauthenticated" }) })))["codex-bots-login"]!;
    expect(check).toMatchObject({ status: "error", action: "refresh-codex-bots", commands: ["CODEX_HOME=/s/codex-bots codex login"] });
  });
  it("says when the sign-in is the person's own, and gives their own command when it isn't accepted", () => {
    const shared = info({ sharedSignIn: true, loginCommand: "codex login" });
    const login = (over: Partial<CodexReadinessInput["status"]>, report = shared) => byId(codexReadinessChecks(input({ status: status(over), probe: { state: "ok", info: report } })))["codex-bots-login"]!;
    expect(login({ authLabel: "ChatGPT Plus" })).toMatchObject({ status: "ok", summary: "ChatGPT Plus. Your own Codex sign-in, shared with your Bots." });
    expect(login({ authLabel: "ChatGPT Plus" }, info()).summary).toBe("ChatGPT Plus");
    // Another provider's sign-in isn't the one that is shared.
    expect(login({ authLabel: "Amazon Bedrock" }).summary).toBe("Amazon Bedrock");
    expect(login({ authenticated: false, authStatus: "unauthenticated" })).toMatchObject({ status: "error", summary: "Your own Codex sign-in, which your Bots use, isn't accepted.", commands: ["codex login"], action: "refresh-codex-bots" });
  });
  it("not signed in: says the person's own sign-in would do, or why theirs can't be used", () => {
    const login = (over: Record<string, unknown>) => byId(codexReadinessChecks(input({ status: status({ authenticated: false, authStatus: "unauthenticated" }), probe: { state: "ok", info: info(over) } })))["codex-bots-login"]!;
    expect(login({}).summary).toBe("Codex isn't signed in for your Bots.");
    expect(login({}).hint).toMatch(/Once your own Codex is signed in here, your Bots use that sign-in instead .*system keyring/);
    expect(login({ signInUnshareable: true }).hint).toMatch(/Your own Codex sign-in can't be used: OpenBots can't keep Bots out of the folder/);
  });
  it("blocks Codex Bots on a sandbox that does not run, with no opt-out", () => {
    const checks = codexReadinessChecks(input({ probe: { state: "ok", info: info({ sandbox: { available: false, problem: "bwrap: no user namespaces" } }) } }));
    expect(byId(checks)["codex-sandbox"]).toMatchObject({ status: "error" });
    expect(codexRunBlocker(checks)).toMatchObject({ checkId: "codex-sandbox" });
  });
  it("says what to do about a wrapper that can't start for Bots, in plain words; the setting, its own words and the guide are in the opened row", () => {
    const checks = codexReadinessChecks(input({ probe: { state: "ok", info: info({ sandbox: { available: false, problem: "corp-tool: no install in /s/home/.corp-tool", wrapperStuck: true } }) } }));
    const row = byId(checks)["codex-sandbox"]!;
    expect(row).toMatchObject({ status: "error", title: "Codex can't start", action: "refresh-codex-bots", guide: CODEX_WRAPPER_GUIDE });
    expect(row.summary).toBe("Your Codex needs one more setting before Bots can use it.");
    expect(row.hint).toMatch(/OPEN_BOTS_HOME_POINTERS in config\/host\.env.*Claude Bots are not affected.*The wrapper said: corp-tool: no install in \/s\/home\/\.corp-tool$/);
    expect(`${row.summary} ${row.hint}`).not.toMatch(/sandbox|namespaces|CODEX_HOME/i);
    // A chat says it in a line, and a refused message in less; it never blocks the report, so Claude Bots go on.
    expect(codexRunBlocker(checks)).toMatchObject({
      title: "Codex can't start",
      message: "Your Codex needs one more setting before Bots can use it. See Settings › Models and usage › Codex.",
      alone: "Codex can't start. See Settings › Models and usage › Codex.",
    });
    expect(row.blocking).toBe(false);
    expect(byId(codexReadinessChecks(input({ probe: { state: "ok", info: info({ sandbox: { available: false, problem: "bwrap: no user namespaces" } }) } })))["codex-sandbox"]!.guide).toBeUndefined();
  });
  it("never says a blocker's title again under it, and says it where it stands alone", () => {
    const sandbox = (over: Record<string, unknown>) => input({ probe: { state: "ok", info: info({ sandbox: { available: false, problem: "bwrap: no user namespaces", ...over } }) } });
    const blockers = [
      sandbox({}),
      sandbox({ refused: true }),
      sandbox({ wrapperStuck: true }),
      input({ status: status({ configured: false }) }),
      input({ status: status({ enabled: false }) }),
      input({ instanceProblem: "another binaryPath" }),
      input({ status: status({ authenticated: false, authStatus: "unauthenticated" }) }),
    ].map((report) => codexRunBlocker(codexReadinessChecks(report))!);
    expect(new Set(blockers.map((blocker) => blocker.checkId))).toEqual(new Set(["codex-sandbox", "codex-bots-instance", "codex-bots-login"]));
    for (const blocker of blockers) {
      expect(blocker.message).not.toContain(blocker.title);
      expect(blocker.alone!.split(blocker.title)).toHaveLength(2);
    }
    expect(blockers[0]).toMatchObject({ message: "Unavailable: bwrap: no user namespaces. See Settings › Models and usage › Codex.", alone: "Codex sandbox unavailable: bwrap: no user namespaces. See Settings › Models and usage › Codex." });
  });
  it("sends the wrapper's guide to a section that is there", () => {
    const [file, anchor] = CODEX_WRAPPER_GUIDE.split("/blob/main/")[1]!.split("#");
    const guide = readFileSync(new URL(`../../../../${file}`, import.meta.url), "utf8");
    const anchors = [...guide.matchAll(/^#+ (.+)$/gm)].map((heading) => heading[1]!.toLowerCase().replace(/[^\w\- ]/g, "").replace(/ /g, "-"));
    expect(anchors).toContain(anchor);
  });
  it("says every Codex Bot is stopped, with the launcher's words, when the sandbox tool Codex would run is refused", () => {
    const problem = "/usr/bin/bwrap is 0.9.0, older than 0.12.0, and Codex would run it for the Bots' commands: update this computer's bubblewrap package";
    const checks = codexReadinessChecks(input({ probe: { state: "ok", info: info({ sandbox: { available: false, problem, refused: true } }) } }));
    expect(byId(checks)["codex-sandbox"]).toMatchObject({ status: "error", summary: `Codex Bots are stopped: ${problem}.` });
    expect(byId(checks)["codex-sandbox"]!.hint).not.toMatch(/user namespaces/);
    expect(codexRunBlocker(checks)?.message).toContain("/usr/bin/bwrap is 0.9.0");
  });
  it("says Allow once only, and how to fix it, while the offline checks haven't passed on the installed Codex (FI-04)", () => {
    const unverified = byId(codexReadinessChecks(input({ probe: { state: "ok", info: info({ verified: {} }) } })))["codex-approvals"]!;
    expect(unverified).toMatchObject({ status: "warning", blocking: false, commands: [CODEX_VERIFY_COMMAND] });
    expect(unverified.summary).toMatch(/^Allow once only: .*haven't passed/);
    expect(unverified.hint).toMatch(/no model calls/);
    const changed = byId(codexReadinessChecks(input({ probe: { state: "ok", info: info({ verified: { state: "changed", reason: "changed" } }) } })))["codex-approvals"]!;
    expect(changed.summary).toMatch(/Codex changed/);
    // Never a run blocker: Allow once still works.
    expect(codexRunBlocker(codexReadinessChecks(input({ probe: { state: "ok", info: info({ verified: {} }) } })))).toBeNull();
    expect(byId(codexReadinessChecks(input({ probe: { state: "ok", info: info({ configPresent: false }) } })))["codex-approvals"]!.status).toBe("off");
  });
  it("offers the launcher's own command, which names an install's folder (the suite stamps an install only when named)", () => {
    const named = "npm run verify:codex-bots-offline -- --stamp-root ~/.openbots";
    const report = input({ probe: { state: "ok", info: info({ verified: { command: named } }) } });
    expect(byId(codexReadinessChecks(report))["codex-approvals"]).toMatchObject({ commands: [named] });
    expect(codexReadinessWarnings(report).find((warning) => warning.id === "codex-verify")?.detail).toContain(named);
    // Anything else from the launcher is not offered as a command to paste.
    const odd = input({ probe: { state: "ok", info: info({ verified: { command: "rm -rf ~" } }) } });
    expect(byId(codexReadinessChecks(odd))["codex-approvals"]).toMatchObject({ commands: [CODEX_VERIFY_COMMAND] });
  });
  it("dev without --with-codex: codex-bots is off on purpose, with no Set up that would turn it on", () => {
    const off = codexReadinessChecks(input({ status: status({ enabled: false }), probe: { state: "ok", info: info({ devWithCodex: false }) } }));
    expect(byId(off)["codex-bots-instance"]).toMatchObject({ status: "off", action: null });
    expect(byId(off)["codex-bots-instance"]!.hint).toMatch(/--with-codex/);
    expect(byId(off)["codex-bots-login"]).toMatchObject({ status: "off", action: null });
    expect(codexRunBlocker(off)).toBeNull();
    // With --with-codex (or prod, or a launcher that does not say) a disabled instance is still an error Set up fixes.
    for (const devWithCodex of [true, null]) {
      expect(byId(codexReadinessChecks(input({ status: status({ enabled: false }), probe: { state: "ok", info: info({ devWithCodex }) } })))["codex-bots-instance"]).toMatchObject({ status: "error", action: "ensure-codex-bots" });
    }
    expect(info().devWithCodex).toBeNull();
  });
  it("is off without a connection or a launcher", () => {
    expect(codexReadinessChecks(input({ connected: false })).every((c) => c.status === "off")).toBe(true);
    expect(codexReadinessChecks(input({ probe: { state: "missing" } })).every((c) => c.status === "off")).toBe(true);
  });
});

describe("codexReadinessWarnings and codexBotBlocker", () => {
  it("names the Bot folders that hold Codex config, and blocks just those Bots", () => {
    const report = info({ codexConfigInFolder: [{ folder: "/s/projects/alpha", names: [".codex"] }], problems: ["Codex would load .codex in /s/projects/alpha … (codex_config_in_folder)", "other note"] });
    const warnings = codexReadinessWarnings(input({ probe: { state: "ok", info: report } }));
    expect(warnings.map((w) => [w.id, w.severity])).toEqual([
      ["codex-config-in-folder", "error"],
      ["codex-bots-problems", "info"],
    ]);
    expect(warnings[1]!.items).toEqual(["other note"]);
    expect(codexBotBlocker(report, "/s/projects/alpha")).toMatchObject({ checkId: "codex-config-in-folder" });
    expect(codexBotBlocker(report, "/s/projects/beta")).toBeNull();
  });
  it("warns while the installed Codex is not the one the offline checks passed on (Allow once only)", () => {
    const changed = info({ verified: { state: "changed", reason: "Codex changed since npm run verify:codex-bots-offline last passed (on 0.162.1)", stamp: { codexVersion: "0.162.1" } } });
    const warnings = codexReadinessWarnings(input({ probe: { state: "ok", info: changed } }));
    expect(warnings.map((w) => [w.id, w.severity])).toEqual([["codex-verify", "warning"]]);
    expect(warnings[0]!.detail).toMatch(/Allow once only/);
    expect(codexReadinessWarnings(input({ probe: { state: "ok", info: info({ verified: {} }) } })).map((w) => w.id)).toEqual(["codex-verify"]);
    // Verified, nothing else: no warning (the raw server UI has no entry point in OpenBots, so no notice about it).
    expect(codexReadinessWarnings(input())).toEqual([]);
    expect(codexReadinessWarnings(input({ probe: { state: "ok", info: info({ configPresent: false }) } }))).toEqual([]);
  });
  it("warns when approvals could only be denied because the call could not be read", () => {
    const report = info({ approvalChecks: { read: 0, unread: 1, lastReadAt: null, lastUnread: { at: "2026-10-15T20:00:00Z", kind: "command", reason: "no such call" } } });
    expect(codexReadinessWarnings(input({ probe: { state: "ok", info: report } })).map((w) => w.id)).toEqual(["codex-approval-lookup"]);
    expect(byId(codexReadinessChecks(input({ probe: { state: "ok", info: report } })))["codex-approvals"]).toMatchObject({ status: "warning" });
  });
  it("a stale native Codex setting: a warning while one was found, an error naming the setting when none was", () => {
    const found = { setting: "OPEN_BOTS_CODEX_NATIVE", found: true, version: "0.166.0", configured: "0.165.0", note: "Codex: using 0.166.0 (the configured 0.165.0 is gone)" };
    const fresh = info({ native: found, verified: { state: "unverified", reason: "not verified yet" } });
    const approvals = byId(codexReadinessChecks(input({ probe: { state: "ok", info: fresh } })))["codex-approvals"]!;
    expect(approvals).toMatchObject({ status: "warning", blocking: false, commands: [CODEX_VERIFY_COMMAND] });
    expect(approvals.summary).toBe("Codex: using 0.166.0 (the configured 0.165.0 is gone): Allow once only until its offline checks pass.");
    expect(approvals.hint).toMatch(/OPEN_BOTS_CODEX_NATIVE in config\/host\.env/);
    expect(codexReadinessWarnings(input({ probe: { state: "ok", info: fresh } })).map((w) => [w.id, w.severity, w.title])).toEqual([["codex-native", "warning", found.note]]);
    // Its suite passed: still a warning (the setting is stale), no command.
    const passed = byId(codexReadinessChecks(input({ probe: { state: "ok", info: info({ native: found }) } })))["codex-approvals"]!;
    expect(passed).toMatchObject({ status: "warning", summary: `${found.note}.`, commands: [] });
    const none = { setting: "OPEN_BOTS_CODEX_NATIVE", found: false, version: null, configured: "0.165.0", note: "Codex: OPEN_BOTS_CODEX_NATIVE names /t/codex/0.165.0/codex, which is gone, and no other Codex binary was found: point OPEN_BOTS_CODEX_NATIVE at the one installed now" };
    const missing = info({ native: none, verified: {} });
    const error = byId(codexReadinessChecks(input({ probe: { state: "ok", info: missing } })))["codex-approvals"]!;
    expect(error.status).toBe("error");
    expect(error.summary).toMatch(/OPEN_BOTS_CODEX_NATIVE/);
    expect(codexReadinessWarnings(input({ probe: { state: "ok", info: missing } })).map((w) => [w.id, w.severity])).toEqual([["codex-native", "error"]]);
    // Never a run blocker: Codex Bots still run through the wrapper.
    expect(codexRunBlocker(codexReadinessChecks(input({ probe: { state: "ok", info: missing } })))).toBeNull();
    expect(info({ native: { note: "" } }).native).toBeNull();
  });
  it("picks out only Codex warnings", () => {
    const warnings = codexReadinessWarnings(input({ probe: { state: "ok", info: info({ verified: {} }) } }));
    const mixed = [{ id: "mcp-unexpected", severity: "error" as const, title: "", detail: "", items: [], permanent: false }, ...warnings];
    expect(codexWarningsOf(mixed).map((w) => w.id)).toEqual(["codex-verify"]);
  });
});
