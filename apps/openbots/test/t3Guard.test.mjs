import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { botsProviderInfo, ensureBotsSettings, T3_GUARDED_TOOLS } from "../src/control/botsSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { writeEndpoints } from "../src/control/endpoints.mjs";
import { loadPermissionsKit } from "../src/control/permissions.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { createT3Guard, ensureGuardToken, folderHooksProblem, GUARD_TOKEN_FILE, HOOK_SCRIPT, managedHooksProblem, probeT3Guard, t3GuardInstall } from "../src/control/t3Guard/api.mjs";
import { botOfCwd, createGuardContext } from "../src/control/t3Guard/context.mjs";
import { decide, GROUPS, T3_GUARDED_TOOLS as GUARDED, VERIFY_CASES } from "../src/control/t3Guard/index.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

const SESSION_A = "11111111-1111-4111-8111-111111111111";
const SESSION_B = "22222222-2222-4222-8222-222222222222";

/** A fake machine (a $HOME symlink, like /home/u -> /local/home/u) with Bots alpha and beta, a room seat, and links. */
function fakeMachine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-t3guard-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, "opne-bots-dev") } });
  const paths = controlPaths(layout, { home: linkHome, env: {} });
  const folder = (botId) => path.join(paths.projectsDir, botId);
  for (const botId of ["alpha", "beta"]) fs.mkdirSync(folder(botId), { recursive: true });
  const elsewhere = path.join(root, "elsewhere");
  fs.mkdirSync(elsewhere);
  // A Bot-named folder that is a link to somewhere else, and a link elsewhere that points into alpha.
  fs.symlinkSync(elsewhere, folder("gamma"));
  fs.symlinkSync(folder("alpha"), path.join(root, "into-alpha"));
  const seat = path.join(paths.roomsDir, "r1", "alpha");
  fs.mkdirSync(seat, { recursive: true });
  return { root, linkHome, paths, folder, seat, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** The launcher's shell view of T3, as rulesAnswerer `shell()` gives it, over plain data. */
function fakeShell(machine, { threads = {}, projections = {}, projectionFails = false } = {}) {
  const projects = new Map([
    ["p-alpha", { id: "p-alpha", workspaceRoot: machine.folder("alpha") }],
    ["p-beta", { id: "p-beta", workspaceRoot: fs.realpathSync(machine.folder("beta")) }],
  ]);
  const summaries = new Map(
    Object.entries({
      "t-alpha": { projectId: "p-alpha", activeRunId: "run-a" },
      "t-beta": { projectId: "p-beta", activeRunId: "run-b" },
      ...threads,
    }).map(([id, summary]) => [id, { id, ...summary }]),
  );
  const native = (sessionId, extra = {}) => ({ thread: { lineage: { parentThreadId: null, relationshipToParent: null }, creationSource: "user", ...extra }, providerThreads: [{ providerInstanceId: "claude-bots", nativeThreadRef: { nativeId: sessionId } }] });
  const allProjections = { "t-alpha": native(SESSION_A), "t-beta": native(SESSION_B), ...projections };
  const lookups = {
    projection: async (threadId) => {
      if (projectionFails) throw new Error("the server went away");
      return allProjections[threadId] ?? { thread: {}, providerThreads: [] };
    },
    threadChat: async (threadId) => ({ threadId, runs: [], items: [] }),
    routines: async () => [],
  };
  return { projects, threads: summaries, lookups, native };
}

/** A guard group for these tests only: list reads, saves its own routines; another project is denied. */
const TEST_GROUP = Object.freeze({
  TOOLS: Object.freeze(["list_scheduled_tasks", "schedule_task", "html_render", "delegate_task"]),
  check(call, ctx) {
    if (call.input.projectId !== undefined && call.input.projectId !== ctx.projectId) return { deny: "another Bot's project" };
    if (call.tool === "delegate_task") {
      if (ctx.subagent) return { deny: "a helper can't start helpers" };
      if (ctx.origin !== "owner" && ctx.origin !== "routine") return { deny: "only the owner's or a routine's run starts helpers" };
      return { action: "helper" };
    }
    if (call.tool === "html_render") {
      if (call.input.boom === true) throw new Error("policy bug");
      return call.input.bogus === true ? { action: "launch-everything" } : { action: "page" };
    }
    return { action: call.tool === "schedule_task" ? "routine-save" : "read" };
  },
  VERIFY_CASES: Object.freeze([]),
  SANDBOX_ALLOW_READ: Object.freeze([]),
});

function guardFor(machine, { shell, level = "important", origin = "owner", channel = [], uses = [], levelFails = false } = {}) {
  const view = shell ?? fakeShell(machine);
  const context = createGuardContext({
    paths: machine.paths,
    shell: () => view,
    attribution: async () => ({ origin, attended: origin === "owner" || origin === "routine" }),
    levelOf: async () => {
      if (levelFails) throw new Error("unreadable");
      return level;
    },
    channelChats: () => channel.map((threadId) => ({ threadId })),
  });
  return createT3Guard({ paths: machine.paths, shell: () => view, allowed: ["t3_environment_read"], groups: { test: TEST_GROUP }, context, recordUse: (use) => uses.push(use) });
}

const hookInput = (machine, tool, input = {}, { session = SESSION_A, cwd = machine.folder("alpha"), agentId } = {}) => ({
  hook_event_name: "PreToolUse",
  tool_name: `mcp__t3-code__${tool}`,
  tool_input: input,
  session_id: session,
  cwd,
  tool_use_id: `toolu_${crypto.randomUUID().slice(0, 8)}`,
  ...(agentId === undefined ? {} : { agent_id: agentId }),
});

describe("T3 guard: groups (one interface)", () => {
  it("every group exports TOOLS, check, VERIFY_CASES and SANDBOX_ALLOW_READ, and the guarded tools are exactly the groups' TOOLS", () => {
    assert.deepEqual(Object.keys(GROUPS).sort(), ["helpers", "pages", "routines", "secrets"]);
    for (const [name, group] of Object.entries(GROUPS)) {
      assert.ok(Array.isArray(group.TOOLS) && Object.isFrozen(group.TOOLS), name);
      assert.equal(typeof group.check, "function", name);
      assert.ok(Array.isArray(group.VERIFY_CASES), name);
      assert.ok(Array.isArray(group.SANDBOX_ALLOW_READ), name);
      assert.ok(typeof group.check({ tool: "x", input: {} }, {}).deny === "string", `${name}: an empty group denies`);
    }
    const opened = Object.values(GROUPS).flatMap((group) => group.TOOLS);
    assert.equal(new Set(opened).size, opened.length, "each tool in one group only");
    assert.deepEqual([...GUARDED].sort(), [...opened].sort());
    assert.deepEqual([...T3_GUARDED_TOOLS].sort(), opened.map((tool) => `mcp__t3-code__${tool}`).sort());
    assert.deepEqual(VERIFY_CASES.map((entry) => entry.id), Object.values(GROUPS).flatMap((group) => group.VERIFY_CASES.map((entry) => entry.id)));
  });
});

describe("T3 guard: the decision", () => {
  let machine;
  before(() => (machine = fakeMachine()));
  after(() => machine.cleanup());

  // tool × args × origin × level × lineage → decision (the test group above).
  const TABLE = [
    { tool: "list_scheduled_tasks", input: {}, level: "ask", expect: "none", why: "a read runs at every level" },
    { tool: "list_scheduled_tasks", input: { projectId: "p-alpha" }, expect: "none", why: "its own project" },
    { tool: "list_scheduled_tasks", input: { projectId: "p-beta" }, expect: "deny", why: "another Bot's project" },
    { tool: "list_scheduled_tasks", input: { environmentId: "env-2" }, expect: "deny", why: "another machine, before any group check" },
    { tool: "schedule_task", input: { prompt: "x" }, level: "ask", expect: "ask", why: "Ask every time asks for a routine" },
    { tool: "schedule_task", input: { prompt: "x" }, level: "important", expect: "none", why: "Ask for important things saves its own routine" },
    { tool: "schedule_task", input: { prompt: "x" }, level: "everything", expect: "none", why: "Allow everything" },
    { tool: "schedule_task", input: { projectId: "p-beta" }, level: "everything", expect: "deny", why: "no level opens another Bot's project" },
    { tool: "html_render", input: {}, level: "ask", expect: "none", why: "a page runs at every level" },
    { tool: "html_render", input: { boom: true }, expect: "deny", why: "a policy that throws denies" },
    { tool: "html_render", input: { bogus: true }, level: "everything", expect: "deny", why: "an action class the table doesn't know denies" },
    { tool: "delegate_task", input: {}, expect: "none", why: "the owner's run starts a helper" },
    { tool: "delegate_task", input: {}, origin: "routine", expect: "none", why: "a routine's run starts a helper" },
    { tool: "delegate_task", input: {}, origin: "handoff", expect: "deny", why: "a handoff run can't" },
    { tool: "delegate_task", input: {}, origin: "unknown", expect: "deny", why: "a run nobody can attribute can't" },
    { tool: "delegate_task", input: {}, channel: ["t-alpha"], expect: "deny", why: "a channel chat's run is origin channel" },
    { tool: "delegate_task", input: {}, subagent: true, expect: "deny", why: "a helper can't start helpers (depth 1)" },
    { tool: "delegate_task", input: {}, level: "ask", expect: "ask", why: "Ask every time asks for a helper" },
    { tool: "t3_thread_read", input: {}, level: "everything", expect: "deny", why: "a T3 tool no group opens" },
    { tool: "t3_environment_read", input: {}, expect: "none", why: "the allowed read runs as today" },
  ];
  for (const row of TABLE) {
    it(`${row.tool} ${JSON.stringify(row.input)} origin=${row.origin ?? (row.channel ? "channel" : "owner")} level=${row.level ?? "important"}${row.subagent ? " subagent" : ""} → ${row.expect} (${row.why})`, async () => {
      const shell = fakeShell(machine, row.subagent ? { projections: { "t-alpha": fakeShell(machine).native(SESSION_A, { lineage: { parentThreadId: "t-parent", relationshipToParent: "subagent" }, creationSource: "user" }) } } : {});
      const guard = guardFor(machine, { shell, level: row.level, origin: row.origin, channel: row.channel });
      const answer = await guard.handle(hookInput(machine, row.tool, row.input));
      assert.equal(answer.decision, row.expect, JSON.stringify(answer));
      if (row.expect === "deny") assert.ok(typeof answer.reason === "string" && answer.reason.length > 0);
    });
  }

  it("records a level's run of anything but a read, keyed by the call, and denies when it can't record", async () => {
    const uses = [];
    const guard = guardFor(machine, { uses });
    const input = hookInput(machine, "schedule_task", { prompt: "x" });
    assert.equal((await guard.handle(input)).decision, "none");
    assert.equal((await guard.handle(hookInput(machine, "list_scheduled_tasks"))).decision, "none");
    assert.deepEqual(uses, [{ botId: "alpha", level: "important", action: "routine-save", threadId: "t-alpha", requestId: input.tool_use_id, summary: "schedule_task" }]);
    const failing = createT3Guard({ paths: machine.paths, shell: () => fakeShell(machine), allowed: [], groups: { test: TEST_GROUP }, context: createGuardContext({ paths: machine.paths, shell: () => fakeShell(machine), attribution: async () => ({ origin: "owner" }), levelOf: async () => "important", channelChats: () => [] }), recordUse: () => { throw new Error("disk full"); } });
    assert.equal((await failing.handle(hookInput(machine, "schedule_task", {}))).decision, "deny");
  });

  it("gives the group the calling thread's context", async () => {
    let seen = null;
    const spy = { ...TEST_GROUP, check: (call, ctx) => ((seen = ctx), { action: "read" }) };
    const view = fakeShell(machine);
    const guard = createT3Guard({ paths: machine.paths, shell: () => view, allowed: [], groups: { spy }, context: createGuardContext({ paths: machine.paths, shell: () => view, attribution: async () => ({ origin: "routine" }), levelOf: async () => "everything", channelChats: () => [] }) });
    assert.equal((await guard.handle(hookInput(machine, "list_scheduled_tasks", {}, { agentId: "agent-1" }))).decision, "none");
    assert.equal(seen.botId, "alpha");
    assert.equal(seen.folder, fs.realpathSync(machine.folder("alpha")));
    assert.equal(seen.projectId, "p-alpha");
    assert.equal(seen.threadId, "t-alpha");
    assert.equal(seen.runId, "run-a");
    assert.equal(seen.origin, "routine");
    assert.equal(seen.subagent, false);
    assert.equal(seen.nativeAgent, true);
    assert.equal(seen.level, "everything");
    assert.deepEqual(seen.t3.projectThreads().map((thread) => thread.id), ["t-alpha"]);
    assert.ok(Object.isFrozen(seen));
  });

  it("decide() alone: a tool no group opens, and a group's verdict through the level table", async () => {
    const permissions = await loadPermissionsKit();
    const ctx = { level: "ask", projectId: "p-alpha" };
    assert.equal((await decide({ tool: "t3_queue", input: {} }, ctx, { permissions, groups: { test: TEST_GROUP } })).decision, "deny");
    assert.deepEqual(await decide({ tool: "schedule_task", input: {} }, ctx, { permissions, groups: { test: TEST_GROUP } }), { decision: "ask", action: "routine-save" });
  });
});

describe("T3 guard: who is calling (fail closed)", () => {
  let machine;
  before(() => (machine = fakeMachine()));
  after(() => machine.cleanup());
  const ask = (guard, input) => guard.handle(input);

  it("finds the Bot by its folder under either spelling of $HOME, and nothing else", () => {
    const real = fs.realpathSync(machine.folder("alpha"));
    assert.deepEqual(botOfCwd(machine.paths, machine.folder("alpha")), { botId: "alpha", folder: real });
    assert.deepEqual(botOfCwd(machine.paths, real), { botId: "alpha", folder: real });
    assert.deepEqual(botOfCwd(machine.paths, `${machine.folder("alpha")}/`), { botId: "alpha", folder: real });
    assert.equal(botOfCwd(machine.paths, path.join(machine.root, "into-alpha")), null, "a link elsewhere into a Bot folder");
    assert.equal(botOfCwd(machine.paths, machine.folder("gamma")), null, "a Bot-named folder that is a link");
    assert.equal(botOfCwd(machine.paths, path.join(machine.folder("alpha"), "notes")), null, "a folder inside a Bot");
    assert.equal(botOfCwd(machine.paths, machine.seat), null, "a room seat");
    assert.equal(botOfCwd(machine.paths, machine.paths.projectsDir), null);
    assert.equal(botOfCwd(machine.paths, "relative/alpha"), null);
    assert.equal(botOfCwd(machine.paths, path.join(machine.paths.projectsDir, "missing")), null);
  });

  const DENIED = [
    ["a cwd outside every Bot", (m) => hookInput(m, "schedule_task", {}, { cwd: m.root })],
    ["a symlinked cwd into a Bot folder", (m) => hookInput(m, "schedule_task", {}, { cwd: path.join(m.root, "into-alpha") })],
    ["a room seat's folder", (m) => hookInput(m, "schedule_task", {}, { cwd: m.seat })],
    ["an unknown session in a Bot's folder", (m) => hookInput(m, "schedule_task", {}, { session: "33333333-3333-4333-8333-333333333333" })],
    ["another Bot's session in this Bot's folder", (m) => hookInput(m, "schedule_task", {}, { session: SESSION_B })],
    ["this Bot's session from another Bot's folder", (m) => hookInput(m, "schedule_task", {}, { cwd: m.folder("beta") })],
    ["a session id that is no UUID", (m) => hookInput(m, "schedule_task", {}, { session: "../../t-alpha" })],
    ["no session id", (m) => ({ ...hookInput(m, "schedule_task"), session_id: undefined })],
    ["a tool outside t3-code", (m) => ({ ...hookInput(m, "schedule_task"), tool_name: "mcp__t3-code-evil__schedule_task" })],
    ["an input that is no object", (m) => ({ ...hookInput(m, "schedule_task"), tool_input: "projectId=p-beta" })],
    ["a body that is no object", () => ["schedule_task"]],
  ];
  for (const [name, input] of DENIED) {
    it(`denies ${name}`, async () => {
      const answer = await ask(guardFor(machine), input(machine));
      assert.equal(answer.decision, "deny", JSON.stringify(answer));
    });
  }

  it("denies while the launcher isn't connected to the server, and when the server's reads fail", async () => {
    const offline = createT3Guard({ paths: machine.paths, shell: () => null, allowed: ["t3_environment_read"], groups: { test: TEST_GROUP }, context: createGuardContext({ paths: machine.paths, shell: () => null, levelOf: async () => "everything", channelChats: () => [] }) });
    assert.equal((await offline.handle(hookInput(machine, "schedule_task"))).decision, "deny");
    // The allowed read needs no context: it runs as it does today.
    assert.equal((await offline.handle(hookInput(machine, "t3_environment_read"))).decision, "none");
    const failing = guardFor(machine, { shell: fakeShell(machine, { projectionFails: true }) });
    assert.equal((await failing.handle(hookInput(machine, "schedule_task"))).decision, "deny");
    assert.equal((await guardFor(machine, { levelFails: true }).handle(hookInput(machine, "schedule_task"))).decision, "deny");
  });

  it("denies a session no live run holds, or that two chats claim", async () => {
    const idle = fakeShell(machine, { threads: { "t-alpha": { projectId: "p-alpha", activeRunId: null } } });
    assert.equal((await guardFor(machine, { shell: idle }).handle(hookInput(machine, "schedule_task"))).decision, "deny");
    const view = fakeShell(machine);
    const twice = fakeShell(machine, { threads: { "t-alpha-2": { projectId: "p-alpha", activeRunId: "run-a2" } }, projections: { "t-alpha-2": view.native(SESSION_A) } });
    assert.equal((await guardFor(machine, { shell: twice }).handle(hookInput(machine, "schedule_task"))).decision, "deny");
    // Another instance's provider thread with the same id (a Codex Bot, the user's own instance) is not this session.
    const otherInstance = fakeShell(machine, { projections: { "t-alpha": { thread: {}, providerThreads: [{ providerInstanceId: "codex-bots", nativeThreadRef: { nativeId: SESSION_A } }] } } });
    assert.equal((await guardFor(machine, { shell: otherInstance }).handle(hookInput(machine, "schedule_task"))).decision, "deny");
  });

  it("takes a Claude subagent's call (a provider-made child thread on the same session) as its parent's", async () => {
    const view = fakeShell(machine);
    const shell = fakeShell(machine, { threads: { "t-child": { projectId: "p-alpha", activeRunId: "run-c" } }, projections: { "t-child": view.native(SESSION_A, { lineage: { parentThreadId: "t-alpha", relationshipToParent: "subagent" }, creationSource: "provider" }) } });
    let seen = null;
    const spy = { ...TEST_GROUP, check: (call, ctx) => ((seen = ctx), { action: "read" }) };
    const guard = createT3Guard({ paths: machine.paths, shell: () => shell, allowed: [], groups: { spy }, context: createGuardContext({ paths: machine.paths, shell: () => shell, attribution: async () => ({ origin: "owner" }), levelOf: async () => "important", channelChats: () => [] }) });
    assert.equal((await guard.handle(hookInput(machine, "list_scheduled_tasks", {}, { agentId: "a1" }))).decision, "none");
    assert.equal(seen.threadId, "t-alpha");
    assert.equal(seen.nativeAgent, true);
  });

  it("answers the probe by name, and only the probe", async () => {
    const guard = guardFor(machine);
    const nonce = "probe-nonce-0123456789";
    assert.deepEqual(await guard.handle({ ...hookInput(machine, "anything"), openbots_probe: nonce }), { decision: "deny", reason: `probe ${nonce}` });
    assert.equal((await guard.handle({ ...hookInput(machine, "t3_environment_read"), openbots_probe: "short" })).decision, "none");
  });
});

/** Runs `command` the way Claude runs a hook (`sh -c`, the input on stdin): `{ code, stdout, stderr, ms }`. */
function runHook(command, stdin, { timeoutMs = 20_000 } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn("/bin/sh", ["-c", command], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, ms: Date.now() - started });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(stdin);
  });
}
const quote = (word) => `'${String(word).replaceAll("'", "'\\''")}'`;

describe("T3 guard: the hook script exits 2 on every failure (Claude runs a call whose hook fails any other way)", () => {
  let dir;
  let tokenFile;
  let server;
  let url;
  let behavior = "none";
  const TOKEN = "t".repeat(43);
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-t3hook-"));
    tokenFile = path.join(dir, "token");
    fs.writeFileSync(tokenFile, `${TOKEN}\n`, { mode: 0o600 });
    server = http.createServer((req, res) => {
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(401).end();
      req.resume();
      req.on("end", () => {
        const answer = { none: { decision: "none" }, ask: { decision: "ask", reason: "level asks" }, deny: { decision: "deny", reason: "another Bot's project" }, allow: { decision: "allow" }, garbage: "not json" }[behavior];
        if (behavior === "500") return res.writeHead(500).end();
        if (behavior === "hang") return;
        res.writeHead(200, { "content-type": "application/json" }).end(typeof answer === "string" ? answer : JSON.stringify(answer));
      });
    });
    url = await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}/v1/t3-guard`)));
  });
  after(() => {
    server.closeAllConnections?.();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const command = ({ node = process.execPath, script = HOOK_SCRIPT, at = url, token = tokenFile, deadline } = {}) => `${[node, script, at, token, ...(deadline === undefined ? [] : [deadline])].map(quote).join(" ")} || exit 2`;
  const INPUT = JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "mcp__t3-code__schedule_task", tool_input: {}, session_id: SESSION_A, cwd: "/x" });

  it("none: exit 0, nothing printed", async () => {
    behavior = "none";
    assert.deepEqual(await runHook(command(), INPUT).then(({ code, stdout }) => ({ code, stdout })), { code: 0, stdout: "" });
  });
  it("ask: exit 0 with Claude's ask decision", async () => {
    behavior = "ask";
    const run = await runHook(command(), INPUT);
    assert.equal(run.code, 0);
    assert.deepEqual(JSON.parse(run.stdout), { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: "level asks" } });
  });
  it("deny: exit 2 with the reason on stderr", async () => {
    behavior = "deny";
    const run = await runHook(command(), INPUT);
    assert.equal(run.code, 2);
    assert.match(run.stderr, /another Bot's project/);
  });
  const FAILURES = [
    ["the route answers 500", { behavior: "500" }],
    ["the route answers something that is not JSON", { behavior: "garbage" }],
    ["the route answers allow (never passed on)", { behavior: "allow" }],
    ["malformed stdin", { stdin: "{not json" }],
    ["empty stdin", { stdin: "" }],
    ["stdin that is JSON but no hook input", { stdin: "[1,2]" }],
    ["the guard route is down", { at: "http://127.0.0.1:9/v1/t3-guard" }],
    ["a URL that is not the guard route", { at: "http://example.com/v1/t3-guard" }],
    ["no token file", { token: "/nonexistent/token" }],
    ["a token file that is a folder (a throw)", { token: "/" }],
    ["a wrong token", { tokenText: "w".repeat(43) }],
    ["node is missing", { node: "/nonexistent/node" }],
    ["the script is missing", { script: "/nonexistent/t3GuardHook.mjs" }],
  ];
  for (const [name, options] of FAILURES) {
    it(`exits 2 when ${name}`, async () => {
      behavior = options.behavior ?? "none";
      let token = options.token ?? tokenFile;
      if (options.tokenText) {
        token = path.join(dir, "wrong-token");
        fs.writeFileSync(token, options.tokenText);
      }
      const run = await runHook(command({ node: options.node, script: options.script, at: options.at, token }), options.stdin ?? INPUT);
      assert.equal(run.code, 2, `${name}: ${run.stderr}`);
      assert.equal(run.stdout, "");
    });
  }
  it("exits 2 when the route hangs, within its own deadline (3 s, far below Claude's 30 s)", async () => {
    behavior = "hang";
    const run = await runHook(command(), INPUT);
    assert.equal(run.code, 2);
    assert.ok(run.ms >= 2_900 && run.ms < 10_000, `${run.ms} ms`);
    // A shorter deadline is honoured; a longer one is not.
    const short = await runHook(command({ deadline: "300" }), INPUT);
    assert.ok(short.code === 2 && short.ms < 2_500, `${short.ms} ms`);
    const long = await runHook(command({ deadline: "60000" }), INPUT);
    assert.ok(long.code === 2 && long.ms < 10_000, `${long.ms} ms`);
  });
  it("exits 2 when stdin never ends", async () => {
    const child = spawn("/bin/sh", ["-c", command({ deadline: "300" })], { stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.write("{");
    const code = await new Promise((resolve) => child.on("close", resolve));
    child.stdin.destroy();
    assert.equal(code, 2);
  });
});

describe("T3 guard: install, probe and the control API route", () => {
  let machine;
  let server;
  let port;
  let master;
  const call = (headers, body, url = "/v1/t3-guard", method = "POST") =>
    new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, "content-type": "application/json", ...headers } }, (res) => {
        let raw = "";
        res.on("data", (chunk) => (raw += chunk));
        res.on("end", () => resolve({ status: res.statusCode, json: raw ? JSON.parse(raw) : null }));
      });
      req.on("error", reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  before(async () => {
    machine = fakeMachine();
    master = ensureControlToken(machine.paths.controlDir);
    server = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, ensureOnStart: false });
    port = server.address().port;
  });
  after(() => {
    server?.close();
    machine?.cleanup();
  });

  it("installs the hook as `'<node>' '<script>' '<route>' '<token file>' || exit 2`, with a 0600 token", () => {
    const install = t3GuardInstall(machine.paths, { managedProblem: () => null });
    assert.equal(install.problem, null);
    const [entry] = install.hook.hooks;
    assert.equal(install.hook.matcher, "mcp__t3-code__.*");
    assert.equal(entry.timeout, 30);
    assert.ok(entry.command.endsWith(" || exit 2"), entry.command);
    assert.ok(entry.command.includes(`'${fs.realpathSync(HOOK_SCRIPT)}'`) && entry.command.includes("/v1/t3-guard'") && entry.command.includes(`'${path.join(machine.paths.controlDir, GUARD_TOKEN_FILE)}'`));
    assert.equal(fs.statSync(path.join(machine.paths.controlDir, GUARD_TOKEN_FILE)).mode & 0o777, 0o600);
    assert.equal(t3GuardInstall(machine.paths, { script: "/nonexistent.mjs", managedProblem: () => null }).hook, null);
    assert.equal(t3GuardInstall(machine.paths, { node: "/nonexistent/node", managedProblem: () => null }).hook, null);
    assert.match(t3GuardInstall(machine.paths, { managedProblem: () => "managed-settings.json turns every hook off" }).problem, /turns every hook off/);
  });

  it("reads a managed setting that turns our hooks off as the guard missing", () => {
    const managed = path.join(machine.root, "managed-settings.json");
    const dropIns = path.join(machine.root, "managed-settings.d");
    fs.mkdirSync(dropIns);
    assert.equal(managedHooksProblem({ locations: [managed, dropIns] }), null);
    fs.writeFileSync(managed, JSON.stringify({ permissions: {} }));
    assert.equal(managedHooksProblem({ locations: [managed, dropIns] }), null);
    fs.writeFileSync(path.join(dropIns, "10-org.json"), JSON.stringify({ allowManagedHooksOnly: true }));
    assert.match(managedHooksProblem({ locations: [managed, dropIns] }), /allowManagedHooksOnly/);
    fs.writeFileSync(managed, JSON.stringify({ disableAllHooks: true }));
    assert.match(managedHooksProblem({ locations: [managed] }), /disableAllHooks/);
    fs.writeFileSync(managed, "{nope");
    assert.match(managedHooksProblem({ locations: [managed] }), /can't be read/);
  });

  it("treats a Bot or seat folder whose own settings turn hooks off as the guard missing, and drops the key from the settings the launcher writes", async () => {
    const alpha = machine.folder("alpha");
    fs.mkdirSync(path.join(alpha, ".claude"), { recursive: true });
    assert.equal(folderHooksProblem([alpha, machine.seat]), null);
    fs.writeFileSync(path.join(alpha, ".claude", "settings.local.json"), JSON.stringify({ disableAllHooks: true }));
    assert.match(folderHooksProblem([alpha]), /settings\.local\.json turns every hook off/);
    fs.rmSync(path.join(alpha, ".claude", "settings.local.json"));
    fs.symlinkSync("/etc/hosts", path.join(alpha, ".claude", "settings.local.json"));
    assert.match(folderHooksProblem([alpha]), /not a plain file/);
    fs.rmSync(path.join(alpha, ".claude", "settings.local.json"));
    fs.mkdirSync(path.join(machine.seat, ".claude"), { recursive: true });
    fs.writeFileSync(path.join(machine.seat, ".claude", "settings.json"), JSON.stringify({ disableAllHooks: true }));
    assert.match(folderHooksProblem([alpha, machine.seat]), /settings\.json turns every hook off/);
    fs.rmSync(path.join(machine.seat, ".claude"), { recursive: true });
    // The launcher's own folder settings never carry it, whatever was there.
    fs.writeFileSync(path.join(alpha, ".claude", "settings.json"), JSON.stringify({ disableAllHooks: true, permissions: { deny: ["Bash(curl:*)"] } }));
    writeEndpoints(machine.paths, { t3: "http://127.0.0.1:4773", control: `http://127.0.0.1:${port}` });
    ensureBotsSettings(machine.paths, { t3GuardProbe: await probeT3Guard(t3GuardInstall(machine.paths).hook), t3Probe: null });
    const written = JSON.parse(fs.readFileSync(path.join(alpha, ".claude", "settings.json"), "utf8"));
    assert.equal(written.disableAllHooks, undefined);
    assert.ok(written.permissions.deny.includes("Bash(curl:*)"));
    assert.equal(botsProviderInfo(machine.paths).t3Guard, "ok", botsProviderInfo(machine.paths).t3GuardProblem);
    fs.writeFileSync(path.join(alpha, ".claude", "settings.local.json"), JSON.stringify({ disableAllHooks: true }));
    ensureBotsSettings(machine.paths, { t3Probe: null });
    assert.equal(botsProviderInfo(machine.paths).t3Guard, "missing");
    assert.match(botsProviderInfo(machine.paths).t3GuardProblem, /disableAllHooks/);
    fs.rmSync(path.join(alpha, ".claude", "settings.local.json"));
  });

  it("gives the guard token the guard route alone: never another route, never from a browser; the master token can't use the guard route", async () => {
    const guard = ensureGuardToken(machine.paths.controlDir);
    const auth = (token) => ({ authorization: `Bearer ${token}` });
    const answered = await call(auth(guard), hookInput(machine, "t3_environment_read"));
    assert.equal(answered.status, 200);
    assert.deepEqual(answered.json, { decision: "none" });
    // The guard route denies what it can't place (no live shell in this test server).
    assert.equal((await call(auth(guard), hookInput(machine, "schedule_task"))).json.decision, "deny");
    for (const [method, url] of [["GET", "/v1/bots-provider"], ["GET", "/v1/health"], ["GET", "/v1/permissions"], ["POST", "/v1/bots-provider/ensure"], ["GET", "/v1/devices/self"]]) {
      assert.equal((await call(auth(guard), method === "POST" ? {} : undefined, url, method)).status, 403, `${method} ${url}`);
    }
    assert.equal((await call({ ...auth(guard), origin: "http://127.0.0.1:5175" }, hookInput(machine, "t3_environment_read"))).status, 403);
    assert.equal((await call(auth(master), hookInput(machine, "t3_environment_read"))).status, 403);
    assert.equal((await call(auth("x".repeat(43)), hookInput(machine, "t3_environment_read"))).status, 401);
    const self = await call(auth(master), undefined, "/v1/devices/self", "GET");
    assert.ok(!self.json.scopes.includes("t3-guard"), self.json.scopes.join(", "));
  });

  it("passes the probe only when the route itself answered, and opens the guard only on a pass of the command it wrote", async () => {
    writeEndpoints(machine.paths, { t3: "http://127.0.0.1:4773", control: `http://127.0.0.1:${port}` });
    const { hook } = t3GuardInstall(machine.paths);
    const pass = await probeT3Guard(hook);
    assert.equal(pass.ok, true, pass.detail);
    // The route down: the hook fails closed, which is no pass.
    writeEndpoints(machine.paths, { t3: "http://127.0.0.1:4773", control: "http://127.0.0.1:9" });
    const down = await probeT3Guard(t3GuardInstall(machine.paths).hook);
    assert.equal(down.ok, false);
    assert.equal((await probeT3Guard(null)).ok, false);
    // ensure: the hook entry is written either way; the guard is ready only with a pass for exactly that command.
    writeEndpoints(machine.paths, { t3: "http://127.0.0.1:4773", control: `http://127.0.0.1:${port}` });
    ensureBotsSettings(machine.paths, { t3GuardProbe: null, t3Probe: null });
    const settings = () => JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8"));
    assert.equal(settings().hooks.PreToolUse.filter((entry) => entry.hooks[0].command.includes("t3GuardHook.mjs")).length, 1);
    assert.equal(botsProviderInfo(machine.paths).t3Guard, "missing");
    ensureBotsSettings(machine.paths, { t3GuardProbe: down, t3Probe: null });
    assert.equal(botsProviderInfo(machine.paths).t3Guard, "missing");
    ensureBotsSettings(machine.paths, { t3GuardProbe: await probeT3Guard(t3GuardInstall(machine.paths).hook), t3Probe: null });
    assert.equal(botsProviderInfo(machine.paths).t3Guard, "ok", botsProviderInfo(machine.paths).t3GuardProblem);
    // A sync caller keeps the last verdict; a changed command (another control port) needs a new pass.
    ensureBotsSettings(machine.paths, { t3Probe: null });
    assert.equal(botsProviderInfo(machine.paths).t3Guard, "ok");
    writeEndpoints(machine.paths, { t3: "http://127.0.0.1:4773", control: "http://127.0.0.1:9" });
    ensureBotsSettings(machine.paths, { t3Probe: null });
    assert.equal(botsProviderInfo(machine.paths).t3Guard, "missing");
    assert.match(botsProviderInfo(machine.paths).t3GuardProblem, /changed/);
    assert.equal(settings().disableAllHooks, undefined);
  });
});
