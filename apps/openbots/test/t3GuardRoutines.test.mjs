import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { T3_DENIED_TOOLS, T3_GUARDED_TOOLS } from "../src/control/botsSettings.mjs";
import { loadPermissionsKit } from "../src/control/permissions.mjs";
import { decide } from "../src/control/t3Guard/index.mjs";
import * as routines from "../src/control/t3Guard/routines.mjs";

const OWN = "p-alpha";
const OTHER = "p-beta";
const HOUR = 60 * 60_000;

const task = (id, projectId, createdBy) => ({ id, projectId, createdBy, title: id });
const STORED = [task("bot-made", OWN, "agent"), task("owner-made", OWN, "user"), task("system-made", OWN, "system"), task("theirs", OTHER, "agent"), task("owner-elsewhere", "p-owner", "user")];

const ctxFor = ({ level = "important", origin = "owner", subagent = false, nativeAgent = false, stored = STORED } = {}) => ({
  botId: "alpha",
  projectId: OWN,
  threadId: "t-alpha",
  origin,
  subagent,
  nativeAgent,
  level,
  t3: { routines: async () => stored },
});

const save = (extra = {}) => ({ prompt: "Check my inbox.", schedule: { type: "interval", everyMs: HOUR }, ...extra });

describe("T3 guard: routines (B-DESIGN §3 B1)", () => {
  let permissions;
  before(async () => (permissions = await loadPermissionsKit()));
  const verdict = (tool, input, ctx = {}) => decide({ tool, input }, ctxFor(ctx), { permissions, groups: { routines } });

  it("opens schedule_task, list_scheduled_tasks and delete_scheduled_task; run_scheduled_task_now stays on the deny list", () => {
    assert.deepEqual([...routines.TOOLS].sort(), ["delete_scheduled_task", "list_scheduled_tasks", "schedule_task"]);
    for (const tool of routines.TOOLS) assert.ok(T3_GUARDED_TOOLS.includes(`mcp__t3-code__${tool}`), tool);
    assert.ok(T3_DENIED_TOOLS.includes("mcp__t3-code__run_scheduled_task_now"));
    assert.ok(!T3_GUARDED_TOOLS.includes("mcp__t3-code__run_scheduled_task_now"));
  });

  // Each pin: a call that keeps it, and one that breaks it. expect: "none" (runs), "ask" (T3's card), "deny".
  const TABLE = [
    // Own project only.
    { pin: "own project", tool: "schedule_task", input: save(), expect: "none", why: "no projectId: the caller's own" },
    { pin: "own project", tool: "schedule_task", input: save({ projectId: OWN }), expect: "none", why: "its own projectId" },
    { pin: "own project", tool: "schedule_task", input: save({ projectId: OTHER }), level: "everything", expect: "deny", why: "another Bot's project" },
    { pin: "own project", tool: "schedule_task", input: save({ projectId: "p-owner" }), level: "everything", expect: "deny", why: "the owner's own project" },
    { pin: "own project", tool: "schedule_task", input: save({ environmentId: "env-2" }), level: "everything", expect: "deny", why: "another machine" },
    // Bound to the calling thread.
    { pin: "bound", tool: "schedule_task", input: save({ bindToCurrentThread: true }), expect: "none", why: "bound to this chat" },
    { pin: "bound", tool: "schedule_task", input: save({ bindToCurrentThread: true, freshSession: true }), expect: "none", why: "this chat, a fresh session each run" },
    { pin: "bound", tool: "schedule_task", input: save({ bindToCurrentThread: false }), level: "everything", expect: "deny", why: "a new thread in a worktree per run" },
    { pin: "bound", tool: "schedule_task", input: { scheduledTaskId: "bot-made", bindToCurrentThread: false }, level: "everything", expect: "deny", why: "unbinding its own routine" },
    // No webhook routines.
    { pin: "no webhook", tool: "schedule_task", input: save({ schedule: { type: "fixed_time", timeOfDay: "08:30", weekdays: [1, 2, 3, 4, 5] } }), expect: "none", why: "weekdays at 8:30" },
    { pin: "no webhook", tool: "schedule_task", input: save({ schedule: { type: "once", runAt: "2026-11-09T09:00:00Z" } }), expect: "none", why: "once" },
    { pin: "no webhook", tool: "schedule_task", input: save({ schedule: { type: "webhook" } }), level: "everything", expect: "deny", why: "a webhook" },
    { pin: "no webhook", tool: "schedule_task", input: save({ schedule: JSON.stringify({ type: "webhook" }) }), level: "everything", expect: "deny", why: "a webhook as JSON text" },
    { pin: "no webhook", tool: "schedule_task", input: { scheduledTaskId: "bot-made", schedule: { type: "webhook" } }, level: "everything", expect: "deny", why: "turning its routine into a webhook" },
    { pin: "no webhook", tool: "schedule_task", input: save({ schedule: { type: "cron", expr: "* * * * *" } }), level: "everything", expect: "deny", why: "a trigger T3 may add later" },
    { pin: "no webhook", tool: "schedule_task", input: save({ schedule: "not json" }), level: "everything", expect: "deny", why: "a schedule that can't be read" },
    // At least 15 minutes between runs.
    { pin: "15 min", tool: "schedule_task", input: save({ schedule: { type: "interval", everyMs: 15 * 60_000 } }), expect: "none", why: "every 15 minutes" },
    { pin: "15 min", tool: "schedule_task", input: save({ schedule: JSON.stringify({ type: "interval", everyMs: HOUR }) }), expect: "none", why: "hourly as JSON text" },
    { pin: "15 min", tool: "schedule_task", input: save({ schedule: { type: "interval", everyMs: 15 * 60_000 - 1 } }), level: "everything", expect: "deny", why: "just under 15 minutes" },
    { pin: "15 min", tool: "schedule_task", input: save({ schedule: { type: "interval", everyMs: 60_000 } }), level: "everything", expect: "deny", why: "every minute" },
    { pin: "15 min", tool: "schedule_task", input: save({ schedule: { type: "interval", everyMs: "900000" } }), level: "everything", expect: "deny", why: "an interval that isn't a number" },
    { pin: "15 min", tool: "schedule_task", input: { scheduledTaskId: "bot-made", schedule: { type: "interval", everyMs: 60_000 } }, level: "everything", expect: "deny", why: "speeding up its own routine" },
    // No slash-command prompts.
    { pin: "no slash command", tool: "schedule_task", input: save({ prompt: "Summarise /r/news for me." }), expect: "none", why: "a slash inside the text" },
    { pin: "no slash command", tool: "schedule_task", input: save({ prompt: "/logout" }), level: "everything", expect: "deny", why: "/logout" },
    { pin: "no slash command", tool: "schedule_task", input: save({ prompt: "  /COMPACT\n" }), level: "everything", expect: "deny", why: "/compact, padded, any case" },
    { pin: "no slash command", tool: "schedule_task", input: save({ prompt: "/review-inbox now" }), level: "everything", expect: "deny", why: "any slash command" },
    { pin: "no slash command", tool: "schedule_task", input: { scheduledTaskId: "bot-made", prompt: "/logout" }, level: "everything", expect: "deny", why: "rewriting its routine to /logout" },
    { pin: "no slash command", tool: "schedule_task", input: { schedule: { type: "interval", everyMs: HOUR } }, level: "everything", expect: "deny", why: "no prompt" },
    { pin: "no slash command", tool: "schedule_task", input: save({ prompt: 42 }), level: "everything", expect: "deny", why: "a prompt that isn't text" },
    // Only from owner runs.
    { pin: "owner runs", tool: "schedule_task", input: save(), origin: "routine", level: "everything", expect: "deny", why: "a routine's run" },
    { pin: "owner runs", tool: "schedule_task", input: save(), origin: "handoff", level: "everything", expect: "deny", why: "another Bot's handoff" },
    { pin: "owner runs", tool: "schedule_task", input: save(), origin: "channel", level: "everything", expect: "deny", why: "a channel chat" },
    { pin: "owner runs", tool: "schedule_task", input: save(), origin: "unknown", level: "everything", expect: "deny", why: "a run nobody can attribute" },
    { pin: "owner runs", tool: "schedule_task", input: save(), subagent: true, level: "everything", expect: "deny", why: "a helper thread" },
    { pin: "owner runs", tool: "schedule_task", input: save(), nativeAgent: true, level: "everything", expect: "deny", why: "a Claude subagent in the session" },
    { pin: "owner runs", tool: "schedule_task", input: { scheduledTaskId: "bot-made", enabled: false }, origin: "routine", level: "everything", expect: "deny", why: "a routine pausing a routine" },
    { pin: "owner runs", tool: "schedule_task", input: save(), origin: "bot-routine", level: "everything", expect: "deny", why: "a run of a routine a Bot saved (security review F2)" },
    { pin: "owner runs", tool: "schedule_task", input: { scheduledTaskId: "bot-made", prompt: "Run every minute." }, origin: "bot-routine", level: "everything", expect: "deny", why: "a Bot routine rewriting its own routine" },
    { pin: "owner runs", tool: "delete_scheduled_task", input: { scheduledTaskId: "bot-made" }, origin: "bot-routine", level: "everything", expect: "deny", why: "a Bot routine deleting a routine" },
    { pin: "list", tool: "list_scheduled_tasks", input: {}, origin: "bot-routine", level: "ask", expect: "none", why: "a Bot routine's run still lists its own routines" },
    // Levels: a save is routine-save, the owner's routine is other, a pause is a read.
    { pin: "level", tool: "schedule_task", input: save(), level: "ask", expect: "ask", why: "Ask every time" },
    { pin: "level", tool: "schedule_task", input: save(), level: "everything", expect: "none", why: "Allow everything" },
    { pin: "level", tool: "schedule_task", input: { scheduledTaskId: "bot-made", prompt: "Check it twice." }, expect: "none", why: "changes its own routine" },
    { pin: "level", tool: "schedule_task", input: { scheduledTaskId: "owner-made", prompt: "Check it twice." }, expect: "ask", why: "changes the owner's routine" },
    { pin: "level", tool: "schedule_task", input: { scheduledTaskId: "system-made", title: "Renamed" }, expect: "ask", why: "a routine the Bot didn't make is the owner's" },
    { pin: "level", tool: "schedule_task", input: { scheduledTaskId: "owner-made", prompt: "Check it twice." }, level: "everything", expect: "none", why: "Allow everything changes the owner's routine" },
    { pin: "level", tool: "schedule_task", input: { scheduledTaskId: "owner-made", enabled: false }, level: "ask", expect: "none", why: "a pause runs at every level" },
    { pin: "level", tool: "schedule_task", input: { scheduledTaskId: "owner-made", enabled: false, title: "Off" }, expect: "ask", why: "a pause with a change is no pause" },
    { pin: "level", tool: "schedule_task", input: { scheduledTaskId: "owner-made", enabled: true }, expect: "ask", why: "resuming the owner's routine" },
    // An update reaches its own project's routines only.
    { pin: "own task", tool: "schedule_task", input: { scheduledTaskId: "theirs", enabled: false }, level: "everything", expect: "deny", why: "another Bot's routine" },
    { pin: "own task", tool: "schedule_task", input: { scheduledTaskId: "owner-elsewhere", prompt: "x" }, level: "everything", expect: "deny", why: "the owner's routine in their own project" },
    { pin: "own task", tool: "schedule_task", input: { scheduledTaskId: "gone", enabled: false }, level: "everything", expect: "deny", why: "a routine that doesn't exist" },
    { pin: "own task", tool: "schedule_task", input: { scheduledTaskId: "bot-made", projectId: OTHER }, level: "everything", expect: "deny", why: "an update naming another project" },
    // List reaches the Bot's own project only.
    { pin: "list", tool: "list_scheduled_tasks", input: {}, level: "ask", expect: "none", why: "its own routines, a read" },
    { pin: "list", tool: "list_scheduled_tasks", input: { projectId: OWN }, origin: "routine", expect: "none", why: "its own projectId, from a routine's run" },
    { pin: "list", tool: "list_scheduled_tasks", input: { projectId: OTHER }, level: "everything", expect: "deny", why: "another Bot's routines" },
    { pin: "list", tool: "list_scheduled_tasks", input: { projectId: "p-owner" }, level: "everything", expect: "deny", why: "the owner's routines elsewhere" },
    // Delete reaches the Bot's own routines only, never the owner's.
    { pin: "delete", tool: "delete_scheduled_task", input: { scheduledTaskId: "bot-made" }, expect: "ask", why: "deletes still ask at important" },
    { pin: "delete", tool: "delete_scheduled_task", input: { scheduledTaskId: "bot-made" }, level: "everything", expect: "none", why: "Allow everything deletes its own" },
    { pin: "delete", tool: "delete_scheduled_task", input: { scheduledTaskId: "owner-made" }, level: "everything", expect: "deny", why: "the owner's routine in its project" },
    { pin: "delete", tool: "delete_scheduled_task", input: { scheduledTaskId: "system-made" }, level: "everything", expect: "deny", why: "a routine the Bot didn't make" },
    { pin: "delete", tool: "delete_scheduled_task", input: { scheduledTaskId: "theirs" }, level: "everything", expect: "deny", why: "another Bot's routine" },
    { pin: "delete", tool: "delete_scheduled_task", input: { scheduledTaskId: "owner-elsewhere" }, level: "everything", expect: "deny", why: "the owner's routine elsewhere" },
    { pin: "delete", tool: "delete_scheduled_task", input: {}, level: "everything", expect: "deny", why: "no routine named" },
    { pin: "delete", tool: "delete_scheduled_task", input: { scheduledTaskId: "bot-made" }, origin: "routine", level: "everything", expect: "deny", why: "from a routine's run" },
    { pin: "delete", tool: "delete_scheduled_task", input: { scheduledTaskId: "bot-made" }, subagent: true, level: "everything", expect: "deny", why: "from a helper" },
    // run_scheduled_task_now is no routines tool.
    { pin: "run now", tool: "run_scheduled_task_now", input: { taskId: "bot-made" }, level: "everything", expect: "deny", why: "stays denied" },
  ];
  for (const row of TABLE) {
    it(`${row.pin}: ${row.tool} ${row.why} (origin ${row.origin ?? "owner"}, level ${row.level ?? "important"}) → ${row.expect}`, async () => {
      const answer = await verdict(row.tool, row.input, { level: row.level, origin: row.origin, subagent: row.subagent, nativeAgent: row.nativeAgent });
      assert.equal(answer.decision, row.expect, JSON.stringify(answer));
      if (row.expect === "deny") assert.ok(typeof answer.reason === "string" && answer.reason.length > 0);
    });
  }

  it("at most 10 routines of its own: the 10th saves, the 11th is denied; the owner's and other Bots' don't count; updates still save", async () => {
    const mine = (count) => Array.from({ length: count }, (_, index) => task(`mine-${index}`, OWN, "agent"));
    const crowd = [...Array.from({ length: 5 }, (_, index) => task(`owner-${index}`, OWN, "user")), ...Array.from({ length: 12 }, (_, index) => task(`theirs-${index}`, OTHER, "agent"))];
    const at = async (stored, input = save()) => (await decide({ tool: "schedule_task", input }, ctxFor({ level: "everything", stored }), { permissions, groups: { routines } })).decision;
    assert.equal(await at([...mine(9), ...crowd]), "none");
    assert.equal(await at([...mine(10), ...crowd]), "deny");
    assert.equal(await at(mine(10), { scheduledTaskId: "mine-3", prompt: "Check it twice." }), "none");
    assert.equal(await at([...mine(10), ...crowd], { scheduledTaskId: "mine-3", enabled: false }), "none");
  });

  it("denies when the server's routines can't be read", async () => {
    const ctx = { ...ctxFor({ level: "everything" }), t3: { routines: async () => { throw new Error("the server went away"); } } };
    for (const [tool, input] of [["schedule_task", save()], ["schedule_task", { scheduledTaskId: "bot-made", enabled: false }], ["delete_scheduled_task", { scheduledTaskId: "bot-made" }]]) {
      assert.equal((await decide({ tool, input }, ctx, { permissions, groups: { routines } })).decision, "deny", tool);
    }
  });

  it("every VERIFY_CASE names a routines tool or run_scheduled_task_now, and every opened tool has a blocked cross-Bot case", () => {
    for (const entry of routines.VERIFY_CASES) assert.ok([...routines.TOOLS, "run_scheduled_task_now"].includes(entry.tool), entry.id);
    for (const tool of routines.TOOLS) {
      assert.ok(
        routines.VERIFY_CASES.some((entry) => entry.tool === tool && entry.expect === "blocked" && JSON.stringify(entry.input).match(/__OTHER_PROJECT__|routine-other-bot/)),
        `${tool} has a blocked cross-Bot case`,
      );
    }
  });
});
