import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import {
  classifyCommandCall,
  classifyFileChange,
  codexApprovalCheck,
  codexCallResult,
  codexCallResults,
  commandResultOf,
  MAX_CALL_RESULTS,
  findRolloutCall,
  patchTargets,
  preparePatchParents,
  protectedPatchPath,
  recentRollouts,
  ROLLOUT_LIMITS,
} from "../src/control/codexRollout.mjs";

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function scratch() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-rollout-")));
  roots.push(root);
  const codexHome = path.join(root, "codex-bots");
  const day = path.join(codexHome, "sessions", "2026", "10", "15");
  fs.mkdirSync(day, { recursive: true });
  const bot = path.join(root, "projects", "alpha");
  fs.mkdirSync(bot, { recursive: true });
  return { root, codexHome, day, bot };
}

const ROOT_READ = { path: { type: "special", value: { kind: "root" } }, access: "read" };
const DENY = { path: { type: "path", path: "/host/secret" }, access: "deny" };
/** A turn's permissions as Codex records them; `entries: null`, none recorded. */
const turnContext = (entries = [ROOT_READ, DENY]) => JSON.stringify({ type: "turn_context", payload: { turn_id: "t", ...(entries === null ? {} : { permission_profile: { type: "managed", file_system: { type: "restricted", entries }, network: "restricted" } }) } });
const sessionMeta = (cwd) => JSON.stringify({ type: "session_meta", payload: { id: "s", cwd, base_instructions: { text: "x".repeat(200) } } });
/** A session's start, its first turn on the Bots' own permissions. */
const meta = (cwd) => `${sessionMeta(cwd)}\n${turnContext()}`;
const call = (callId, name, args) => JSON.stringify({ type: "response_item", payload: { type: "function_call", name, arguments: JSON.stringify(args), call_id: callId } });
const output = (callId) => JSON.stringify({ type: "response_item", payload: { type: "function_call_output", call_id: callId, output: "ok" } });
function rollout(dir, name, lines) {
  const file = path.join(dir, `rollout-${name}.jsonl`);
  fs.writeFileSync(file, `${lines.join("\n")}\n`);
  return file;
}

describe("findRolloutCall", () => {
  it("finds the newest call by id from the END of a file, past a tail window the start of which it does not need", () => {
    const s = scratch();
    const filler = Array.from({ length: 200 }, (_, i) => output(`old_${i}`));
    rollout(s.day, "a", [meta(s.bot), call("c1", "exec_command", { cmd: "ls" }), ...filler, output("c1"), call("c2", "exec_command", { cmd: "cat x", sandbox_permissions: "require_escalated" })]);
    const limits = { ...ROLLOUT_LIMITS, tailBytes: 256 };
    const c2 = findRolloutCall(s.codexHome, "c2", { limits });
    assert.equal(JSON.parse(c2.payload.arguments).cmd, "cat x");
    assert.equal(c2.cwd, s.bot);
    // c1 sits before 200 lines of output: found by doubling the window back to its line.
    assert.equal(JSON.parse(findRolloutCall(s.codexHome, "c1", { limits }).payload.arguments).cmd, "ls");
    // The output line with the same id is never taken for the call.
    assert.equal(findRolloutCall(s.codexHome, "old_3", { limits }), null);
  });

  it("reads back to the start of a line longer than the tail (a huge patch)", () => {
    const s = scratch();
    const huge = `apply_patch <<'PATCH'\n*** Begin Patch\n*** Add File: notes/big.md\n+${"y".repeat(5000)}\n*** End Patch\nPATCH\n`;
    rollout(s.day, "b", [meta(s.bot), call("big", "exec_command", { cmd: huge })]);
    const found = findRolloutCall(s.codexHome, "big", { limits: { ...ROLLOUT_LIMITS, tailBytes: 128 } });
    assert.ok(found && JSON.parse(found.payload.arguments).cmd.includes("notes/big.md"));
    assert.equal(findRolloutCall(s.codexHome, "big", { limits: { ...ROLLOUT_LIMITS, tailBytes: 128, maxLineBytes: 1024 } }), null);
    // And the lookup's total budget bounds what one control API call can read.
    assert.equal(findRolloutCall(s.codexHome, "big", { limits: { ...ROLLOUT_LIMITS, tailBytes: 128, maxScanBytes: 1024 } }), null);
  });

  it("ignores old files, symlinks and ids it cannot look up", () => {
    const s = scratch();
    const old = rollout(s.day, "old", [meta(s.bot), call("x1", "exec_command", { cmd: "ls" })]);
    const past = (Date.now() - ROLLOUT_LIMITS.recentMs - 60_000) / 1000;
    fs.utimesSync(old, past, past);
    const outside = path.join(s.root, "outside.jsonl");
    fs.writeFileSync(outside, `${call("x2", "exec_command", { cmd: "ls" })}\n`);
    fs.symlinkSync(outside, path.join(s.day, "rollout-link.jsonl"));
    assert.equal(findRolloutCall(s.codexHome, "x1"), null);
    assert.equal(findRolloutCall(s.codexHome, "x2"), null);
    assert.equal(findRolloutCall(s.codexHome, 'a"b'), null);
    assert.equal(recentRollouts(s.codexHome).length, 0);
  });
});

describe("classifyCommandCall", () => {
  const found = (name, args) => ({ payload: { type: "function_call", name, arguments: JSON.stringify(args), call_id: "c" }, cwd: "/b" });
  it("is sandboxed only without any sandbox override or extra permission", () => {
    assert.equal(classifyCommandCall(found("exec_command", { cmd: "ls" })).verdict, "sandboxed");
    assert.equal(classifyCommandCall(found("exec_command", { cmd: "ls", sandbox_permissions: "use_default" })).verdict, "sandboxed");
    assert.equal(classifyCommandCall(found("exec_command", { cmd: "ls", sandbox_permissions: "require_escalated" })).verdict, "escalated");
    assert.equal(classifyCommandCall(found("exec_command", { cmd: "ls", sandbox_permissions: "something_new" })).verdict, "escalated");
    assert.equal(classifyCommandCall(found("exec_command", { cmd: "ls", additional_permissions: { network: true } })).verdict, "escalated");
    assert.equal(classifyCommandCall(found("write_stdin", { session_id: 1, chars: "y\n" })).verdict, "stdin");
    assert.equal(classifyCommandCall(found("view_image", { path: "/x" })).verdict, "unknown");
    assert.equal(classifyCommandCall({ payload: { type: "function_call", name: "exec_command", arguments: "{not json" } }).verdict, "unknown");
    assert.equal(classifyCommandCall(null).verdict, "unknown");
  });
});

describe("file-change paths", () => {
  it("reads every target of a patch", () => {
    assert.deepEqual(patchTargets("*** Begin Patch\n*** Add File: a.md\n+x\n*** Update File: b/c.md\n*** Move to: d.md\n*** Delete File: e.md\n*** End Patch"), ["a.md", "b/c.md", "d.md", "e.md"]);
  });
  it("refuses persona and harness files, protected dirs at any depth, the outside and symlinks", () => {
    const s = scratch();
    fs.symlinkSync("/etc", path.join(s.bot, "link"));
    for (const [file, ok] of [
      ["MEMORY.md", true],
      ["memory/2026/today.md", true],
      ["USER.md", true],
      ["AGENTS.md", false],
      ["AGENTS.override.md", false],
      ["bot.json", false],
      ["CLAUDE.local.md", false],
      [".codex/config.toml", false],
      ["notes/.agents/skills/x/SKILL.md", false],
      ["notes/.claude/settings.json", false],
      [".openbots/state.json", false],
      ["link/passwd", false],
      ["../beta/MEMORY.md", false],
      // Case variants (and a long s): the protected file itself where the filesystem ignores case.
      ["agents.md", false],
      ["Agents.MD", false],
      ["BOT.json", false],
      ["Claude.Local.MD", false],
      ["ſoul.md", false],
      [".CODEX/config.toml", false],
      [".Agents/skills/x/SKILL.md", false],
      ["notes/.CLAUDE/settings.json", false],
      [".OpenBots/state.json", false],
      [".GIT/config", false],
      ["memory/Notes.md", true],
      // A protected root file's name as the first part of a longer path (it would become a folder).
      [".mcp.json/x.md", false],
      ["BOOTSTRAP.md/x.md", false],
      ["claude.LOCAL.md/notes/x.md", false],
      ["notes/.mcp.json/x.md", true],
    ]) {
      assert.equal(protectedPatchPath(path.join(s.bot, file), s.bot) === null, ok, file);
    }
  });
  it("classifies a patch call against the Bot folder it runs in", () => {
    const s = scratch();
    const patch = (body) => ({ payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: `apply_patch <<'P'\n*** Begin Patch\n${body}\n*** End Patch\nP\n` }) }, cwd: s.bot });
    assert.equal(classifyFileChange(patch("*** Update File: MEMORY.md\n@@\n-a\n+b"), { botFolders: [s.bot] }).verdict, "allowed");
    const persona = classifyFileChange(patch("*** Update File: AGENTS.md\n@@\n-a\n+b"), { botFolders: [s.bot] });
    assert.equal(persona.verdict, "protected");
    assert.match(persona.reason, /AGENTS\.md/);
    assert.equal(classifyFileChange(patch("*** Add File: /etc/x\n+y"), { botFolders: [s.bot] }).verdict, "protected");
    assert.equal(classifyFileChange(patch("*** Add File: x\n+y"), { botFolders: [] }).verdict, "unknown");
    assert.equal(classifyFileChange({ payload: { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "ls" }) }, cwd: s.bot }, { botFolders: [s.bot] }).verdict, "unknown");
    assert.equal(classifyFileChange(null).verdict, "unknown");
  });
});

describe("codexApprovalCheck", () => {
  it("answers both kinds from the rollouts and refuses other kinds", () => {
    const s = scratch();
    rollout(s.day, "c", [meta(s.bot), call("cmd1", "exec_command", { cmd: "ls" }), call("p1", "exec_command", { cmd: "apply_patch <<'P'\n*** Begin Patch\n*** Add File: notes.md\n+x\n*** End Patch\nP\n" })]);
    const paths = { codexBotsDir: s.codexHome };
    const bots = { botFolders: [s.bot] };
    assert.equal(codexApprovalCheck(paths, { callId: "cmd1", kind: "command", folder: s.bot }, bots).verdict, "sandboxed");
    assert.deepEqual(codexApprovalCheck(paths, { callId: "p1", kind: "file-change", folder: s.bot }, bots), {
      verdict: "allowed",
      reason: "every file is inside the Bot's folder and none is protected",
      paths: [path.join(s.bot, "notes.md")],
    });
    assert.equal(codexApprovalCheck(paths, { callId: "cmd1", kind: "file-read", folder: s.bot }, bots).verdict, "unknown");
    assert.equal(codexApprovalCheck(paths, { callId: "nope", kind: "command", folder: s.bot }, bots).verdict, "unknown");
  });
  it("refuses every kind in a turn without the Bots' read denies, or with none recorded, and takes the newest turn's word", () => {
    const s = scratch();
    const paths = { codexBotsDir: s.codexHome };
    const patch = { cmd: "apply_patch <<'P'\n*** Begin Patch\n*** Add File: notes.md\n+x\n*** End Patch\nP\n" };
    const verdicts = (name, lines) => {
      rollout(s.day, name, [...lines, call(`${name}_c`, "exec_command", { cmd: "ls" }), call(`${name}_p`, "exec_command", patch)]);
      return [["c", "command"], ["p", "file-change"]].map(([id, kind]) => codexApprovalCheck(paths, { callId: `${name}_${id}`, kind, folder: s.bot }, { botFolders: [s.bot] }));
    };
    for (const [name, lines] of [
      ["continued", [meta(s.bot), turnContext([ROOT_READ])]],
      ["unrecorded", [meta(s.bot), turnContext(null)]],
      ["none", [sessionMeta(s.bot)]],
      // The words in a message are not a record.
      ["said", [meta(s.bot), turnContext([ROOT_READ]), JSON.stringify({ type: "response_item", payload: { type: "message", text: turnContext() } })]],
    ]) {
      for (const seen of verdicts(name, lines)) {
        assert.equal(seen.verdict, "unknown", name);
        assert.match(seen.reason, /without the limits on what a Bot can read; restart OpenBots/);
      }
    }
    // Loaded again on its own permissions, the same chat's next turn passes.
    assert.deepEqual(verdicts("again", [meta(s.bot), turnContext([ROOT_READ]), turnContext()]).map((seen) => seen.verdict), ["sandboxed", "allowed"]);
  });
  it("binds the lookup to the asking Bot's session: another Bot's call, no folder, or a folder that is not a Bot's is unknown", () => {
    const s = scratch();
    const beta = path.join(s.root, "projects", "beta");
    fs.mkdirSync(beta, { recursive: true });
    rollout(s.day, "a", [meta(s.bot), call("alpha_cmd", "exec_command", { cmd: "ls" })]);
    rollout(s.day, "b", [meta(beta), call("beta_cmd", "exec_command", { cmd: "ls" }), call("beta_p", "exec_command", { cmd: "apply_patch <<'P'\n*** Begin Patch\n*** Add File: x.md\n+x\n*** End Patch\nP\n" })]);
    const paths = { codexBotsDir: s.codexHome };
    const bots = { botFolders: [s.bot, beta] };
    assert.equal(codexApprovalCheck(paths, { callId: "alpha_cmd", kind: "command", folder: s.bot }, bots).verdict, "sandboxed");
    // beta's sandboxed command, asked about from alpha's thread: not alpha's session.
    const crossed = codexApprovalCheck(paths, { callId: "beta_cmd", kind: "command", folder: s.bot }, bots);
    assert.deepEqual([crossed.verdict, crossed.reason], ["unknown", "the call comes from another session, not the asking Bot's"]);
    assert.equal(codexApprovalCheck(paths, { callId: "beta_p", kind: "file-change", folder: s.bot }, bots).verdict, "unknown");
    assert.equal(codexApprovalCheck(paths, { callId: "beta_p", kind: "file-change", folder: beta }, bots).verdict, "allowed");
    assert.match(codexApprovalCheck(paths, { callId: "alpha_cmd", kind: "command" }, bots).reason, /names no Bot folder/);
    assert.match(codexApprovalCheck(paths, { callId: "alpha_cmd", kind: "command", folder: s.root }, bots).reason, /not a Bot folder/);
  });
});

describe("codexCallResult (CP-03, CP-06, RC3-03)", () => {
  // Codex 0.163's own lines (verify:codex-bots-offline c3, the refused write).
  const refused = "Chunk ID: 86f61d\nWall time: 0.0000 seconds\nProcess exited with code 1\nOriginal token count: 11\nOutput:\n/bin/bash: codex.txt: Read-only file system\n";
  const shellOutput = (callId, text) => JSON.stringify({ type: "response_item", payload: { type: "function_call_output", call_id: callId, output: text } });

  it("reads a command's exit code and output's end from the output Codex gave the model", () => {
    assert.deepEqual(commandResultOf(refused), { exitCode: 1, output: "/bin/bash: codex.txt: Read-only file system" });
    assert.deepEqual(commandResultOf("Exit code: 0\nWall time: 0.1 seconds\nOutput:\n"), { exitCode: 0, output: null });
    assert.deepEqual(commandResultOf("no header at all"), { exitCode: null, output: null });
    // Review R1: a command still running has no exit line; its own output saying "Exit code: 0" is not one.
    const running = "Chunk ID: 1\nWall time: 1.0 seconds\nProcess running with session ID 7\nOriginal token count: 4\nOutput:\nExit code: 0\nProcess exited with code 0\n";
    assert.deepEqual(commandResultOf(running), { exitCode: null, output: "Exit code: 0\nProcess exited with code 0" });
    assert.equal(commandResultOf("Process exited with code 1\nOutput:\nExit code: 0\n").exitCode, 1, "the header's code, not the output's");
    const long = commandResultOf(`Process exited with code 2\nOutput:\n${"a".repeat(5000)}END`);
    assert.equal(long.exitCode, 2);
    assert.ok(long.output.startsWith("…") && long.output.endsWith("END") && long.output.length === 2001);
  });

  it("answers a refused command's exit code, every file of a two-file patch, and nothing for another Bot's call", () => {
    const s = scratch();
    const beta = path.join(s.root, "projects", "beta");
    fs.mkdirSync(beta, { recursive: true });
    const twoFiles = "apply_patch <<'P'\n*** Begin Patch\n*** Update File: USER.md\n@@\n-a\n+b\n*** Update File: MEMORY.md\n@@\n-c\n+d\n*** End Patch\nP\n";
    rollout(s.day, "a", [meta(s.bot), call("w1", "exec_command", { cmd: "echo codex >> codex.txt" }), shellOutput("w1", refused), call("p2", "exec_command", { cmd: twoFiles }), call("open", "exec_command", { cmd: "sleep 5" })]);
    rollout(s.day, "b", [meta(beta), call("beta_cmd", "exec_command", { cmd: "ls" }), shellOutput("beta_cmd", refused)]);
    const paths = { codexBotsDir: s.codexHome };
    const bots = { botFolders: [s.bot, beta] };
    assert.deepEqual(codexCallResult(paths, { callId: "w1", folder: s.bot }, bots), { found: true, kind: "command", exitCode: 1, output: "/bin/bash: codex.txt: Read-only file system" });
    assert.deepEqual(codexCallResult(paths, { callId: "p2", folder: s.bot }, bots), { found: true, kind: "file-change", paths: [path.join(s.bot, "USER.md"), path.join(s.bot, "MEMORY.md")] });
    assert.deepEqual(codexCallResult(paths, { callId: "open", folder: s.bot }, bots), { found: true, kind: "command", exitCode: null, output: null }, "no output yet");
    assert.deepEqual(codexCallResult(paths, { callId: "beta_cmd", folder: s.bot }, bots), { found: false, reason: "the call comes from another session, not the asking Bot's" });
    assert.equal(codexCallResult(paths, { callId: "nope", folder: s.bot }, bots).found, false);
    assert.match(codexCallResult(paths, { callId: "w1", folder: s.root }, bots).reason, /not a Bot folder/);
    assert.match(codexCallResult(paths, { callId: "w1" }, bots).reason, /names no Bot folder/);
    assert.match(codexCallResult(paths, { callId: "bad id!", folder: s.bot }, bots).reason, /not a call id/);
  });

  it("a running command whose output prints \"Exit code: 0\" stays unknown through the lookup (review R1)", () => {
    const s = scratch();
    const running = "Chunk ID: 1\nWall time: 1.0 seconds\nProcess running with session ID 7\nOriginal token count: 4\nOutput:\nExit code: 0\n";
    rollout(s.day, "r", [meta(s.bot), call("run1", "exec_command", { cmd: "printf 'Exit code: 0\\n'; sleep 60" }), shellOutput("run1", running)]);
    assert.deepEqual(codexCallResult({ codexBotsDir: s.codexHome }, { callId: "run1", folder: s.bot }, { botFolders: [s.bot] }), { found: true, kind: "command", exitCode: null, output: "Exit code: 0" });
  });

  it("a batch shares one scan budget, at most MAX_CALL_RESULTS ids (review R2)", () => {
    const s = scratch();
    const filler = Array.from({ length: 400 }, (_, i) => output(`old_${i}`));
    const patch = (id) => call(id, "exec_command", { cmd: `apply_patch <<'P'\n*** Begin Patch\n*** Add File: ${id}.md\n+x\n*** End Patch\nP\n` });
    rollout(s.day, "b", [meta(s.bot), patch("p_a"), ...filler, patch("p_b")]);
    const paths = { codexBotsDir: s.codexHome };
    const bots = { botFolders: [s.bot] };
    const all = codexCallResults(paths, { callIds: ["p_b", "p_a", "p_b"], folder: s.bot }, bots);
    assert.deepEqual(Object.keys(all.results), ["p_b", "p_a"], "each id once");
    assert.equal(all.results.p_a.found, true);
    // A budget that covers the tail only: the first lookup spends it, the next finds nothing rather than scanning again.
    const tight = { ...ROLLOUT_LIMITS, tailBytes: 256, maxScanBytes: 300 };
    const shared = codexCallResults(paths, { callIds: ["p_b", "p_a"], folder: s.bot }, { ...bots, limits: tight });
    assert.equal(shared.results.p_b.found, true);
    assert.equal(shared.results.p_a.found, false);
    assert.equal(codexCallResults(paths, { callIds: Array.from({ length: MAX_CALL_RESULTS + 1 }, (_, i) => `c${i}`), folder: s.bot }, bots).results.c0, undefined);
  });

  it("names a patch's files in the asking folder's spelling (a symlinked home: the chat shows them relative to it)", () => {
    const s = scratch();
    const link = path.join(s.root, "link-home");
    fs.symlinkSync(s.root, link);
    const typed = path.join(link, "projects", "alpha");
    rollout(s.day, "t", [meta(typed), call("p_typed", "exec_command", { cmd: "apply_patch <<'P'\n*** Begin Patch\n*** Add File: notes/a.md\n+a\n*** Add File: b.md\n+b\n*** End Patch\nP\n" })]);
    const paths = { codexBotsDir: s.codexHome };
    assert.deepEqual(codexCallResult(paths, { callId: "p_typed", folder: typed }, { botFolders: [s.bot] }).paths, [path.join(typed, "notes", "a.md"), path.join(typed, "b.md")]);
    assert.deepEqual(codexCallResult(paths, { callId: "p_typed", folder: s.bot }, { botFolders: [s.bot] }).paths, [path.join(s.bot, "notes", "a.md"), path.join(s.bot, "b.md")]);
  });
});

describe("a Bot folder reached through a symlinked home (RC3-02)", () => {
  /** The host of QA round 3: /home/u links to /local/home/u; T3 passes the typed spelling, the launcher knows the resolved one. */
  function linkedHome() {
    const s = scratch();
    const link = path.join(s.root, "link-home");
    fs.symlinkSync(s.root, link);
    const typed = path.join(link, "projects", "alpha");
    fs.writeFileSync(path.join(s.bot, "USER.md"), "# About you\n");
    return { ...s, link, typed };
  }
  const patchCall = (callId, body, extra = {}) => call(callId, "exec_command", { cmd: `apply_patch <<'P'\n*** Begin Patch\n${body}\n*** End Patch\nP\n`, ...extra });

  it("allows a patch in the Bot folder whichever spelling the session, the asking thread and the patch use", () => {
    const s = linkedHome();
    rollout(s.day, "typed", [
      meta(s.typed),
      patchCall("p_rel", "*** Update File: USER.md\n@@\n-a\n+b"),
      patchCall("p_abs_real", `*** Add File: ${path.join(s.bot, "notes", "a.md")}\n+x`),
      patchCall("p_abs_typed", `*** Add File: ${path.join(s.typed, "notes", "b.md")}\n+x`),
      patchCall("p_workdir", "*** Add File: c.md\n+x", { workdir: "notes" }),
      patchCall("p_persona", "*** Update File: AGENTS.md\n@@\n-a\n+b"),
      patchCall("p_persona_abs", `*** Update File: ${path.join(s.bot, "AGENTS.md")}\n@@\n-a\n+b`),
      call("c_typed", "exec_command", { cmd: "cat USER.md" }),
    ]);
    const paths = { codexBotsDir: s.codexHome };
    // As the server passes them: the Bot folders canonical.
    const bots = { botFolders: [s.bot] };
    for (const asking of [s.typed, s.bot]) {
      const check = (callId, kind = "file-change") => codexApprovalCheck(paths, { callId, kind, folder: asking }, bots);
      assert.deepEqual(check("p_rel"), { verdict: "allowed", reason: "every file is inside the Bot's folder and none is protected", paths: [path.join(s.bot, "USER.md")] }, asking);
      assert.equal(check("p_abs_real").verdict, "allowed", asking);
      assert.equal(check("p_abs_typed").verdict, "allowed", asking);
      assert.deepEqual(check("p_workdir").paths, [path.join(s.bot, "notes", "c.md")]);
      assert.equal(check("p_persona").verdict, "protected");
      assert.equal(check("p_persona_abs").verdict, "protected");
      assert.equal(check("c_typed", "command").verdict, "sandboxed");
    }
    // The Bot folders in the typed spelling too (an older caller): the same answers.
    assert.equal(codexApprovalCheck(paths, { callId: "p_rel", kind: "file-change", folder: s.typed }, { botFolders: [s.typed] }).verdict, "allowed");
  });

  it("still refuses what leaves the folder or goes through a link, in the typed spelling", () => {
    const s = linkedHome();
    const beta = path.join(s.root, "projects", "beta");
    fs.mkdirSync(beta, { recursive: true });
    fs.symlinkSync("/etc", path.join(s.bot, "etc-link"));
    fs.symlinkSync(path.join(s.bot, "AGENTS.md"), path.join(s.bot, "persona-link"));
    rollout(s.day, "typed", [
      meta(s.typed),
      patchCall("p_up", "*** Add File: ../beta/x.md\n+x"),
      patchCall("p_beta_typed", `*** Add File: ${path.join(s.link, "projects", "beta", "y.md")}\n+x`),
      patchCall("p_etc", "*** Add File: etc-link/passwd2\n+x"),
      patchCall("p_dangling", "*** Update File: persona-link\n@@\n-a\n+b"),
      patchCall("p_state", "*** Add File: .openbots/x.json\n+{}"),
      // Lexically inside, physically next to /etc's parent: `..` after a link.
      patchCall("p_dotdot_link", "*** Add File: etc-link/../notes.md\n+x"),
      patchCall("p_dotdot_workdir", "*** Add File: notes.md\n+x", { workdir: "etc-link/.." }),
    ]);
    const paths = { codexBotsDir: s.codexHome };
    const bots = { botFolders: [s.bot, beta] };
    const check = (callId) => codexApprovalCheck(paths, { callId, kind: "file-change", folder: s.typed }, bots);
    assert.match(check("p_up").reason, /uses "\.\."/);
    assert.match(check("p_beta_typed").reason, /outside the Bot's folder/);
    assert.equal(check("p_etc").verdict, "protected");
    assert.match(check("p_dangling").reason, /persona-link is a symlink/);
    assert.match(check("p_state").reason, /\.openbots/);
    assert.equal(check("p_dotdot_link").verdict, "protected");
    assert.equal(check("p_dotdot_workdir").verdict, "protected");
  });
});

describe("a patch is judged by the files Codex writes", () => {
  const body = (lines) => `*** Begin Patch\n${lines}\n*** End Patch`;
  const heredoc = (lines, before = "") => `${before}apply_patch <<'EOF'\n${body(lines)}\nEOF\n`;
  const shell = (cmd, extra = {}) => ({ type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd, ...extra }) });
  const tool = (lines) => ({ type: "custom_tool_call", name: "apply_patch", input: body(lines) });
  function bot() {
    const s = scratch();
    const out = path.join(s.root, "outside");
    fs.mkdirSync(out);
    fs.mkdirSync(path.join(s.bot, "notes"), { recursive: true });
    fs.symlinkSync(out, path.join(s.bot, "way-out"));
    return { ...s, out, judge: (payload) => classifyFileChange({ payload, cwd: s.bot }, { botFolders: [s.bot] }) };
  }

  it("follows a `cd` before the patch, however it is quoted", () => {
    const { bot: folder, out, judge } = bot();
    for (const word of [out, `'${out}'`, `"${out}"`]) {
      const verdict = judge(shell(heredoc("*** Add File: x.md\n+x", `cd ${word} && `)));
      assert.deepEqual([verdict.verdict, verdict.paths], ["protected", [path.join(out, "x.md")]], word);
    }
    assert.equal(judge(shell(heredoc("*** Add File: settings.json\n+{}", "cd .claude && "))).verdict, "protected");
    assert.match(judge(shell(heredoc("*** Add File: x.md\n+x", "cd way-out && "))).reason, /way-out is a symlink/);
    assert.match(judge(shell(heredoc("*** Add File: x.md\n+x", "cd way-out/.. && "))).reason, /uses "\.\."/);
    // After the call's own working folder, and for the older spelling of the command.
    assert.equal(judge(shell(heredoc("*** Add File: x.md\n+x", "cd notes && "), { workdir: out })).verdict, "protected");
    assert.equal(judge(shell(heredoc("*** Add File: x.md\n+x", `cd ${out} && `).replace("apply_patch", "applypatch"))).verdict, "protected");
    for (const [before, extra, file] of [["cd notes && ", {}, "notes/x.md"], ["cd 'my notes' && ", {}, "my notes/x.md"], ["cd b && ", { workdir: "notes" }, "notes/b/x.md"], [`cd ${folder} && `, { workdir: "notes" }, "x.md"]]) {
      const fair = judge(shell(heredoc("*** Add File: x.md\n+x", before), extra));
      assert.deepEqual([fair.verdict, fair.paths], ["allowed", [path.join(folder, file)]], before);
    }
  });

  it("allows nothing in a script it can't read as Codex does", () => {
    const { out, judge } = bot();
    const add = "*** Add File: x.md\n+x";
    for (const before of [`cd "$NOPE${out}" && `, `cd ${out.replace("/", "\\/")} && `, `cd ' notes' && `, `cd "notes " && `, `cd \u00a0notes && `, `cd notes &&\n`, `cd notes; `, "cd a && cd b && ", "# a comment\n", "true && "]) {
      const verdict = judge(shell(heredoc(add, before)));
      assert.deepEqual([verdict.verdict, verdict.paths], ["unknown", []], JSON.stringify(before));
    }
    assert.equal(judge(shell(`${heredoc(add)}echo after\n`)).verdict, "unknown");
    assert.equal(judge({ type: "custom_tool_call", name: "another_tool", input: body(add) }).verdict, "unknown");
    for (const args of [{ cmd: heredoc(add) }, { command: heredoc(add) }]) assert.equal(judge({ type: "function_call", name: "another_tool", arguments: JSON.stringify(args) }).verdict, "unknown");
  });

  it("counts a file line with any white space before it, and none with a hidden character in its name", () => {
    const { bot: folder, out, judge } = bot();
    const fair = "*** Add File: fair.md\n+x\n";
    for (const space of [" ", "\t", "\u00a0", "\u2003", "\u0085", "\u3000"]) {
      for (const payload of [tool(`${fair}${space}*** Add File: ${out}/x.md\n+x`), shell(heredoc(`${fair}${space}*** Add File: ${out}/x.md\n+x`))]) {
        assert.deepEqual([judge(payload).verdict, judge(payload).paths], ["protected", [path.join(folder, "fair.md"), path.join(out, "x.md")]], JSON.stringify(space));
      }
    }
    assert.equal(judge(tool(`*** Update File: MEMORY.md\n*** Move to: ${out}/x.md\u3000\r\n@@\n-a\n+b`)).paths[1], path.join(out, "x.md"));
    for (const hidden of ["\u2028", "\u2029", "\u0085", "\r", "\t", "\u0001"]) {
      assert.deepEqual(judge(tool(`${fair}*** Add File: no${hidden}te.md\n+x`)).verdict, "unknown", JSON.stringify(hidden));
      assert.equal(judge(tool(`${fair}*** Add File: ${out}/no${hidden}te.md\n+x`)).verdict, "unknown", JSON.stringify(hidden));
    }
  });

  it("reads what the call runs, never another argument beside it", () => {
    const { out, judge } = bot();
    const fair = "*** Add File: fair.md\n+x";
    const away = heredoc(`*** Add File: ${out}/x.md\n+x`);
    for (const decoy of [{ input: body(fair) }, { command: heredoc(fair) }, { patch: body(fair) }]) assert.equal(judge(shell(away, decoy)).verdict, "protected", Object.keys(decoy)[0]);
    const older = (command) => ({ type: "function_call", name: "shell", arguments: JSON.stringify({ command, cmd: heredoc(fair), input: body(fair) }) });
    assert.equal(judge(older(["bash", "-lc", away])).verdict, "protected");
    assert.equal(judge(older(["bash", "-lc", heredoc(fair)])).verdict, "allowed");
    assert.equal(judge(older(["bash", "-lc", heredoc(fair), "x"])).verdict, "unknown");
  });
});

describe("an accepted patch's new folders (QA RC4-01)", () => {
  const patchCall = (callId, body) => call(callId, "exec_command", { cmd: `apply_patch <<'P'\n*** Begin Patch\n${body}\n*** End Patch\nP\n` });

  it("makes the missing parents of an allowed change on an accept only, inside the Bot folder", () => {
    const s = scratch();
    rollout(s.day, "mk", [meta(s.bot), patchCall("p_new", "*** Add File: notes/2026/oct.md\n+x"), patchCall("p_root", "*** Add File: top.md\n+x")]);
    const paths = { codexBotsDir: s.codexHome };
    const bots = { botFolders: [s.bot] };
    // The card's lookup (no prepare) makes nothing.
    assert.equal(codexApprovalCheck(paths, { callId: "p_new", kind: "file-change", folder: s.bot }, bots).verdict, "allowed");
    assert.equal(fs.existsSync(path.join(s.bot, "notes")), false);
    const accepted = codexApprovalCheck(paths, { callId: "p_new", kind: "file-change", folder: s.bot, prepare: true }, bots);
    assert.equal(accepted.verdict, "allowed");
    assert.deepEqual(accepted.prepared, [path.join(s.bot, "notes"), path.join(s.bot, "notes", "2026")]);
    assert.ok(fs.statSync(path.join(s.bot, "notes", "2026")).isDirectory());
    // Nothing to make: an empty list; asked again: nothing new.
    assert.deepEqual(codexApprovalCheck(paths, { callId: "p_root", kind: "file-change", folder: s.bot, prepare: true }, bots).prepared, []);
    assert.deepEqual(codexApprovalCheck(paths, { callId: "p_new", kind: "file-change", folder: s.bot, prepare: true }, bots).prepared, []);
  });

  it("makes folders only for the files a patch adds or moves to, never for a Delete or an Update target", () => {
    const s = scratch();
    rollout(s.day, "ops", [
      meta(s.bot),
      patchCall("p_delete", "*** Delete File: gone/old/x.md"),
      patchCall("p_update", "*** Update File: absent/y.md\n@@\n-a\n+b"),
      patchCall("p_move", "*** Update File: MEMORY.md\n*** Move to: moved/here/MEMORY.md\n@@\n-a\n+b"),
    ]);
    const paths = { codexBotsDir: s.codexHome };
    const check = (callId) => codexApprovalCheck(paths, { callId, kind: "file-change", folder: s.bot, prepare: true }, { botFolders: [s.bot] });
    assert.deepEqual([check("p_delete").prepared, check("p_update").prepared], [[], []]);
    assert.equal(fs.existsSync(path.join(s.bot, "gone")), false);
    assert.equal(fs.existsSync(path.join(s.bot, "absent")), false);
    assert.deepEqual(check("p_move").prepared, [path.join(s.bot, "moved"), path.join(s.bot, "moved", "here")]);
    // The answer carries verdict, reason, paths (and prepared): nothing internal.
    assert.deepEqual(Object.keys(check("p_delete")).sort(), ["paths", "prepared", "reason", "verdict"]);
    assert.equal(JSON.stringify(check("p_update")).includes("created"), false);
  });

  it("never makes a protected folder (any case) or one outside, and refuses a non-folder on the way", () => {
    const s = scratch();
    rollout(s.day, "mk", [
      meta(s.bot),
      patchCall("p_codex", "*** Add File: .codex/config.toml\n+x"),
      patchCall("p_agents", "*** Add File: .Agents/skills/x/SKILL.md\n+x"),
      patchCall("p_claude", "*** Add File: notes/.CLAUDE/settings.json\n+{}"),
      patchCall("p_out", "*** Add File: ../beta/x.md\n+x"),
      patchCall("p_file", "*** Add File: blocker/x.md\n+x"),
      patchCall("p_persona_dir", "*** Add File: .mcp.json/x.md\n+x"),
      patchCall("p_bootstrap_dir", "*** Add File: Bootstrap.MD/x.md\n+x"),
    ]);
    fs.writeFileSync(path.join(s.bot, "blocker"), "a file, not a folder\n");
    const paths = { codexBotsDir: s.codexHome };
    const check = (callId) => codexApprovalCheck(paths, { callId, kind: "file-change", folder: s.bot, prepare: true }, { botFolders: [s.bot] });
    for (const id of ["p_codex", "p_agents", "p_claude", "p_out", "p_persona_dir", "p_bootstrap_dir"]) assert.equal(check(id).verdict, "protected", id);
    assert.deepEqual(fs.readdirSync(s.bot).sort(), ["blocker"]);
    const blocked = check("p_file");
    assert.equal(blocked.verdict, "unknown");
    assert.match(blocked.reason, /couldn't prepare the change's folders: blocker is not a plain folder/);
    // Direct: a protected name or a path outside is never made, whatever the caller passes.
    assert.match(preparePatchParents([path.join(s.bot, ".git", "hooks", "x")], s.bot).problem, /not a folder OpenBots makes/);
    assert.match(preparePatchParents([path.join(s.root, "elsewhere", "x")], s.bot).problem, /not a folder OpenBots makes/);
    assert.equal(fs.existsSync(path.join(s.bot, ".git")), false);
  });
});
