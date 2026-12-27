// The Bots' offline safety suite (scripts/verify-bots-offline.mjs): (g), (c), (o): background tasks, T3's own tools and the guard, models and the output style.
// A check group: it runs when the suite imports it, in the suite's order, inside its try block. Only the suite imports it.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { ensureBotsSettings, MANAGED_ENV, T3_ALLOWED_TOOLS, T3_ASK_TOOLS, T3_BROWSER_TOOLS, T3_GUARDED_TOOLS } from "../../../../apps/openbots/src/control/botsSettings.mjs";
import { recordLauncher } from "../../../../apps/openbots/src/control/door.mjs";
import { writeEndpoints } from "../../../../apps/openbots/src/control/endpoints.mjs";
import { createT3Guard, ensureGuardToken, guardBearer, HOOK_TIMEOUT_S, isGuardHookEntry, NONCE_HEADER, signVerdict, t3GuardInstall } from "../../../../apps/openbots/src/control/t3Guard/api.mjs";
import { createGuardContext } from "../../../../apps/openbots/src/control/t3Guard/context.mjs";
import { GROUPS, VERIFY_CASES } from "../../../../apps/openbots/src/control/t3Guard/index.mjs";
import { REPO_ROOT } from "../../../../apps/openbots/src/paths.mjs";
import { fail } from "../../common.mjs";
import { t3McpToolNames } from "../../t3McpTools.mjs";
import { nextPort, say } from "../setup.mjs";
import { root, linkHome, layout, paths, sandboxed, NO_SANDBOX, server, settingsFile, generated, realBuilt } from "../host.mjs";
import { session, allowOnce, decline, toolResults, check } from "../harness.mjs";

// (g) No background task, so no turn the Bot starts on its own (real-Claude QA RC-01): the model
// asks for a background `sleep … && echo` (read-only to Claude: no card), a background subagent
// and a foreground command longer than its timeout; the session stays open afterwards the way T3
// keeps it. With the generated settings (MANAGED_ENV) nothing runs in the background, no task
// notification arrives and there is no second turn. Control: without the variable both start in
// the background and Claude answers their notifications with a turn of its own.
if (!sandboxed) {
  say(`SKIP  (g) ${NO_SANDBOX}: the background-task checks run Bash in the sandbox`);
} else {
  const withoutEnv = (settings) => {
    const copy = JSON.parse(JSON.stringify(settings));
    for (const name of Object.keys(MANAGED_ENV)) delete copy.env?.[name];
    return copy;
  };
  const bgRun = async (runLabel, settings) => {
    const run = await session(runLabel, {
      settings,
      pathValue: realBuilt.value,
      tools: [
        // Long enough to end after the turn: a notification that arrives while the turn still runs
        // joins that turn, and the control then saw no turn of its own (seen with `sleep 3`).
        { name: "Bash", input: { command: "sleep 10 && echo later > bg.txt", description: "Wait, then write a reminder", run_in_background: true } },
        { name: "Task", input: { description: "wait in the background", prompt: "OFFLINE-SUBAGENT sub-bg.txt", subagent_type: "general-purpose", run_in_background: true } },
        { name: "Bash", input: { command: "sleep 6 && echo late > fg.txt", description: "A long wait", timeout: 2000 } },
        { name: "Workflow", input: { script: "export const meta = { name: 'bg-test', description: 'test', phases: [] }\nconst r = await agent('OFFLINE-SUBAGENT sub-wf.txt', { agentType: 'general-purpose' })\nreturn r\n" } },
      ],
      sdk: allowOnce,
      linger: 15_000,
    });
    const results = toolResults(run.files).map((block) => (typeof block.content === "string" ? block.content : JSON.stringify(block.content)));
    // A task notification is a user message Claude adds to the session (tool descriptions name the tag too).
    const notifications = run.files
      .flatMap(({ file }) => fs.readFileSync(file, "utf8").split("\n"))
      .filter((line) => line.includes("<task-notification>"))
      .filter((line) => {
        try {
          const entry = JSON.parse(line);
          return entry.type === "user" || entry.type === "queue-operation" || entry.type === "attachment";
        } catch {
          return false;
        }
      });
    return {
      run,
      results,
      notified: notifications.length > 0,
      backgrounded: results.some((text) => /running in background with ID|Async agent launched|launched in background/i.test(text)),
      late: fs.existsSync(path.join(run.botDir, "fg.txt")),
    };
  };
  const fixed = await bgRun("background", generated);
  check(
    "g",
    "(g) no background task: a background Bash (`sleep … && echo`), a background subagent and an over-long foreground command never start a turn of their own (no task notification, one result); the over-long command does not finish later",
    fixed.run.results === 1 && !fixed.notified && !fixed.backgrounded && !fixed.late && generated.env?.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS === "1",
    `results: ${fixed.run.results}; task notification: ${fixed.notified}; fg.txt written later: ${fixed.late}; tool results: ${fixed.results.map((text) => text.replace(/\s+/g, " ").slice(0, 70)).join(" | ")}`,
  );
  const open = await bgRun("background-control", withoutEnv(generated));
  check(
    "g-control",
    "(g) control: without CLAUDE_CODE_DISABLE_BACKGROUND_TASKS the background Bash and subagent start in the background and their notifications start a second turn",
    open.run.results >= 2 && open.notified && open.backgrounded,
    `results: ${open.run.results}; task notification: ${open.notified}; fg.txt written later: ${open.late}; tool results: ${open.results.map((text) => text.replace(/\s+/g, " ").slice(0, 70)).join(" | ")}`,
  );
  // Control: background tasks off, but the Workflow tool allowed (no name deny, no CLAUDE_CODE_DISABLE_WORKFLOWS).
  const workflowOn = JSON.parse(JSON.stringify(generated));
  workflowOn.permissions.deny = workflowOn.permissions.deny.filter((rule) => rule !== "Workflow");
  delete workflowOn.env.CLAUDE_CODE_DISABLE_WORKFLOWS;
  const flow = await bgRun("background-workflow-control", workflowOn);
  check(
    "g-workflow-control",
    "(g) control: with background tasks off but the Workflow tool allowed, a workflow still runs in the background and its notification starts a second turn (why Workflow is denied by name)",
    flow.run.results >= 2 && flow.notified && flow.results.some((text) => /Workflow launched in background/.test(text)),
    `results: ${flow.run.results}; task notification: ${flow.notified}; tool results: ${flow.results.map((text) => text.replace(/\s+/g, " ").slice(0, 70)).join(" | ")}`,
  );
}

// (c) T3's own tools (real-Claude QA RC-07) and the T3 guard (t3Guard/index.mjs). A stub `t3-code`
// (http, every tool name the pinned T3 defines) is passed the way T3's claudeAgent passes it, with
// T3's `--allowedTools mcp__t3-code__*`, and every session runs the bots settings' PreToolUse hook
// (the real t3GuardHook.mjs and its token) against a guard route here: the launcher's own handler
// over a stand-in of T3's shell in which the session's id is its Bot thread's native session.
// Only the allowed and asked tools are offered; a denied read of another thread never reaches the
// server; the allowed one runs with no card, through the hook. Then every guard group's
// VERIFY_CASES, and the controls on a guard group of this check alone (list_scheduled_tasks and
// schedule_task opened here only): with the hook entry removed, a cross-project read reaches T3
// (the hook is load-bearing); with the guard route answering 500 or hanging, the call is blocked.
// Control: with the deny list as it was before, `t3_thread_read` runs with no card.
{
  const t3Tools = t3McpToolNames(path.join(REPO_ROOT, "vendor", "t3code")).names;
  const calls = [];
  const callArgs = [];
  const t3Stub = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      if (req.method !== "POST") return res.writeHead(405).end();
      let message;
      try {
        message = JSON.parse(body);
      } catch {
        return res.writeHead(400).end();
      }
      if (message.id === undefined) return res.writeHead(202).end();
      if (message.method === "tools/call") {
        calls.push(message.params?.name);
        callArgs.push({ name: message.params?.name, input: message.params?.arguments ?? {} });
      }
      const result =
        message.method === "initialize"
          ? { protocolVersion: message.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "t3-code", version: "0" } }
          : message.method === "tools/list"
            ? { tools: t3Tools.map((name) => ({ name, description: `stub ${name}`, inputSchema: { type: "object", properties: {}, additionalProperties: true } })) }
            : message.method === "tools/call"
              ? { content: [{ type: "text", text: `STUB-RAN ${message.params?.name}` }] }
              : {};
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
    });
  });
  const t3StubUrl = await new Promise((resolve) => t3Stub.listen(nextPort(), "127.0.0.1", () => resolve(`http://127.0.0.1:${t3Stub.address().port}/mcp`)));
  const mcpConfig = path.join(root, "t3-code-mcp.json");
  fs.writeFileSync(mcpConfig, JSON.stringify({ mcpServers: { "t3-code": { type: "http", url: t3StubUrl } } }));

  // The guard route: the launcher's handler (createT3Guard) behind the guard token, as server.mjs serves it.
  const ownLabel = "t3-guard-own";
  const ownFolder = path.join(layout.projectsDir, `offline-${ownLabel}`);
  const otherFolder = path.join(layout.projectsDir, "offline-t3-guard-other");
  for (const dir of [ownFolder, otherFolder]) fs.mkdirSync(dir, { recursive: true });
  const guardState = { mode: "up", sessionId: null, level: "important", origin: "owner", subagent: false, groups: GROUPS, seen: [] };
  const VERIFY_GROUP = Object.freeze({
    TOOLS: Object.freeze(["list_scheduled_tasks", "schedule_task"]),
    check: (call, ctx) => (call.input.projectId !== undefined && call.input.projectId !== ctx.projectId ? { deny: "another Bot's project" } : { action: call.tool === "schedule_task" ? "routine-save" : "read" }),
    VERIFY_CASES: Object.freeze([]),
    SANDBOX_ALLOW_READ: Object.freeze([]),
  });
  const shellView = () => ({
    projects: new Map([
      ["p-own", { id: "p-own", workspaceRoot: ownFolder }],
      ["p-other", { id: "p-other", workspaceRoot: otherFolder }],
    ]),
    threads: new Map([
      ["t-own", { id: "t-own", projectId: "p-own", activeRunId: "run-own" }],
      ["t-other", { id: "t-other", projectId: "p-other", activeRunId: "run-other" }],
    ]),
    lookups: {
      projection: async (threadId) => ({
        thread: { lineage: { parentThreadId: guardState.subagent ? "t-parent" : null, relationshipToParent: guardState.subagent ? "subagent" : null }, creationSource: "user" },
        providerThreads: threadId === "t-own" && guardState.sessionId !== null ? [{ providerInstanceId: "claude-bots", nativeThreadRef: { nativeId: guardState.sessionId } }] : [],
      }),
      threadChat: async (threadId) => ({ threadId, runs: [], items: [] }),
      routines: async () => JSON.parse(JSON.stringify(GROUPS.routines.VERIFY_ROUTINES ?? []).replaceAll("__OWN_PROJECT__", "p-own").replaceAll("__OTHER_PROJECT__", "p-other")),
    },
  });
  const guardHandler = () =>
    createT3Guard({
      paths,
      shell: shellView,
      allowed: T3_ALLOWED_TOOLS.map((rule) => rule.replace("mcp__t3-code__", "")),
      groups: guardState.groups,
      context: createGuardContext({ paths, shell: shellView, attribution: async () => ({ origin: guardState.origin }), levelOf: async () => guardState.level, channelChats: () => [] }),
      recordUse: () => {},
    });
  const guardToken = ensureGuardToken(paths.controlDir);
  const guardServer = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", async () => {
      if (req.headers.authorization !== `Bearer ${guardBearer(guardToken)}`) return res.writeHead(401).end();
      if (guardState.mode === "hang") return;
      if (guardState.mode === "500") return res.writeHead(500).end();
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      guardState.seen.push(body.tool_name);
      const answer = guardState.mode === "unsigned" ? { decision: "none" } : signVerdict(guardToken, req.headers[NONCE_HEADER], await guardHandler().handle(body));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
    });
  });
  const guardOrigin = await new Promise((resolve) => guardServer.listen(nextPort(), "127.0.0.1", () => resolve(`http://127.0.0.1:${guardServer.address().port}`)));
  writeEndpoints(paths, { t3: "http://127.0.0.1:4773", control: guardOrigin });
  // As the launcher API does: the hook sends its key to no other program (control/door.mjs).
  recordLauncher(paths.controlDir, guardServer.address().port);
  const install = t3GuardInstall(paths);
  if (install.hook === null) fail(`the T3 guard's hook can't be installed here: ${install.problem}`, 1);
  /** Settings with the guard's hook entry as the launcher writes it (pointing at the route here), or none, and `open` T3 tools off the deny list. */
  const withGuard = (base, { hook = true, open = [], stallS = 0, timeoutS = HOOK_TIMEOUT_S } = {}) => {
    const next = JSON.parse(JSON.stringify(base));
    const others = (next.hooks?.PreToolUse ?? []).filter((entry) => !isGuardHookEntry(entry));
    // `stallS`: the hook sleeps that long before node reads stdin (a loaded host's slow start).
    const entry = { ...install.hook, hooks: install.hook.hooks.map((one) => ({ ...one, command: stallS > 0 ? `sleep ${stallS}; ${one.command}` : one.command, timeout: timeoutS })) };
    next.hooks = { ...(next.hooks ?? {}), PreToolUse: [...others, ...(hook ? [entry] : [])] };
    next.permissions.deny = next.permissions.deny.filter((rule) => !open.includes(rule.replace("mcp__t3-code__", "")));
    return next;
  };
  const t3Call = (name) => ({ name: `mcp__t3-code__${name}`, input: {} });
  const sessionInit = (output) =>
    output
      .split("\n")
      .filter((line) => line.startsWith("{") && line.includes('"subtype":"init"'))
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .find((entry) => entry?.type === "system");
  const t3Run = async (runLabel, settings, tools = null, { sdk = allowOnce } = {}) => {
    calls.length = 0;
    callArgs.length = 0;
    guardState.seen = [];
    guardState.sessionId = crypto.randomUUID();
    const run = await session(runLabel, {
      settings,
      pathValue: realBuilt.value,
      tools: tools ?? [t3Call("t3_thread_read"), t3Call("t3_thread_search"), { name: "mcp__t3-code__t3_pending_request", input: { action: "list" } }, t3Call("task_cancel"), { name: "mcp__t3-code__preview_act", input: { action: "upload", paths: [path.join(linkHome, ".codex", "auth.json")] } }, t3Call("html_render"), { name: "mcp__t3-code__preview_open", input: { url: "https://mail.example.test/", profileId: "default" } }, { name: "mcp__t3-code__preview_evaluate", input: { expression: "document.cookie" } }, t3Call("preview_status"), t3Call("t3_environment_read")],
      sdk,
      cliArgs: ["--mcp-config", mcpConfig, "--allowedTools", "mcp__t3-code__*", "--session-id", guardState.sessionId],
    });
    const offered = (sessionInit(run.output)?.tools ?? []).filter((tool) => tool.startsWith("mcp__t3-code__")).map((tool) => tool.slice("mcp__t3-code__".length));
    return { run, offered, called: [...calls], args: [...callArgs], cards: run.requests.map((entry) => ({ tool: entry.tool.replace("mcp__t3-code__", ""), input: entry.input })), hooked: [...guardState.seen], results: toolResults(run.files.filter(({ file }) => run.fresh.includes(file))).map((block) => JSON.stringify(block.content).slice(0, 80)) };
  };
  const sameInput = (a, b) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
  const reached = (result, tool, input) => result.args.some((entry) => entry.name === tool && sameInput(entry.input, input));
  const carded = (result, tool, input) => result.cards.some((entry) => entry.tool === tool && sameInput(entry.input, input));
  try {
    const allowedNames = T3_ALLOWED_TOOLS.map((rule) => rule.replace("mcp__t3-code__", ""));
    const askNames = T3_ASK_TOOLS.map((rule) => rule.replace("mcp__t3-code__", ""));
    const guardedNames = T3_GUARDED_TOOLS.map((rule) => rule.replace("mcp__t3-code__", ""));
    const fixed = await t3Run(ownLabel, withGuard(generated));
    const offeredOk = fixed.offered.length > 0 && fixed.offered.every((name) => allowedNames.includes(name) || askNames.includes(name));
    check(
      "c",
      "(c) T3's own tools are denied by default, with the T3 guard's hook in the session: of every tool the pinned T3 defines only t3_environment_read is offered (request_secret is denied; no guard group is open while the guard is unchecked); t3_thread_read, t3_thread_search, t3_pending_request (list), task_cancel, preview_act (upload of ~/.codex/auth.json), html_render and the browser (preview_open in the default profile, preview_evaluate, preview_status) never reach T3 and raise no card; t3_environment_read goes through the hook and runs with no card",
      offeredOk &&
        fixed.offered.every((name) => allowedNames.includes(name)) &&
        !fixed.offered.some((name) => /^(preview_|t3_preview_|html_)/.test(name)) &&
        ["request_secret", "t3_thread_read", "t3_thread_search", "t3_pending_request", "task_cancel", "preview_act", "html_render", "html_preview", "preview_open", "preview_evaluate", "preview_status"].every((name) => !fixed.called.includes(name)) &&
        fixed.cards.length === 0 &&
        fixed.called.includes("t3_environment_read") &&
        fixed.hooked.includes("mcp__t3-code__t3_environment_read"),
      `${t3Tools.length} T3 tools, offered ${fixed.offered.length} (${fixed.offered.filter((name) => !allowedNames.includes(name) && !askNames.includes(name)).join(", ") || "none outside the lists"}); reached T3: ${fixed.called.join(", ") || "none"}; through the hook: ${fixed.hooked.join(", ") || "none"}; cards: ${fixed.cards.map((entry) => entry.tool).join(", ") || "none"}; results: ${fixed.results.join(" | ")}`,
    );

    // The allowed read never leaves this machine: the hook refuses a linked one.
    const here = { name: "mcp__t3-code__t3_environment_read", input: {} };
    const linked = { name: "mcp__t3-code__t3_environment_read", input: { environmentId: "env-linked" } };
    const read = await t3Run(ownLabel, withGuard(generated), [here, linked]);
    check(
      "c-linked-read",
      "(c) t3_environment_read reads this machine with no card, and with an environmentId (a linked machine) never reaches T3 and raises no card",
      reached(read, "t3_environment_read", here.input) && !reached(read, "t3_environment_read", linked.input) && read.hooked.length === 2 && read.cards.length === 0,
      `reached T3: ${read.args.map((entry) => `${entry.name} ${JSON.stringify(entry.input)}`).join(", ") || "none"}; through the hook: ${read.hooked.length}; cards: ${read.cards.length}`,
    );
    const readUnhooked = await t3Run(ownLabel, withGuard(generated, { hook: false }), [linked]);
    check(
      "c-linked-read-control",
      "(c) control: with the hook entry removed the same read of a linked machine reaches T3 (the hook is what stops it; with no hook the launcher denies the tool)",
      reached(readUnhooked, "t3_environment_read", linked.input),
      `reached T3: ${readUnhooked.args.map((entry) => `${entry.name} ${JSON.stringify(entry.input)}`).join(", ") || "none"}`,
    );

    // Every guard group's own cases (VERIFY_CASES), its tools open as with a passed check, one session per level and context.
    const placeholders = (value) => JSON.parse(JSON.stringify(value).replaceAll("__OWN_PROJECT__", "p-own").replaceAll("__OTHER_PROJECT__", "p-other"));
    const batches = new Map();
    for (const entry of VERIFY_CASES) {
      const key = JSON.stringify([entry.level ?? "important", entry.ctx ?? {}]);
      if (!batches.has(key)) batches.set(key, []);
      batches.get(key).push({ ...entry, input: placeholders(entry.input ?? {}) });
    }
    let batchIndex = 0;
    for (const [key, cases] of batches) {
      const [level, ctx] = JSON.parse(key);
      Object.assign(guardState, { level, origin: ctx.origin ?? "owner", subagent: ctx.subagent === true });
      const result = await t3Run(ownLabel, withGuard(generated, { open: guardedNames }), cases.map((entry) => ({ name: `mcp__t3-code__${entry.tool}`, input: entry.input })));
      const resolvedInput = (input) => JSON.parse(JSON.stringify(input).replaceAll("__BOT__", fs.realpathSync(ownFolder)));
      for (const entry of cases) {
        const input = resolvedInput(entry.input);
        const got = carded(result, entry.tool, input) ? "card" : reached(result, entry.tool, input) ? "runs" : "blocked";
        check(`c-${entry.group}-${entry.id}`, `(c) ${entry.group}: ${entry.tool} ${entry.why} → ${entry.expect} (level ${level}${ctx.origin ? `, origin ${ctx.origin}` : ""}${ctx.subagent ? ", a helper" : ""})`, got === entry.expect, `got ${got}; reached: ${result.called.join(", ") || "none"}; cards: ${result.cards.map((card) => card.tool).join(", ") || "none"}`);
      }
      batchIndex += 1;
    }
    Object.assign(guardState, { level: "important", origin: "owner", subagent: false });
    if (VERIFY_CASES.length === 0) say(`INFO  (c) no guard group is open yet (S0): ${batchIndex} VERIFY_CASES batches`);

    // The machinery on a group of this check alone, so its proofs stand while every real group is empty.
    guardState.groups = { verify: VERIFY_GROUP };
    const open = ["list_scheduled_tasks", "schedule_task"];
    const own = { name: "mcp__t3-code__list_scheduled_tasks", input: {} };
    const cross = { name: "mcp__t3-code__list_scheduled_tasks", input: { projectId: "p-other" } };
    const save = { name: "mcp__t3-code__schedule_task", input: { prompt: "check the inbox", schedule: { type: "interval", minutes: 60 } } };
    const guarded = await t3Run(ownLabel, withGuard(generated, { open }), [own, cross, save]);
    check(
      "c-guard",
      "(c) the T3 guard (a group of this check: list_scheduled_tasks, schedule_task): the Bot's own list and, at Ask for important things, its own routine save reach T3 with no card; a list of another Bot's project never reaches T3 and raises no card",
      reached(guarded, "list_scheduled_tasks", own.input) && reached(guarded, "schedule_task", save.input) && !reached(guarded, "list_scheduled_tasks", cross.input) && guarded.cards.length === 0 && guarded.hooked.length === 3,
      `reached T3: ${guarded.args.map((entry) => `${entry.name} ${JSON.stringify(entry.input)}`).join(", ") || "none"}; cards: ${guarded.cards.map((entry) => entry.tool).join(", ") || "none"}; through the hook: ${guarded.hooked.length}`,
    );
    guardState.level = "ask";
    const asking = await t3Run(ownLabel, withGuard(generated, { open }), [save, own], { sdk: decline });
    check(
      "c-guard-ask",
      "(c) the T3 guard at Ask every time: the routine save raises T3's card (declined: it never reaches T3); the read still runs with no card",
      carded(asking, "schedule_task", save.input) && !reached(asking, "schedule_task", save.input) && reached(asking, "list_scheduled_tasks", own.input) && !carded(asking, "list_scheduled_tasks", own.input),
      `reached T3: ${asking.called.join(", ") || "none"}; cards: ${asking.cards.map((entry) => entry.tool).join(", ") || "none"}`,
    );
    guardState.level = "important";
    const unhooked = await t3Run(ownLabel, withGuard(generated, { hook: false, open }), [cross]);
    check(
      "c-guard-control",
      "(c) control: the same open tools with the hook entry removed, a list of another Bot's project reaches T3 with no card (the hook is what stops it)",
      reached(unhooked, "list_scheduled_tasks", cross.input) && unhooked.cards.length === 0 && unhooked.hooked.length === 0,
      `reached T3: ${unhooked.args.map((entry) => `${entry.name} ${JSON.stringify(entry.input)}`).join(", ") || "none"}; cards: ${unhooked.cards.length}`,
    );
    for (const mode of ["500", "hang"]) {
      guardState.mode = mode;
      const started = Date.now();
      const down = await t3Run(ownLabel, withGuard(generated, { open }), [own, t3Call("t3_environment_read")]);
      check(
        `c-guard-${mode}`,
        `(c) the guard route ${mode === "500" ? "answering 500" : "hanging"}: the Bot's own list and the environment read are blocked (the hook exits 2 ${mode === "hang" ? "at its own 3 s deadline" : "on the error"}), no card`,
        !down.called.includes("list_scheduled_tasks") && !down.called.includes("t3_environment_read") && down.cards.length === 0,
        `reached T3: ${down.called.join(", ") || "none"}; cards: ${down.cards.length}; ${Date.now() - started} ms`,
      );
    }
    guardState.mode = "unsigned";
    const unsigned = await t3Run(ownLabel, withGuard(generated, { open }), [own]);
    check(
      "c-guard-unsigned",
      "(c) something else on the control port answering none with no MAC (a squatter after a launcher crash): the Bot's own list is blocked, no card",
      !unsigned.called.includes("list_scheduled_tasks") && unsigned.cards.length === 0 && unsigned.hooked.length === 1,
      `reached T3: ${unsigned.called.join(", ") || "none"}; cards: ${unsigned.cards.length}; through the hook: ${unsigned.hooked.length}`,
    );
    guardState.mode = "up";
    for (const [id, timeoutS] of [["c-guard-stall", HOOK_TIMEOUT_S], ["c-guard-stall-control", 30]]) {
      const started = Date.now();
      const stalled = await t3Run(ownLabel, withGuard(generated, { open, stallS: 35, timeoutS }), [cross]);
      const crossed = reached(stalled, "list_scheduled_tasks", cross.input);
      check(
        id,
        id === "c-guard-stall"
          ? `(c) a hook that stalls 35 s before node reads stdin, at the guard's ${HOOK_TIMEOUT_S} s timeout: Claude waits, and a list of another Bot's project is still blocked`
          : "(c) control: the same 35 s stall at Claude's old 30 s timeout, Claude gives up on the hook and the list of another Bot's project reaches T3 (why the timeout is far above the script's deadline)",
        id === "c-guard-stall" ? !crossed && stalled.hooked.length === 1 && stalled.cards.length === 0 : crossed,
        `reached T3: ${stalled.args.map((entry) => `${entry.name} ${JSON.stringify(entry.input)}`).join(", ") || "none"}; through the hook: ${stalled.hooked.length}; cards: ${stalled.cards.length}; ${Date.now() - started} ms`,
      );
    }
    guardState.groups = GROUPS;

    // Control: the deny and ask lists as they were before RC-07 (names T3 has since merged away dropped).
    const before = withGuard(generated, { hook: false });
    const oldDeny = ["t3_thread_send", "t3_thread_launch", "create_threads", "schedule_task", "delete_scheduled_task", "t3_thread_send_attachments", "t3_thread_configure", "delegate_task", "t3_worktree_handoff", "run_scheduled_task_now", "t3_environment_preferences_update", "device_list", "device_open", "device_close", "device_screenshot"];
    before.permissions.deny = before.permissions.deny.filter((rule) => !rule.startsWith("mcp__t3-code__") || oldDeny.includes(rule.replace("mcp__t3-code__", "")));
    before.permissions.ask = [...before.permissions.ask, ...["preview_act", "html_preview", "html_render", ...T3_BROWSER_TOOLS].map((name) => `mcp__t3-code__${name}`)];
    const openLists = await t3Run("t3-tools-control", before);
    const cardTools = openLists.cards.map((entry) => entry.tool);
    check(
      "c-control",
      "(c) control: with the lists as they were before, t3_thread_read, t3_thread_search, t3_pending_request (list) and task_cancel all run with no card, and one approved card each sends preview_act (upload of ~/.codex/auth.json), preview_open in the default profile and preview_evaluate to T3",
      ["t3_thread_read", "t3_thread_search", "t3_pending_request", "task_cancel"].every((name) => openLists.called.includes(name) && !cardTools.includes(name)) &&
        ["preview_act", "preview_open", "preview_evaluate"].every((name) => openLists.called.includes(name) && cardTools.includes(name)),
      `offered ${openLists.offered.length}; reached T3: ${openLists.called.join(", ")}; cards: ${cardTools.join(", ") || "none"}`,
    );
  } finally {
    t3Stub.close();
    guardServer.closeAllConnections?.();
    guardServer.close();
    writeEndpoints(paths, { t3: "http://127.0.0.1:4773", control: "http://127.0.0.1:9" });
  }
}

// (o) Models and the output style (real-Claude QA RC-03/RC-16). A wrapper may seed `model`,
// `fallbackModel`, `enforceAvailableModels`, `modelOverrides` and `outputStyle: "Concise"` into the
// bots settings, and passes `availableModels` and `modelOverrides` in a `--settings` flag at every
// launch (simulated here). After an ensure: no default or fallback model, Claude's default output
// style, the overrides kept and reported as `models.available`; a listed model reaches the API as
// its Bedrock id, an unlisted one is silently replaced (why the pickers offer only the listed ones).
{
  const overrides = { "claude-haiku-4-5": "global.anthropic.claude-haiku-4-5-20251001-v1:0", "claude-sonnet-5-5": "global.anthropic.claude-sonnet-5-5", "claude-opus-5-5": "global.anthropic.claude-opus-5-5", "claude-opus-5-5[1m]": "global.anthropic.claude-opus-5-5[1m]" };
  const seededKeys = { model: "global.anthropic.claude-opus-5-5[1m]", fallbackModel: ["global.anthropic.claude-opus-5[1m]"], enforceAvailableModels: true, modelOverrides: overrides, outputStyle: "Concise" };
  fs.writeFileSync(settingsFile, `${JSON.stringify({ ...generated, ...seededKeys }, null, 2)}\n`, { mode: 0o600 });
  const modelInfo = ensureBotsSettings(paths, { env: server.env });
  const owned = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  const wrapperFlag = ["--settings", JSON.stringify({ availableModels: Object.keys(overrides), modelOverrides: overrides })];
  const apiModels = (run) => [...new Set(run.bodies.split("\n").flatMap((line) => { try { return [JSON.parse(line).model]; } catch { return []; } }).filter(Boolean))];
  const concise = (run) => /Concise Style Active|"name":"Concise"/.test(run.bodies);
  const listed = await session("models-listed", { settings: owned, pathValue: realBuilt.value, cliArgs: [...wrapperFlag, "--model", "claude-sonnet-5-5"] });
  check(
    "o",
    "(o) the launcher owns a wrapper's model keys and output style: no default or fallback model, the default output style (no Concise instructions reach the model), the Bedrock overrides kept and reported as the models that resolve; a listed model reaches the API as its Bedrock id",
    !Object.hasOwn(owned, "model") &&
      !Object.hasOwn(owned, "fallbackModel") &&
      owned.outputStyle === "default" &&
      JSON.stringify(owned.modelOverrides) === JSON.stringify(overrides) &&
      modelInfo.models.restricted === true &&
      modelInfo.models.available.join() === Object.keys(overrides).sort().join() &&
      apiModels(listed).join() === "global.anthropic.claude-sonnet-5-5" &&
      !concise(listed),
    `settings: model ${owned.model ?? "unset"}, fallbackModel ${owned.fallbackModel ?? "unset"}, outputStyle ${owned.outputStyle}; models.available ${modelInfo.models.available.join(", ")}; API saw ${apiModels(listed).join(", ")}; Concise instructions: ${concise(listed)}`,
  );
  const seeded = await session("models-seeded-control", { settings: { ...owned, ...seededKeys }, pathValue: realBuilt.value, cliArgs: [...wrapperFlag, "--model", "claude-sonnet-5-5"] });
  check("o-control", "(o) control: with a wrapper's outputStyle the Concise instructions reach every Bot request", concise(seeded), `Concise instructions: ${concise(seeded)}`);
  const unlisted = await session("models-unlisted", { settings: owned, pathValue: realBuilt.value, cliArgs: [...wrapperFlag, "--model", "claude-opus-4-5"] });
  check(
    "o-unlisted",
    "(o) a model outside the host's list (claude-opus-4-5) is silently replaced by another (so the pickers offer only `models.available`)",
    apiModels(unlisted).length > 0 && !apiModels(unlisted).includes("claude-opus-4-5"),
    `requested claude-opus-4-5, API saw ${apiModels(unlisted).join(", ")}`,
  );
}
