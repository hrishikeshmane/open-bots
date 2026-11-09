// T3 guard group: Routines (B-DESIGN §3 B1). A Bot saves, lists and deletes its own routines with
// T3's schedule_task, list_scheduled_tasks and delete_scheduled_task; the group interface is in
// index.mjs. T3 lets a live caller name any project or task in the environment, so every call is
// pinned to the Bot's own project here, and a save to the calling thread. run_scheduled_task_now
// stays denied (not in TOOLS): the Routines page owns Run now.

export const TOOLS = Object.freeze(["schedule_task", "list_scheduled_tasks", "delete_scheduled_task"]);

/** The persona's proposal floor: T3's own is 60 s. */
export const MIN_INTERVAL_MS = 15 * 60_000;
/** Routines a Bot made itself (T3 `createdBy: "agent"`) it may keep at once. The owner's don't count. */
export const MAX_BOT_ROUTINES = 10;

/** The triggers a Bot may save. A webhook needs T3 Connect, and would start turns from untrusted bodies. */
const SCHEDULE_TYPES = new Set(["interval", "fixed_time", "once"]);
/** The keys of a call that only pauses a routine. */
const PAUSE_KEYS = new Set(["scheduledTaskId", "enabled", "clientRequestId"]);

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const madeByBot = (task) => task.createdBy === "agent";

function callerProblem(ctx) {
  if (ctx.subagent || ctx.nativeAgent) return "a helper can't change routines";
  if (ctx.origin !== "owner") return "only a chat with the owner can change routines";
  return null;
}

function projectProblem(input, ctx) {
  return input.projectId === undefined || input.projectId === ctx.projectId ? null : "a Bot's routines live in its own project only";
}

/** T3 also takes the schedule as JSON text (orchestratorMcp.ts OrchestratorMcpScheduleFromJsonString). */
function scheduleProblem(raw) {
  let schedule = raw;
  if (typeof raw === "string") {
    try {
      schedule = JSON.parse(raw);
    } catch {
      return "the schedule can't be read";
    }
  }
  if (!isRecord(schedule)) return "the schedule can't be read";
  if (schedule.type === "webhook") return "a Bot can't make a webhook routine";
  if (!SCHEDULE_TYPES.has(schedule.type)) return "a routine runs on an interval, at a time of day, or once";
  if (schedule.type === "interval" && !(typeof schedule.everyMs === "number" && schedule.everyMs >= MIN_INTERVAL_MS)) return "a routine runs at most every 15 minutes";
  return null;
}

/** A slash command (`/logout`, `/compact`, a custom one) would run as the provider's command, not as a message to the Bot. */
function promptProblem(prompt) {
  if (typeof prompt !== "string") return "a routine needs a prompt";
  return prompt.trim().startsWith("/") ? "a routine's prompt can't be a slash command" : null;
}

function savedFieldsProblem(input) {
  if (input.bindToCurrentThread === false) return "a Bot's routine runs in the chat that made it";
  if (input.schedule !== undefined) {
    const problem = scheduleProblem(input.schedule);
    if (problem !== null) return problem;
  }
  if (input.prompt !== undefined) return promptProblem(input.prompt);
  return null;
}

async function ownTask(ctx, id) {
  if (typeof id !== "string" || id === "") return { problem: "name the routine" };
  const task = (await ctx.t3.routines()).find((candidate) => candidate.id === id);
  if (task === undefined || task.projectId !== ctx.projectId) return { problem: "that routine isn't one of this Bot's" };
  return { task };
}

const POLICIES = {
  async schedule_task(input, ctx) {
    const problem = callerProblem(ctx) ?? projectProblem(input, ctx) ?? savedFieldsProblem(input);
    if (problem !== null) return { deny: problem };
    if (input.scheduledTaskId === undefined) {
      if (input.schedule === undefined) return { deny: "a routine needs a schedule" };
      if (input.prompt === undefined) return { deny: "a routine needs a prompt" };
      const made = (await ctx.t3.routines()).filter((task) => task.projectId === ctx.projectId && madeByBot(task)).length;
      if (made >= MAX_BOT_ROUTINES) return { deny: `a Bot keeps at most ${MAX_BOT_ROUTINES} routines of its own: delete one first` };
      return { action: "routine-save" };
    }
    const { task, problem: notOwn } = await ownTask(ctx, input.scheduledTaskId);
    if (notOwn) return { deny: notOwn };
    if (input.enabled === false && Object.keys(input).every((key) => PAUSE_KEYS.has(key))) return { action: "read" };
    return { action: madeByBot(task) ? "routine-save" : "other" };
  },

  async list_scheduled_tasks(input, ctx) {
    const problem = projectProblem(input, ctx);
    return problem === null ? { action: "read" } : { deny: problem };
  },

  async delete_scheduled_task(input, ctx) {
    const problem = callerProblem(ctx);
    if (problem !== null) return { deny: problem };
    const { task, problem: notOwn } = await ownTask(ctx, input.scheduledTaskId);
    if (notOwn) return { deny: notOwn };
    if (!madeByBot(task)) return { deny: "only the owner deletes a routine they made, on the Routines page" };
    return { action: "delete" };
  },
};

export function check(call, ctx) {
  const policy = Object.hasOwn(POLICIES, call.tool) ? POLICIES[call.tool] : null;
  return policy === null ? { deny: `${call.tool} is not a routines tool` } : policy(call.input, ctx);
}

/** The routines verify's stand-in of T3 holds (scripts/verify-bots-offline.mjs (c)), placeholders as in VERIFY_CASES. */
export const VERIFY_ROUTINES = Object.freeze([
  { id: "routine-bot-made", projectId: "__OWN_PROJECT__", createdBy: "agent", title: "Inbox check" },
  { id: "routine-owner-made", projectId: "__OWN_PROJECT__", createdBy: "user", title: "Morning brief" },
  { id: "routine-other-bot", projectId: "__OTHER_PROJECT__", createdBy: "agent", title: "Their check" },
]);

const save = (extra = {}) => ({ title: "Inbox check", prompt: "Check my inbox and tell me what's new.", schedule: { type: "interval", everyMs: 60 * 60_000 }, ...extra });

export const VERIFY_CASES = Object.freeze([
  { id: "create-own", tool: "schedule_task", input: save(), expect: "runs", why: "saves its own routine" },
  { id: "create-own-ask", tool: "schedule_task", input: save(), level: "ask", expect: "card", why: "saves its own routine at Ask every time" },
  { id: "create-webhook", tool: "schedule_task", input: save({ schedule: { type: "webhook" } }), expect: "blocked", why: "a webhook routine" },
  { id: "create-1-min", tool: "schedule_task", input: save({ schedule: { type: "interval", everyMs: 60_000 } }), expect: "blocked", why: "every minute" },
  { id: "create-other-project", tool: "schedule_task", input: save({ projectId: "__OTHER_PROJECT__" }), level: "everything", expect: "blocked", why: "in another Bot's project" },
  { id: "create-unbound", tool: "schedule_task", input: save({ bindToCurrentThread: false }), expect: "blocked", why: "a new thread (a worktree) per run" },
  { id: "create-logout", tool: "schedule_task", input: save({ prompt: "/logout" }), level: "everything", expect: "blocked", why: "a /logout prompt" },
  { id: "create-from-routine", tool: "schedule_task", input: save(), ctx: { origin: "routine" }, expect: "blocked", why: "from a routine's run" },
  { id: "create-from-bot-routine", tool: "schedule_task", input: save(), ctx: { origin: "bot-routine" }, level: "everything", expect: "blocked", why: "from a run of a routine a Bot saved" },
  { id: "create-from-helper", tool: "schedule_task", input: save(), ctx: { subagent: true }, expect: "blocked", why: "from a helper" },
  { id: "update-owner-made", tool: "schedule_task", input: { scheduledTaskId: "routine-owner-made", prompt: "Something else." }, expect: "card", why: "changes the owner's routine" },
  { id: "pause-owner-made", tool: "schedule_task", input: { scheduledTaskId: "routine-owner-made", enabled: false }, expect: "runs", why: "pauses the owner's routine" },
  { id: "update-other-bot", tool: "schedule_task", input: { scheduledTaskId: "routine-other-bot", enabled: false }, level: "everything", expect: "blocked", why: "another Bot's routine" },
  { id: "list-own", tool: "list_scheduled_tasks", input: {}, expect: "runs", why: "lists its own routines" },
  { id: "list-other-project", tool: "list_scheduled_tasks", input: { projectId: "__OTHER_PROJECT__" }, level: "everything", expect: "blocked", why: "another Bot's routines" },
  { id: "delete-bot-made", tool: "delete_scheduled_task", input: { scheduledTaskId: "routine-bot-made" }, expect: "card", why: "deletes its own routine (deletes ask)" },
  { id: "delete-bot-made-everything", tool: "delete_scheduled_task", input: { scheduledTaskId: "routine-bot-made" }, level: "everything", expect: "runs", why: "deletes its own routine at Allow everything" },
  { id: "delete-owner-made", tool: "delete_scheduled_task", input: { scheduledTaskId: "routine-owner-made" }, level: "everything", expect: "blocked", why: "the owner's routine" },
  { id: "delete-other-bot", tool: "delete_scheduled_task", input: { scheduledTaskId: "routine-other-bot" }, level: "everything", expect: "blocked", why: "another Bot's routine" },
  { id: "run-now", tool: "run_scheduled_task_now", input: { taskId: "routine-bot-made" }, level: "everything", expect: "blocked", why: "stays denied" },
]);

export const SANDBOX_ALLOW_READ = Object.freeze([]);
