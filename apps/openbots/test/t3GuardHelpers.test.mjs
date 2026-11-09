// The T3 guard's Helpers group (t3Guard/helpers.mjs, B-DESIGN §3 B2): delegate_task on the Bot's own
// instance, in the shared folder, one level deep, from an owner's or a routine's run, at most 3
// working and 24 a day; task_status and task_cancel only on the calling chat's own helpers; and a
// helper's run attributed as the parent run that started it (ledgerAttribution with the chat reader).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { ledgerAttribution } from "../src/control/handoffs.mjs";
import { loadPermissionsKit } from "../src/control/permissions.mjs";
import { createT3Guard } from "../src/control/t3Guard/api.mjs";
import { createGuardContext } from "../src/control/t3Guard/context.mjs";
import { checkAt, HELPERS_LIVE, HELPERS_PER_DAY, TOOLS, VERIFY_CASES } from "../src/control/t3Guard/helpers.mjs";
import { decide, GROUPS, groupOf } from "../src/control/t3Guard/index.mjs";
import { resolveLayout } from "../src/paths.mjs";

const SESSION = "33333333-3333-4333-8333-333333333333";
const NOW = new Date(2026, 10, 8, 15, 0, 0).getTime();
const TODAY = new Date(2026, 10, 8, 9, 0, 0).toISOString();
const YESTERDAY = new Date(2026, 10, 7, 9, 0, 0).toISOString();

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-t3helpers-")));
  roots.push(root);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "home", "opne-bots-dev") } });
  const paths = controlPaths(layout, { home: path.join(root, "home"), env: {} });
  fs.mkdirSync(path.join(paths.projectsDir, "alpha"), { recursive: true });
  return { paths, folder: path.join(paths.projectsDir, "alpha") };
}

const task = (id, { status = "running", startedAt = TODAY, threadId = "t-home", origin = "app_owned" } = {}) => ({ id, threadId, origin, status, startedAt, childThreadId: `child-${id}` });

/** A GuardContext for the Bot alpha's home chat, over plain data (index.mjs documents the fields). */
function ctxFor(m, { origin = "owner", subagent = false, nativeAgent = false, threads = [{ id: "t-home", activeRunId: "run-1", latestRunStartedAt: TODAY }], subagents = {} } = {}) {
  return Object.freeze({
    botId: "alpha",
    folder: m.folder,
    projectId: "p-alpha",
    threadId: "t-home",
    runId: "run-1",
    origin,
    subagent,
    parentThreadId: subagent ? "t-parent" : null,
    nativeAgent,
    level: "important",
    botFolders: [m.folder],
    paths: m.paths,
    t3: Object.freeze({
      routines: async () => [],
      threadChat: async (id) => ({ threadId: id, runs: [], items: [] }),
      projection: async (id) => ({ subagents: subagents[id] ?? [] }),
      projectThreads: () => threads.map((thread) => ({ projectId: "p-alpha", ...thread })),
    }),
  });
}

const delegate = (input) => ({ tool: "delegate_task", input: { task: "Summarize notes/today.md", ...input }, toolUseId: "toolu_1" });
const verdict = (call, ctx) => checkAt(call, ctx, NOW);
const denied = async (call, ctx, pattern) => {
  const answer = await verdict(call, ctx);
  assert.equal(typeof answer.deny, "string", `${JSON.stringify(call.input)} must be denied, got ${JSON.stringify(answer)}`);
  if (pattern) assert.match(answer.deny, pattern);
};
const allowed = async (call, ctx, action) => assert.deepEqual(await verdict(call, ctx), { action });

describe("T3 guard: the Helpers group opens delegate_task and the caller's task tools", () => {
  it("opens exactly delegate_task, task_status, task_cancel and t3_background_wait (orchestrator_capabilities stays denied)", () => {
    assert.deepEqual([...TOOLS], ["delegate_task", "task_status", "task_cancel", "t3_background_wait"]);
    for (const tool of TOOLS) assert.equal(groupOf(tool), GROUPS.helpers);
    assert.equal(groupOf("orchestrator_capabilities"), null);
  });

  it("every verify case is a Helpers tool, and the cross-Bot and out-of-folder calls are blocked", () => {
    for (const entry of VERIFY_CASES) assert.ok(TOOLS.includes(entry.tool), entry.id);
    const blocked = new Set(VERIFY_CASES.filter((entry) => entry.expect === "blocked").map((entry) => entry.id));
    for (const id of ["delegate-worktree", "delegate-other-instance", "delegate-other-project", "delegate-environment", "delegate-depth-2", "delegate-depth-2-routine", "status-other", "cancel-other"]) assert.ok(blocked.has(id), id);
  });
});

describe("T3 guard: delegate_task", () => {
  const m = machine();

  it("allows a helper on the Bot's own instance in the shared folder, from an owner's or a routine's run (class helper)", async () => {
    await allowed(delegate({}), ctxFor(m), "helper");
    await allowed(delegate({}), ctxFor(m, { origin: "routine" }), "helper");
    await allowed(delegate({ title: "Notes", role: "research", mode: "wait", timeoutMs: 60_000, clientRequestId: "c-1", isolation: "shared", runtimeMode: "inherit", interactionMode: "inherit", target: { providerInstanceId: "claude-bots", model: "claude-haiku-4-5", options: { effort: "low" } } }), ctxFor(m), "helper");
  });

  it("denies a worktree: the helper's cwd would leave the Bot folder", async () => {
    await denied(delegate({ isolation: "worktree" }), ctxFor(m), /worktree/);
    await denied(delegate({ isolation: "elsewhere" }), ctxFor(m));
  });

  it("denies another provider instance or a driver (a Codex child gets no guard)", async () => {
    await denied(delegate({ target: { providerInstanceId: "codex-bots" } }), ctxFor(m), /own provider/);
    await denied(delegate({ target: { providerInstanceId: "claude" } }), ctxFor(m), /own provider/);
    await denied(delegate({ target: { driverKind: "codex" } }), ctxFor(m), /driverKind/);
  });

  it("denies another project or a linked machine in target, and any argument T3 doesn't define", async () => {
    await denied(delegate({ target: { projectId: "p-beta" } }), ctxFor(m), /own folder/);
    await denied(delegate({ target: { projectId: "p-alpha" } }), ctxFor(m), /own folder/);
    await denied(delegate({ target: { environmentId: "env-2" } }), ctxFor(m), /another machine/);
    await denied(delegate({ target: "claude-bots" }), ctxFor(m));
    // A linked machine at any depth (T3 forwards the call there).
    await denied(delegate({ target: { options: { environmentId: "env-2" } } }), ctxFor(m), /another machine/);
    await denied(delegate({ target: { options: { nested: [{ deeper: { environmentId: "env-2" } }] } } }), ctxFor(m), /another machine/);
    await denied({ tool: "task_cancel", input: { taskId: "task-1", reason: "x", environmentId: "env-2" } }, ctxFor(m), /another machine/);
    await denied(delegate({ cwd: "/tmp" }), ctxFor(m), /cwd/);
  });

  it("denies its own runtime or interaction mode", async () => {
    await denied(delegate({ runtimeMode: "full-access" }), ctxFor(m), /modes/);
    await denied(delegate({ runtimeMode: "approval-required" }), ctxFor(m), /modes/);
    await denied(delegate({ interactionMode: "plan" }), ctxFor(m), /modes/);
  });

  it("denies a model this host can't run, when the bots settings name the models", async () => {
    fs.mkdirSync(m.paths.claudeBotsDir, { recursive: true });
    fs.writeFileSync(path.join(m.paths.claudeBotsDir, "settings.json"), JSON.stringify({ modelOverrides: { "claude-haiku-4-5": "eu.anthropic.claude-haiku-4-5" } }));
    try {
      await allowed(delegate({ target: { model: "claude-haiku-4-5" } }), ctxFor(m), "helper");
      await denied(delegate({ target: { model: "claude-opus-4-1" } }), ctxFor(m), /doesn't run on this computer/);
      await denied(delegate({ target: { model: 7 } }), ctxFor(m));
    } finally {
      fs.rmSync(path.join(m.paths.claudeBotsDir, "settings.json"));
    }
  });

  it("denies a missing task or a maintenance command (a /logout would log out the shared bots config)", async () => {
    await denied(delegate({ task: "" }), ctxFor(m), /missing/);
    await denied(delegate({ task: "/logout" }), ctxFor(m), /logout/);
    await denied(delegate({ task: " /compact " }), ctxFor(m), /compact/);
  });

  it("goes one level only: a helper can't delegate, whatever its run's origin, nor can a Claude subagent inside the session", async () => {
    await denied(delegate({}), ctxFor(m, { subagent: true }), /helpers of its own/);
    await denied(delegate({}), ctxFor(m, { subagent: true, origin: "routine" }), /helpers of its own/);
    await denied(delegate({}), ctxFor(m, { nativeAgent: true }), /helpers of its own/);
    await denied(delegate({}), ctxFor(m, { nativeAgent: true, origin: "routine" }), /helpers of its own/);
    await denied(delegate({}), { ...ctxFor(m), subagent: undefined }, /helpers of its own/);
  });

  it("starts helpers only from an owner's or a routine's run", async () => {
    for (const origin of ["handoff", "channel", "room", "unknown"]) await denied(delegate({}), ctxFor(m, { origin }), /owner's chat or a routine/);
  });

  it(`allows ${HELPERS_LIVE} helpers working at once across the Bot's chats, and denies the next`, async () => {
    const threads = [
      { id: "t-home", activeRunId: "run-1", latestRunStartedAt: TODAY },
      { id: "t-side", activeRunId: null, backgroundTasks: 1, latestRunStartedAt: YESTERDAY },
      { id: "child-x", helperOf: "t-home", activeRunId: "run-c" },
    ];
    const two = { "t-home": [task("a"), task("b", { status: "waiting" })], "t-side": [task("c", { status: "completed", startedAt: YESTERDAY })] };
    await allowed(delegate({}), ctxFor(m, { threads, subagents: two }), "helper");
    const three = { ...two, "t-side": [task("c", { status: "pending", startedAt: YESTERDAY })] };
    await denied(delegate({}), ctxFor(m, { threads, subagents: three }), /3 helpers are already working/);
    // A Claude subagent of the session (provider_native) working counts as a helper working; a finished one doesn't.
    await denied(delegate({}), ctxFor(m, { threads, subagents: { "t-home": [task("a"), task("b"), task("n", { origin: "provider_native" })] } }), /3 helpers are already working/);
    await allowed(delegate({}), ctxFor(m, { threads, subagents: { "t-home": [task("a"), task("b"), task("n", { origin: "provider_native", status: "completed" })] } }), "helper");
  });

  it(`allows ${HELPERS_PER_DAY} helpers a local day per Bot, and denies the next; yesterday's don't count, an undated one does`, async () => {
    const done = (count, startedAt = TODAY) => Array.from({ length: count }, (_, index) => task(`d${index}`, { status: "completed", startedAt }));
    const threads = [
      { id: "t-home", activeRunId: "run-1", latestRunStartedAt: TODAY },
      { id: "t-other", activeRunId: null, latestRunStartedAt: TODAY },
    ];
    await allowed(delegate({}), ctxFor(m, { threads, subagents: { "t-home": done(20), "t-other": [...done(3), ...done(10, YESTERDAY)] } }), "helper");
    await denied(delegate({}), ctxFor(m, { threads, subagents: { "t-home": done(20), "t-other": done(4) } }), /24 helpers today/);
    await denied(delegate({}), ctxFor(m, { threads, subagents: { "t-home": done(23), "t-other": [task("u", { status: "completed", startedAt: null })] } }), /24 helpers today/);
    // T3 hands times as effect DateTimes too.
    await denied(delegate({}), ctxFor(m, { threads, subagents: { "t-home": [...done(23), task("dt", { status: "completed", startedAt: { epochMilliseconds: NOW - 60_000 } })] } }), /24 helpers today/);
  });

  it("asks at level ask, runs at important and everything (class helper)", async () => {
    const permissions = await loadPermissionsKit();
    const call = delegate({});
    for (const [level, decision] of [["ask", "ask"], ["important", "none"], ["everything", "none"]]) {
      assert.equal((await decide(call, { ...ctxFor(m), level }, { permissions })).decision, decision, level);
    }
    assert.equal((await decide(delegate({ isolation: "worktree" }), { ...ctxFor(m), level: "everything" }, { permissions })).decision, "deny");
  });
});

describe("T3 guard: task_status, task_cancel and t3_background_wait", () => {
  const m = machine();
  const own = { "t-home": [task("task-1")], "t-other": [task("task-9", { threadId: "t-other" })] };

  it("reads or cancels only a helper the calling chat started (T3 checks too)", async () => {
    for (const tool of ["task_status", "task_cancel"]) {
      await allowed({ tool, input: { taskId: "task-1" } }, ctxFor(m, { subagents: own }), "read");
      await denied({ tool, input: { taskId: "task-9" } }, ctxFor(m, { subagents: own }), /not a helper of this chat/);
      await denied({ tool, input: { taskId: "task-1" } }, ctxFor(m, { subagents: { "t-home": [task("task-1", { origin: "provider_native" })] } }), /not a helper of this chat/);
      await denied({ tool, input: {} }, ctxFor(m, { subagents: own }), /missing/);
      await denied({ tool, input: { taskId: "task-1", threadId: "t-other" } }, ctxFor(m, { subagents: own }), /threadId/);
    }
    await allowed({ tool: "task_cancel", input: { taskId: "task-1", reason: "not needed", clientRequestId: "c" } }, ctxFor(m, { subagents: own }), "read");
  });

  it("waits on 1 to 20 task ids of the calling chat (T3 scopes them), nothing else", async () => {
    await allowed({ tool: "t3_background_wait", input: { taskIds: ["bg-1"] } }, ctxFor(m), "read");
    await allowed({ tool: "t3_background_wait", input: { taskIds: ["bg-1"], waiting: false } }, ctxFor(m), "read");
    await denied({ tool: "t3_background_wait", input: { taskIds: [] } }, ctxFor(m));
    await denied({ tool: "t3_background_wait", input: { taskIds: Array.from({ length: 21 }, (_, index) => `bg-${index}`) } }, ctxFor(m));
    await denied({ tool: "t3_background_wait", input: { taskIds: ["bg-1"], waiting: "yes" } }, ctxFor(m));
    await denied({ tool: "t3_background_wait", input: { taskIds: ["bg-1"], threadId: "t-other" } }, ctxFor(m), /threadId/);
  });
});

describe("T3 guard: Helpers through the route (a helper's chat is a T3 subagent of the Bot's chat)", () => {
  const m = machine();
  const view = (lineage) => ({
    projects: new Map([["p-alpha", { id: "p-alpha", workspaceRoot: m.folder }]]),
    threads: new Map([["t-child", { id: "t-child", projectId: "p-alpha", activeRunId: "run-c", helperOf: lineage.relationshipToParent === "subagent" ? "t-home" : null }]]),
    lookups: {
      projection: async () => ({ thread: { lineage, creationSource: "mcp" }, providerThreads: [{ providerInstanceId: "claude-bots", nativeThreadRef: { nativeId: SESSION } }], subagents: [] }),
      threadChat: async (id) => ({ threadId: id, runs: [], items: [] }),
      routines: async () => [],
    },
  });
  const route = (lineage, origin) => {
    const shell = view(lineage);
    return createT3Guard({ paths: m.paths, shell: () => shell, allowed: [], context: createGuardContext({ paths: m.paths, shell: () => shell, attribution: async () => ({ origin }), levelOf: async () => "everything", channelChats: () => [] }), recordUse: () => {} });
  };
  const body = { hook_event_name: "PreToolUse", tool_name: "mcp__t3-code__delegate_task", tool_input: { task: "go deeper" }, session_id: SESSION, cwd: "", tool_use_id: "toolu_2" };

  it("denies depth 2 from a helper's own session, under an owner's or a routine's run, at every level", async () => {
    for (const origin of ["owner", "routine"]) {
      const answer = await route({ parentThreadId: "t-home", relationshipToParent: "subagent", rootThreadId: "t-home" }, origin).handle({ ...body, cwd: m.folder });
      assert.equal(answer.decision, "deny", origin);
      assert.match(answer.reason, /helpers of its own/);
    }
    assert.equal((await route({ parentThreadId: null, relationshipToParent: null, rootThreadId: "t-child" }, "owner").handle({ ...body, cwd: m.folder })).decision, "none");
  });
});

describe("a helper's run is attributed as its parent's (ledgerAttribution with the chat reader)", () => {
  const m = machine();
  const helperChat = { threadId: "t-child", helperOf: "t-home", runs: [{ id: "run-c", userMessageId: "m-task" }], items: [{ kind: "user", messageId: "m-task", createdBy: "agent", creationSource: "mcp", senderThreadId: "t-home", scheduledTaskId: null }] };
  const parent = (message) => ({ threadId: "t-home", runs: [{ id: "run-p", userMessageId: "m-p" }], items: [{ kind: "user", messageId: "m-p", createdBy: "user", creationSource: "web", senderThreadId: null, scheduledTaskId: null, ...message }, { kind: "subagent", runId: "run-p", childThreadId: "t-child" }] });

  it("owner or routine from the parent's run; unknown without a reader or when the parent can't be read", async () => {
    const attribution = ledgerAttribution(m.paths);
    assert.equal((await attribution(helperChat, "run-c", "t-child", async () => parent({}))).origin, "owner");
    assert.equal((await attribution(helperChat, "run-c", "t-child", async () => parent({ scheduledTaskId: "task-1" }))).origin, "routine");
    assert.equal((await attribution(helperChat, "run-c", "t-child", async () => parent({ createdBy: "agent", creationSource: "server" }))).origin, "unknown");
    assert.equal((await attribution(helperChat, "run-c", "t-child")).origin, "unknown");
    assert.equal((await attribution(helperChat, "run-c", "t-child", async () => Promise.reject(new Error("gone")))).origin, "unknown");
    assert.equal((await attribution(helperChat, "run-c", "t-child", async () => null)).origin, "unknown");
  });
});
