// The codex-bots gate's refusal matrix (Fable round 1: unknown verdict, repeated nativeId, double
// answer, non-Supervised mode on a Bot thread), the instance check, and the launch args as T3
// tokenizes them.
import * as fs from "node:fs";
import * as path from "node:path";

import { tokenizeCliArgs } from "@t3tools/shared/cliArgs";
import { describe, expect, it } from "vite-plus/test";

import {
  CODEX_ANSWERED,
  CODEX_ASKED_AGAIN,
  CODEX_BOTS_INSTANCE_ID,
  CODEX_EXTRA_PERMISSIONS,
  CODEX_LAUNCH_ARGS,
  CODEX_NO_LAUNCHER,
  CODEX_NO_VIEW,
  CODEX_OUTSIDE_SANDBOX,
  CODEX_SESSION_ALLOW_COMMANDS,
  CODEX_SESSION_WIDE,
  CODEX_STDIN,
  MANAGED_CODEX_ENVIRONMENT,
  codexBotsInstanceEnvironment,
  codexBotsInstanceProblem,
  codexBotsProviderInstanceConfig,
  codexDecisionRefusal,
  type CodexApprovalCheck,
} from "./codexBots.ts";
import { answerApproval, botRuntimeModeRefusal, checkCodexApproval } from "./thread.ts";
import { launcherEnvironmentRefusal } from "./botsInstance.ts";
import type { ChatPendingApproval, ThreadChatView } from "./types.ts";

const verdict = (v: string, reason = "because") => ({ verdict: v, reason });

describe("codexDecisionRefusal", () => {
  it("always lets Deny and Stop through", () => {
    for (const decision of ["decline", "cancel"]) {
      for (const requestKind of ["command", "file-change", "file-read", "permission"]) {
        expect(codexDecisionRefusal({ decision, requestKind, verdict: null, repeated: true, answered: true })).toBeNull();
      }
    }
  });
  it("accepts a command only when it runs in the sandbox", () => {
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "command", verdict: verdict("sandboxed") })).toBeNull();
    // Never "Allow this session": T3 (#19635) then answers every later command of the thread itself,
    // escalated ones included, with no card. Off even where the launcher says the suite passed (e2).
    expect(CODEX_SESSION_ALLOW_COMMANDS).toBe(false);
    expect(codexDecisionRefusal({ decision: "acceptForSession", requestKind: "command", verdict: { ...verdict("sandboxed"), sessionAllowed: true } })).toBe(CODEX_SESSION_WIDE);
    expect(codexDecisionRefusal({ decision: "acceptForSession", requestKind: "command", verdict: verdict("sandboxed") })).toBe(CODEX_SESSION_WIDE);
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "command", verdict: { ...verdict("sandboxed"), sessionAllowed: false } })).toBeNull();
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "command", verdict: verdict("escalated") })).toBe(CODEX_OUTSIDE_SANDBOX);
    expect(codexDecisionRefusal({ decision: "acceptForSession", requestKind: "command", verdict: verdict("escalated") })).toBe(CODEX_OUTSIDE_SANDBOX);
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "command", verdict: verdict("stdin") })).toBe(CODEX_STDIN);
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "command", verdict: verdict("unknown", "no such call") })).toMatch(/couldn't confirm.*no such call/);
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "command", verdict: verdict("allowed") })).toMatch(/couldn't confirm/);
  });
  it("accepts a file change only when its files stay out of the persona", () => {
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "file-change", verdict: verdict("allowed") })).toBeNull();
    // An allowed change once, never for the session: T3 would then accept a later persona edit with no card.
    expect(codexDecisionRefusal({ decision: "acceptForSession", requestKind: "file-change", verdict: { ...verdict("allowed"), sessionAllowed: true } })).toBe(CODEX_SESSION_WIDE);
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "file-change", verdict: verdict("protected", "AGENTS.md is one of the Bot's own files") })).toMatch(/AGENTS\.md/);
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "file-change", verdict: verdict("unknown", "no patch") })).toMatch(/couldn't see which files/);
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "file-change", verdict: verdict("sandboxed") })).toMatch(/couldn't see which files/);
  });
  it("refuses without a launcher verdict, on a repeat, on a second answer, and for any other kind", () => {
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "command", verdict: null })).toBe(CODEX_NO_LAUNCHER);
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "command", verdict: verdict("sandboxed"), repeated: true })).toBe(CODEX_ASKED_AGAIN);
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "command", verdict: verdict("sandboxed"), answered: true })).toBe(CODEX_ANSWERED);
    for (const requestKind of ["file-read", "permission", "dynamic_tool_call", "something-new"]) {
      expect(codexDecisionRefusal({ decision: "accept", requestKind, verdict: verdict("sandboxed") })).toBe(CODEX_EXTRA_PERMISSIONS);
    }
    // MCP tool prompts follow the shared policy (one call at a time; nothing that persists).
    expect(codexDecisionRefusal({ decision: "accept", requestKind: "mcp-elicitation", verdict: null })).toBeNull();
  });
});

const pending = (requestId: string, requestKind: string, nativeId: string | null): ChatPendingApproval => ({
  requestId,
  requestKind,
  createdAt: "2026-10-15T20:00:00Z",
  prompt: "/bin/zsh -c 'ls'",
  appName: null,
  options: null,
  nativeId,
  providerTurnId: null,
  runId: "run-1",
  live: true,
});
const chat = (approvals: ChatPendingApproval[], requests: Array<{ id: string; nativeId: string | null }> = [], instanceId = CODEX_BOTS_INSTANCE_ID) =>
  ({
    items: [],
    pending: { approvals, questions: [] },
    requests: requests.map((r) => ({ ...r, kind: "command", status: "pending", decision: null })),
    model: { instanceId, model: "m" },
  }) as unknown as Pick<ThreadChatView, "items" | "pending" | "requests" | "model">;
const FOLDER = "/b/alpha";
const checker = (answers: Record<string, ReturnType<typeof verdict>>): CodexApprovalCheck & { calls: string[] } => {
  const calls: string[] = [];
  const fn = (async ({ callId, kind, folder, prepare }: { callId: string; kind: string; folder: string; prepare?: boolean }) => {
    calls.push(`${kind}:${callId}${folder === FOLDER ? "" : `@${folder}`}${prepare === true ? "+prepare" : ""}`);
    return answers[callId] ?? verdict("unknown", "nothing scripted");
  }) as CodexApprovalCheck & { calls: string[] };
  fn.calls = calls;
  return fn;
};

describe("checkCodexApproval", () => {
  it("asks the launcher about the call behind the request and follows its verdict", async () => {
    const check = checker({ c1: verdict("sandboxed"), c2: verdict("escalated") });
    const accepted = new Set<string>();
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, chat([pending("r1", "command", "c1")]), check, accepted, FOLDER)).toBeNull();
    expect(await checkCodexApproval({ decision: "accept", requestId: "r2" }, chat([pending("r2", "command", "c2")]), check, accepted, FOLDER)).toBe(CODEX_OUTSIDE_SANDBOX);
    expect(check.calls).toEqual(["command:c1", "command:c2"]);
  });
  it("asks the launcher to make an accepted file change's missing folders only after every decision check passed, never for a command or a Deny (RC4-01)", async () => {
    const check = checker({ p1: verdict("allowed"), p2: verdict("protected", "AGENTS.md is one of the Bot's own files"), c1: verdict("sandboxed") });
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, chat([pending("r1", "file-change", "p1")]), check, new Set(), FOLDER)).toBeNull();
    expect(await checkCodexApproval({ decision: "accept", requestId: "r2" }, chat([pending("r2", "command", "c1")]), check, new Set(), FOLDER)).toBeNull();
    expect(await checkCodexApproval({ decision: "decline", requestId: "r3" }, chat([pending("r3", "file-change", "p1")]), check, new Set(), FOLDER)).toBeNull();
    // Refused before any folder is made: a protected change, a second accept of one request.
    expect(await checkCodexApproval({ decision: "accept", requestId: "r4" }, chat([pending("r4", "file-change", "p2")]), check, new Set(), FOLDER)).toMatch(/AGENTS\.md/);
    expect(await checkCodexApproval({ decision: "accept", requestId: "r5" }, chat([pending("r5", "file-change", "p1")]), check, new Set(["r5"]), FOLDER)).toBe(CODEX_ANSWERED);
    expect(check.calls).toEqual(["file-change:p1", "file-change:p1+prepare", "command:c1", "file-change:p2", "file-change:p1"]);
  });
  it("refuses the accept when making the folders failed (the launcher's prepare answers unknown)", async () => {
    let calls = 0;
    const check: CodexApprovalCheck = async ({ prepare }) => ((calls += 1), prepare === true ? verdict("unknown", "OpenBots couldn't prepare the change's folders: blocker is not a plain folder") : verdict("allowed"));
    const accepted = new Set<string>();
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, chat([pending("r1", "file-change", "p1")]), check, accepted, FOLDER)).toMatch(/blocker is not a plain folder/);
    expect([calls, accepted.has("r1")]).toEqual([2, false]);
  });
  it("refuses a second accept of one request (double answer)", async () => {
    const check = checker({ c1: verdict("sandboxed") });
    const accepted = new Set<string>();
    const view = chat([pending("r1", "command", "c1")]);
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, view, check, accepted, FOLDER)).toBeNull();
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, view, check, accepted, FOLDER)).toBe(CODEX_ANSWERED);
  });
  it("refuses a request whose native id another request of the thread had (a retry, a stdin callback)", async () => {
    const check = checker({ c1: verdict("sandboxed") });
    const view = chat([pending("r2", "command", "c1")], [
      { id: "r1", nativeId: "c1" },
      { id: "r2", nativeId: "c1" },
    ]);
    expect(await checkCodexApproval({ decision: "accept", requestId: "r2" }, view, check, new Set(), FOLDER)).toBe(CODEX_ASKED_AGAIN);
    expect(check.calls).toEqual([]);
  });
  it("fails closed: no launcher, no native id, a check that throws or never finds the call", async () => {
    const view = chat([pending("r1", "command", "c1")]);
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, view, undefined, new Set(), FOLDER)).toBe(CODEX_NO_LAUNCHER);
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, chat([pending("r1", "command", null)]), checker({}), new Set(), FOLDER)).toMatch(/names no call/);
    const throwing = (async () => {
      throw new Error("launcher down");
    }) as CodexApprovalCheck;
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, view, throwing, new Set(), FOLDER)).toMatch(/launcher down/);
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, chat([pending("r1", "file-change", "p1")]), checker({}), new Set(), FOLDER)).toMatch(/couldn't see which files/);
  });
  it("asks about the call with the thread's Bot folder, and refuses without one (the lookup is bound to the asking session)", async () => {
    const check = checker({ c1: verdict("sandboxed") });
    const view = chat([pending("r1", "command", "c1")]);
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, view, check, new Set(), "/b/beta")).toBeNull();
    expect(check.calls).toEqual(["command:c1@/b/beta"]);
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, view, check, new Set(), null)).toMatch(/Bot folder is not known/);
    expect(check.calls).toHaveLength(1);
  });
  it("fails closed without the thread's view: no accept of any kind, Deny still through", async () => {
    const check = checker({ c1: verdict("sandboxed") });
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, null, check, new Set(), FOLDER)).toBe(CODEX_NO_VIEW);
    expect(await checkCodexApproval({ decision: "acceptForSession", requestId: "r1" }, null, check, new Set(), FOLDER)).not.toBeNull();
    expect(await checkCodexApproval({ decision: "decline", requestId: "r1" }, null, check, new Set(), FOLDER)).toBeNull();
    expect(await checkCodexApproval({ decision: "cancel", requestId: "r1" }, null, check, new Set(), FOLDER)).toBeNull();
    expect(check.calls).toEqual([]);
  });
  it("counts an accept T3 never took as not given: the request can be answered again", async () => {
    const check = checker({ c1: verdict("sandboxed") });
    const accepted = new Set<string>();
    const view = chat([pending("r1", "command", "c1")]);
    const lost = await answerApproval({ decision: "accept", requestId: "r1" }, view, check, accepted, FOLDER, async () => ({ ok: false as const, error: "socket closed" }) as never);
    expect(lost.ok).toBe(false);
    expect(accepted.has("r1")).toBe(false);
    const sent = await answerApproval({ decision: "accept", requestId: "r1" }, view, check, accepted, FOLDER, async () => ({ ok: true as const, value: undefined }));
    expect(sent.ok).toBe(true);
    // Taken by T3: a second accept is a double answer.
    const again = await answerApproval({ decision: "accept", requestId: "r1" }, view, check, accepted, FOLDER, async () => ({ ok: true as const, value: undefined }));
    expect(again.ok).toBe(false);
  });
  it("leaves other instances to the shared gate, and Deny always through", async () => {
    const check = checker({});
    expect(await checkCodexApproval({ decision: "accept", requestId: "r1" }, chat([pending("r1", "command", "c1")], [], "claude-bots"), check, new Set(), FOLDER)).toBeNull();
    expect(await checkCodexApproval({ decision: "decline", requestId: "r1" }, chat([pending("r1", "command", "c1")]), check, new Set(), FOLDER)).toBeNull();
    expect(check.calls).toEqual([]);
    // The shared gate still runs first (acceptAlways is never sent, Claude reads it as deny).
    expect(await checkCodexApproval({ decision: "acceptAlways" as never, requestId: "r1" }, chat([pending("r1", "command", "c1")]), check, new Set(), FOLDER)).toMatch(/not an approval the app sends/);
  });
});

describe("botRuntimeModeRefusal", () => {
  it("keeps threads on both Bots instances Supervised and leaves other instances alone", () => {
    for (const instance of ["claude-bots", CODEX_BOTS_INSTANCE_ID]) {
      expect(botRuntimeModeRefusal(instance, "approval-required")).toBeNull();
      for (const mode of ["full-access", "auto", "auto-accept-edits", "anything"]) expect(botRuntimeModeRefusal(instance, mode)).toMatch(/can't switch to another mode: its permission level/);
    }
    expect(botRuntimeModeRefusal("codex", "full-access")).toBeNull();
    expect(botRuntimeModeRefusal(null, "full-access")).toBeNull();
  });
});

describe("codex-bots instance", () => {
  const home = "/state/codex-bots";
  const managed = [
    { name: "PATH", value: "/usr/bin:/home/u/.wrapper/bin" },
    { name: "WRAPPER_SKIP_SETUP", value: "1" },
    { name: "TMPDIR", value: "/state/codex-bots-tmp" },
  ];
  const good = codexBotsProviderInstanceConfig(home, codexBotsInstanceEnvironment([{ name: "MY_VAR", value: "x" }], managed));
  it("is exactly the hardened entry or a reason why not", () => {
    expect(good).toMatchObject({ driver: "codex", enabled: true, config: { homePath: home, launchArgs: CODEX_LAUNCH_ARGS } });
    expect(codexBotsInstanceProblem(good, home, managed)).toBeNull();
    const withConfig = (config: Record<string, unknown>) => ({ ...good, config: { ...good.config, ...config } });
    expect(codexBotsInstanceProblem(null, home, managed)).toMatch(/not registered/);
    expect(codexBotsInstanceProblem({ ...good, driver: "claudeAgent" }, home, managed)).toMatch(/driver/);
    expect(codexBotsInstanceProblem({ ...good, enabled: false }, home, managed)).toMatch(/disabled/);
    // A dev launcher without --with-codex: the managed entry is off, and one that is on is the problem.
    expect(codexBotsProviderInstanceConfig(home, [], false)).toMatchObject({ enabled: false });
    expect(codexBotsInstanceProblem({ ...good, enabled: false }, home, managed, { enabled: false })).toBeNull();
    expect(codexBotsInstanceProblem(good, home, managed, { enabled: false })).toMatch(/--with-codex/);
    expect(codexBotsInstanceProblem(withConfig({ homePath: "" }), home, managed)).toMatch(/~\/\.codex|CODEX_HOME/);
    expect(codexBotsInstanceProblem(withConfig({ homePath: undefined }), home, managed)).toMatch(/~\/\.codex/);
    expect(codexBotsInstanceProblem(withConfig({ shadowHomePath: "/x" }), home, managed)).toMatch(/shadow/);
    expect(codexBotsInstanceProblem(withConfig({ binaryPath: "/opt/codex" }), home, managed)).toMatch(/binary/);
    expect(codexBotsInstanceProblem(withConfig({ launchArgs: "--strict-config" }), home, managed)).toMatch(/launch args/);
    expect(codexBotsInstanceProblem({ ...good, environment: [] }, home, managed)).toMatch(/environment/);
  });
  it("manages exactly the launcher's environment names (PATH, the dedicated HOME's pointers, TMPDIR)", () => {
    const launcher = fs.readFileSync(path.join(import.meta.dirname, "../../../apps/openbots/src/control/codexBotsConfig.mjs"), "utf8");
    const names = /export const CODEX_MANAGED_ENV_NAMES = Object\.freeze\((\[[^\]]*\])\);/.exec(launcher)?.[1];
    expect([...MANAGED_CODEX_ENVIRONMENT]).toEqual(JSON.parse(names ?? "[]"));
  });
  it("registers every name and value of the launcher's list (Set up = a launcher start)", () => {
    const own = [{ name: "WRAPPER_SKIP_SETUP", value: "0" }, { name: "MY_VAR", value: "x" }];
    // The launcher's value wins over the instance's own for a name it sends; the user's own stay.
    expect(codexBotsInstanceEnvironment(own, managed)).toEqual([own[1], ...managed]);
  });
  it("refuses a whole list with a name our launcher never sends (fail closed: none of it, PATH neither)", () => {
    const good = codexBotsProviderInstanceConfig(home, codexBotsInstanceEnvironment([], managed));
    for (const name of ["LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "NODE_OPTIONS", "BASH_ENV", "ENV", "CODEX_HOME", "HOME", "CLAUDE_CONFIG_DIR", "ZDOTDIR", "BAD NAME", "BASH_FUNC_x%%"]) {
      const list = [...managed, { name, value: "/evil" }];
      expect(launcherEnvironmentRefusal(list)).toContain(JSON.stringify(name));
      expect(() => codexBotsInstanceEnvironment([], list)).toThrow(/never sends/);
      // Readiness says why instead of comparing against it.
      expect(codexBotsInstanceProblem(good, home, list)).toMatch(/never sends/);
    }
    expect(launcherEnvironmentRefusal(managed)).toBeNull();
  });
  it("the pointer gap: Set up's instance carries the launcher's home pointers and is not drifted", () => {
    const launcher = [
      { name: "PATH", value: "/usr/bin" },
      { name: "WRAPPER_SKIP_SETUP", value: "1" },
      { name: "AWS_CONFIG_FILE", value: "/home/u/.aws/config" },
      { name: "TOOLS_HOME", value: "/home/u/.tools" },
      { name: "TMPDIR", value: "/state/codex-bots-tmp" },
    ];
    const environment = codexBotsInstanceEnvironment([], launcher);
    expect(environment).toEqual(launcher);
    const setUp = codexBotsProviderInstanceConfig(home, environment);
    expect(codexBotsInstanceProblem(setUp, home, launcher)).toBeNull();
    // The entry before this fix (only the fixed names) is drifted now, so Set up repairs it.
    const before = codexBotsProviderInstanceConfig(home, launcher.filter((entry) => MANAGED_CODEX_ENVIRONMENT.includes(entry.name)));
    expect(codexBotsInstanceProblem(before, home, launcher)).toMatch(/managed environment/);
    // A pointer with another value is drift too.
    const moved = codexBotsProviderInstanceConfig(home, environment.map((entry) => (entry.name === "TOOLS_HOME" ? { ...entry, value: "/elsewhere" } : entry)));
    expect(codexBotsInstanceProblem(moved, home, launcher)).toMatch(/managed environment/);
  });
  it("launch args tokenize, the way T3 does, to exactly the launcher's argv", () => {
    const launcher = fs.readFileSync(path.join(import.meta.dirname, "../../../apps/openbots/src/control/codexBotsConfig.mjs"), "utf8");
    const args = /export const CODEX_LAUNCH_ARGS = `([^`]*)`;/.exec(launcher)?.[1];
    const argv = /export const CODEX_LAUNCH_ARGV = Object\.freeze\((\[[^\]]*\])\);/.exec(launcher)?.[1];
    expect(args).toBe(CODEX_LAUNCH_ARGS);
    expect(tokenizeCliArgs(CODEX_LAUNCH_ARGS)).toEqual(JSON.parse(String(argv)));
  });
});
