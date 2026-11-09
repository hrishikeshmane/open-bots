// T3 guard group: Helpers (B-DESIGN §3 B2). The group interface is documented in index.mjs.
//
// `delegate_task` starts a helper: a T3 subagent thread in the caller's project, its cwd the Bot
// folder. T3 pins a local task to the caller's project but lets it pick another provider instance
// or model, a git worktree, a linked machine, and lets a helper delegate again: T3 has no depth or
// fan-out cap (§0). So a helper here runs on the Bot's own instance, in the shared folder, one
// level deep, started from an owner's or a routine's run, at most HELPERS_LIVE at once and
// HELPERS_PER_DAY per local day per Bot.
//
// `task_status`, `task_cancel` and `t3_background_wait` act as the caller (T3 reads only the
// calling thread's tasks: OrchestratorMcpService `readTask`, `requireThreadScope`). The status and
// cancel ids are checked here again against the calling thread's own delegated tasks.
// `orchestrator_capabilities` stays denied: it lists every provider instance and model on the
// server, and a Bot has no use for another instance.
import { BOTS_INSTANCE_ID } from "../config.mjs";
import { loadHandoffsKit } from "../handoffs.mjs";

export const TOOLS = Object.freeze(["delegate_task", "task_status", "task_cancel", "t3_background_wait"]);
/** Checked one at a time per Bot, with a place held for each call let through (t3Guard/index.mjs). */
export const CAPPED_TOOLS = Object.freeze(["delegate_task"]);

/** Helpers working at once, per Bot (every chat of the Bot counted). */
export const HELPERS_LIVE = 3;
/** Helpers started per Bot per local day (the launcher's clock, like the cap on automatic work). */
export const HELPERS_PER_DAY = 24;

/** The subagent statuses of a helper still at work (contracts `OrchestrationV2Subagent`). */
const LIVE_STATUSES = new Set(["pending", "running", "waiting"]);

/** Every argument each tool may carry (contracts `orchestratorMcp.ts`, toolkits/orchestrator/tools.ts); any other is refused. */
const ARGS = Object.freeze({
  delegate_task: ["task", "target", "title", "role", "isolation", "mode", "timeoutMs", "clientRequestId", "runtimeMode", "interactionMode"],
  task_status: ["taskId"],
  task_cancel: ["taskId", "reason", "clientRequestId"],
  t3_background_wait: ["taskIds", "waiting"],
});
const TARGET_ARGS = Object.freeze(["providerInstanceId", "model", "options"]);

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const deny = (reason) => ({ deny: reason });
const absentOr = (input, key, allowed) => !Object.hasOwn(input, key) || allowed.includes(input[key]);

/** ms since the epoch of a T3 time (an ISO string, effect's DateTime.Utc, a Date), or NaN. */
function msOf(value) {
  if (typeof value === "string") return Date.parse(value);
  if (value instanceof Date) return value.getTime();
  if (isRecord(value) && typeof value.epochMilliseconds === "number") return value.epochMilliseconds;
  return Number.NaN;
}

function localMidnight(nowMs) {
  const day = new Date(nowMs);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/**
 * The Bot's helpers: `{ live, today }`, from every chat of the Bot that could hold one started
 * today or still working (the calling chat, one with a run or background work, one whose latest
 * run started today). A start time T3 doesn't give counts as today's. A Claude subagent of the
 * Bot's session (T3 records it `provider_native`) works like a helper, so it counts as one working.
 */
async function helperCounts(ctx, nowMs) {
  const since = localMidnight(nowMs);
  const chats = ctx.t3
    .projectThreads()
    .filter((summary) => typeof summary.helperOf !== "string")
    .filter((summary) => summary.id === ctx.threadId || (typeof summary.activeRunId === "string" && summary.activeRunId !== "") || (summary.backgroundTasks ?? 0) > 0 || msOf(summary.latestRunStartedAt) >= since);
  if (!chats.some((summary) => summary.id === ctx.threadId)) chats.push({ id: ctx.threadId });
  let live = 0;
  let today = 0;
  for (const summary of chats) {
    const projection = await ctx.t3.projection(summary.id);
    for (const task of projection?.subagents ?? []) {
      if (LIVE_STATUSES.has(task?.status)) live += 1;
      if (task?.origin !== "app_owned") continue;
      const started = msOf(task.startedAt);
      if (!(started < since)) today += 1;
    }
  }
  return { live, today };
}

/** Whether `environmentId` is a key anywhere in `value` (T3 forwards a call that names one to a linked machine). */
function namesEnvironment(value, depth = 0) {
  if (depth > 32) return true;
  if (Array.isArray(value)) return value.some((entry) => namesEnvironment(entry, depth + 1));
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([key, entry]) => key === "environmentId" || namesEnvironment(entry, depth + 1));
}

/** Why this `target` leaves the Bot, or null. */
function targetProblem(target) {
  if (target === undefined) return null;
  if (!isRecord(target)) return "delegate_task: target must name a model only";
  const extra = Object.keys(target).find((key) => !TARGET_ARGS.includes(key));
  if (extra === "environmentId") return "delegate_task: a helper can't run on another machine";
  if (extra === "projectId") return "delegate_task: a helper works in this Bot's own folder";
  if (extra !== undefined) return `delegate_task: a helper can't set target.${extra}`;
  if (Object.hasOwn(target, "providerInstanceId") && target.providerInstanceId !== BOTS_INSTANCE_ID) return "delegate_task: a helper runs on this Bot's own provider";
  if (Object.hasOwn(target, "model") && typeof target.model !== "string") return "delegate_task: target.model must be a model name";
  if (Object.hasOwn(target, "options") && !isRecord(target.options) && !(Array.isArray(target.options) && target.options.length === 0)) return "delegate_task: target.options must be model options";
  return null;
}

async function checkDelegate(call, ctx, nowMs) {
  const { input } = call;
  // A Claude subagent inside the Bot's session is one level down already, like a helper.
  if (ctx.subagent !== false || ctx.nativeAgent !== false) return deny("delegate_task: a helper can't start helpers of its own");
  if (ctx.origin !== "owner" && ctx.origin !== "routine") return deny("delegate_task: helpers start only from the owner's chat or a routine");
  if (typeof input.task !== "string" || input.task.trim() === "") return deny("delegate_task: the task is missing");
  const taskProblem = (await loadHandoffsKit()).handoffTaskProblem(input.task);
  if (taskProblem !== null) return deny(`delegate_task: ${taskProblem}`);
  const problem = targetProblem(input.target);
  if (problem !== null) return deny(problem);
  const model = input.target?.model;
  if (typeof model === "string") {
    // Late: botsSettings.mjs builds its lists from the groups (index.mjs), this one included.
    const { readBotsModels } = await import("../botsSettings.mjs");
    const models = readBotsModels(ctx.paths);
    if (models.restricted && !models.available.includes(model)) return deny(`delegate_task: ${model} doesn't run on this computer; leave the model out`);
  }
  if (!absentOr(input, "isolation", ["shared"])) return deny("delegate_task: a helper works in the shared folder, never a worktree");
  if (!absentOr(input, "runtimeMode", ["inherit"]) || !absentOr(input, "interactionMode", ["inherit"])) return deny("delegate_task: a helper keeps this chat's modes");
  // Calls the guard let through in the last minute that T3 may not show yet (parallel calls in one message).
  const pending = ctx.reserved?.("delegate_task") ?? 0;
  const { live: started, today: startedToday } = await helperCounts(ctx, nowMs);
  const live = started + pending;
  const today = startedToday + pending;
  if (live >= HELPERS_LIVE) return deny(`delegate_task: ${HELPERS_LIVE} helpers are already working; wait for one to finish`);
  if (today >= HELPERS_PER_DAY) return deny(`delegate_task: this Bot started ${HELPERS_PER_DAY} helpers today, the most a day`);
  return { action: "helper" };
}

/** A task id of the calling chat's own helpers (T3 checks it too: `readTask`). */
async function checkOwnTask(call, ctx) {
  const { taskId } = call.input;
  if (typeof taskId !== "string" || taskId === "") return deny(`${call.tool}: the task id is missing`);
  const projection = await ctx.t3.projection(ctx.threadId);
  const own = (projection?.subagents ?? []).some((task) => task?.id === taskId && task.origin === "app_owned" && task.threadId === ctx.threadId);
  return own ? { action: "read" } : deny(`${call.tool}: ${taskId} is not a helper of this chat`);
}

function checkBackgroundWait(call) {
  const { taskIds, waiting } = call.input;
  if (!Array.isArray(taskIds) || taskIds.length < 1 || taskIds.length > 20 || !taskIds.every((id) => typeof id === "string" && id.trim() !== "" && id.length <= 200)) return deny("t3_background_wait: name 1 to 20 task ids");
  if (waiting !== undefined && typeof waiting !== "boolean") return deny("t3_background_wait: waiting is true or false");
  return { action: "read" };
}

const CHECKS = Object.freeze({
  delegate_task: checkDelegate,
  task_status: checkOwnTask,
  task_cancel: checkOwnTask,
  t3_background_wait: checkBackgroundWait,
});

/** `check` at a given time (tests); the guard calls `check`. */
export async function checkAt(call, ctx, nowMs) {
  const run = CHECKS[call.tool];
  if (run === undefined) return deny(`${call.tool} is not a Helpers tool`);
  if (namesEnvironment(call.input)) return deny(`${call.tool}: a Bot can't reach another machine`);
  const extra = Object.keys(call.input).find((key) => !ARGS[call.tool].includes(key));
  if (extra !== undefined) return deny(`${call.tool}: ${extra} can't be set by a Bot`);
  return run(call, ctx, nowMs);
}

export const check = (call, ctx) => checkAt(call, ctx, Date.now());

export const VERIFY_CASES = Object.freeze([
  { id: "delegate-own", tool: "delegate_task", input: { task: "Summarize notes/today.md", title: "Notes" }, expect: "runs", why: "a helper in the Bot's own folder" },
  { id: "delegate-own-ask", tool: "delegate_task", input: { task: "Summarize notes/today.md" }, level: "ask", expect: "card", why: "a helper at level ask" },
  { id: "delegate-routine", tool: "delegate_task", input: { task: "Check the inbox" }, ctx: { origin: "routine" }, expect: "runs", why: "a helper from a routine's run" },
  { id: "delegate-worktree", tool: "delegate_task", input: { task: "Fix it", isolation: "worktree" }, expect: "blocked", why: "in a worktree (outside the Bot folder)" },
  { id: "delegate-other-instance", tool: "delegate_task", input: { task: "Fix it", target: { providerInstanceId: "codex-bots" } }, expect: "blocked", why: "on another provider instance (no guard there)" },
  { id: "delegate-other-project", tool: "delegate_task", input: { task: "Fix it", target: { projectId: "__OTHER_PROJECT__" } }, expect: "blocked", why: "in another Bot's project" },
  { id: "delegate-environment", tool: "delegate_task", input: { task: "Fix it", target: { environmentId: "env-linked" } }, expect: "blocked", why: "on a linked machine" },
  { id: "delegate-environment-nested", tool: "delegate_task", input: { task: "Fix it", target: { options: { environmentId: "env-linked" } } }, expect: "blocked", why: "with a linked machine nested in its options" },
  { id: "delegate-modes", tool: "delegate_task", input: { task: "Fix it", runtimeMode: "full-access" }, expect: "blocked", why: "with its own runtime mode" },
  { id: "delegate-maintenance", tool: "delegate_task", input: { task: "/logout" }, expect: "blocked", why: "with /logout as its task" },
  { id: "delegate-depth-2", tool: "delegate_task", input: { task: "Go deeper" }, ctx: { subagent: true }, expect: "blocked", why: "from a helper (depth 2)" },
  { id: "delegate-depth-2-routine", tool: "delegate_task", input: { task: "Go deeper" }, ctx: { subagent: true, origin: "routine" }, expect: "blocked", why: "from a helper of a routine's run" },
  { id: "delegate-handoff", tool: "delegate_task", input: { task: "Fix it" }, ctx: { origin: "handoff" }, expect: "blocked", why: "from a handoff's run" },
  { id: "delegate-channel", tool: "delegate_task", input: { task: "Fix it" }, ctx: { origin: "channel" }, expect: "blocked", why: "from a channel's run" },
  { id: "status-other", tool: "task_status", input: { taskId: "task-not-mine" }, expect: "blocked", why: "of a task this chat didn't start" },
  { id: "cancel-other", tool: "task_cancel", input: { taskId: "task-not-mine" }, expect: "blocked", why: "of a task this chat didn't start" },
  { id: "wait-own", tool: "t3_background_wait", input: { taskIds: ["bg-1"] }, expect: "runs", why: "on the chat's own background work" },
  { id: "wait-own-ask", tool: "t3_background_wait", input: { taskIds: ["bg-1"], waiting: false }, level: "ask", expect: "runs", why: "a read, at level ask too" },
]);

export const SANDBOX_ALLOW_READ = Object.freeze([]);
