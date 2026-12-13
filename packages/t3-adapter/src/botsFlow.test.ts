import { describe, expect, it } from "vite-plus/test";

import { BOT_FOLDER_FILES, createBotFlow, removeBotFlow, updateBotFlow, type BotFlowSteps } from "./botsFlow.ts";
import { toUpsertInput, withModel, withPrompt } from "./routineMapping.ts";
import type { CommandResult, CreateBotWorkspaceInput, EnvironmentId, ProjectId, RoutineInput, ThreadId } from "./types.ts";

const ok = <A>(value: A): CommandResult<A> => ({ ok: true, value });
const no = (error: string): CommandResult<never> => ({ ok: false, error, cause: error });

/** Fake steps that log what ran; `failOn` makes one call fail. */
function fakeSteps(options: { readonly failOn?: string; readonly tasks?: Record<string, string> } = {}) {
  const log: Array<string> = [];
  const upserts: Array<RoutineInput> = [];
  let next = 0;
  const steps: BotFlowSteps = {
    createWorkspace: async (input) => {
      log.push(`workspace ${input.workspaceRoot}`);
      return options.failOn === "workspace" ? no("folder exists") : ok({ projectId: "p1" as ProjectId, homeThreadId: "t1" as ThreadId });
    },
    upsertRoutine: async (input) => {
      log.push(`routine ${input.title}`);
      upserts.push(input);
      if (options.failOn === input.title) return no("bad schedule");
      next += 1;
      return ok({ id: `task-${next}` });
    },
    deleteRoutine: async (id) => {
      log.push(`delete-routine ${id}`);
      return options.failOn === `delete ${id}` ? no("busy") : ok(undefined);
    },
    deleteProject: async (projectId) => {
      log.push(`delete-project ${projectId}`);
      return ok(undefined);
    },
    listRoutineIds: async (projectId) => {
      log.push(`list ${projectId}`);
      return ok(Object.entries(options.tasks ?? {}).filter(([, project]) => project === projectId).map(([id]) => id));
    },
    updateWorkspace: async (input) => {
      log.push(`update ${input.projectId}${input.title ? ` title=${input.title}` : ""}${input.model ? ` model=${input.model.model}` : ""}`);
      return options.failOn === "update" ? no("rename failed") : ok(undefined);
    },
    setRoutineModel: async (id, model) => {
      log.push(`routine-model ${id} ${model.model}`);
      return options.failOn === `model ${id}` ? no("routine gone") : ok(undefined);
    },
    setRoutinePrompt: async (id, prompt) => {
      log.push(`routine-prompt ${id} ${prompt}`);
      return options.failOn === `prompt ${id}` ? no("routine gone") : ok(undefined);
    },
  };
  return { steps, log, upserts };
}

const input: CreateBotWorkspaceInput = {
  environmentId: "env" as EnvironmentId,
  workspaceRoot: "/state/projects/chief",
  title: "Chief of Staff",
  files: { "bot.json": "{}" },
  model: { instanceId: "fake", model: "default" },
  routines: [
    { key: "morning-brief", title: "Morning brief", prompt: "Brief me.", schedule: { type: "daily", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] } },
    { key: "weekly-review", title: "Weekly review", prompt: "Review.", schedule: { type: "daily", timeOfDay: "16:00", weekdays: [5] } },
  ],
};

describe("createBotFlow", () => {
  it("makes the workspace, then each starter routine PAUSED in the home thread on the Bot's model", async () => {
    const { steps, log, upserts } = fakeSteps();
    const result = await createBotFlow(steps, input);
    expect(result).toEqual({ ok: true, value: { projectId: "p1", homeThreadId: "t1", routines: { "morning-brief": "task-1", "weekly-review": "task-2" } } });
    expect(log).toEqual(["workspace /state/projects/chief", "routine Morning brief", "routine Weekly review"]);
    expect(upserts.every((routine) => routine.enabled === false && routine.threadId === "t1" && routine.projectId === "p1")).toBe(true);
    expect(upserts.map((routine) => routine.model)).toEqual([input.model, input.model]);
    // What T3 receives: paused, Supervised, bound to the home thread's root workspace.
    expect(toUpsertInput(upserts[0]!)).toMatchObject({
      enabled: false,
      threadId: "t1",
      runtimeMode: "approval-required",
      workspaceStrategy: { type: "root" },
      schedule: { type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
    });
  });

  it("removes the routines made so far and the project when a routine fails", async () => {
    const { steps, log } = fakeSteps({ failOn: "Weekly review" });
    const result = await createBotFlow(steps, input);
    expect(result).toMatchObject({ ok: false, error: "bad schedule" });
    expect(log).toEqual(["workspace /state/projects/chief", "routine Morning brief", "routine Weekly review", "delete-routine task-1", "delete-project p1"]);
  });

  it("stops before routines when the workspace fails", async () => {
    const { steps, log } = fakeSteps({ failOn: "workspace" });
    expect(await createBotFlow(steps, input)).toMatchObject({ ok: false, error: "folder exists" });
    expect(log).toEqual(["workspace /state/projects/chief"]);
  });
});

describe("removeBotFlow", () => {
  it("deletes only this Bot's routines, then the project with its threads", async () => {
    const { steps, log } = fakeSteps({ tasks: { "task-a": "p1", "task-b": "other", "task-c": "p1" } });
    expect(await removeBotFlow(steps, "p1")).toEqual({ ok: true, value: { routinesDeleted: 2 } });
    expect(log).toEqual(["list p1", "delete-routine task-a", "delete-routine task-c", "delete-project p1"]);
  });

  it("keeps the project when a routine can't be deleted (running it again finishes)", async () => {
    const { steps, log } = fakeSteps({ tasks: { "task-a": "p1" }, failOn: "delete task-a" });
    expect(await removeBotFlow(steps, "p1")).toMatchObject({ ok: false, error: "busy" });
    expect(log).toEqual(["list p1", "delete-routine task-a"]);
  });
});

describe("files a Bot write may touch", () => {
  it("are the spec, the generated persona and the memory seeds only", async () => {
    expect([...BOT_FOLDER_FILES]).toEqual(["bot.json", "CLAUDE.md", "AGENTS.md", "SOUL.md", "IDENTITY.md", "BOOTSTRAP.md", "USER.md", "MEMORY.md"]);
    for (const path of [".claude/settings.json", ".mcp.json", "../x", "memory/notes.md", "skills/x/SKILL.md"]) {
      const { steps, log } = fakeSteps();
      const created = await createBotFlow(steps, { ...input, files: { "bot.json": "{}", [path]: "x" } });
      expect(created, path).toMatchObject({ ok: false });
      const updated = await updateBotFlow(steps, { projectId: "p1", homeThreadId: "t1", workspaceRoot: "/r/chief", files: { [path]: "x" } });
      expect(updated, path).toMatchObject({ ok: false });
      // Refused before anything reached T3.
      expect(log, path).toEqual([]);
    }
  });

  it("take an import's knowledge files on create, never on an edit, and never one a CLI would load", async () => {
    const { steps } = fakeSteps();
    expect(await createBotFlow(steps, { ...input, files: { "bot.json": "{}", "knowledge/playbooks/triage.md": "x" } })).toMatchObject({ ok: true });
    expect(await updateBotFlow(fakeSteps().steps, { projectId: "p1", homeThreadId: "t1", workspaceRoot: "/r/chief", files: { "knowledge/notes.md": "x" } })).toMatchObject({ ok: false });
    for (const path of ["knowledge/CLAUDE.md", "knowledge/x/agents.md", "knowledge/.claude/settings.json", "knowledge/../AGENTS.md", "knowledge/a.", "knowledge", "knowledge/", "knowledge//x.md", "Knowledge/x.md", "knowledge/a b.md"]) {
      const { steps: fresh, log } = fakeSteps();
      expect(await createBotFlow(fresh, { ...input, files: { "bot.json": "{}", [path]: "x" } }), path).toMatchObject({ ok: false });
      expect(log, path).toEqual([]);
    }
  });
});

describe("updateBotFlow", () => {
  const edit = { projectId: "p1", homeThreadId: "t1", workspaceRoot: "/r/chief", files: { "AGENTS.md": "rules" } };

  it("re-saves every routine of the Bot when its model changes (T3 runs each with its own)", async () => {
    const { steps, log } = fakeSteps({ tasks: { "task-a": "p1", "task-b": "other", "task-c": "p1" } });
    const result = await updateBotFlow(steps, { ...edit, model: { instanceId: "claude-bots", model: "claude-sonnet-4-5" } });
    expect(result).toEqual({ ok: true, value: { routinesUpdated: 2 } });
    expect(log).toEqual(["update p1 model=claude-sonnet-4-5", "list p1", "routine-model task-a claude-sonnet-4-5", "routine-model task-c claude-sonnet-4-5"]);
  });

  it("leaves routines alone without a model change, and stops at the first failure", async () => {
    const quiet = fakeSteps({ tasks: { "task-a": "p1" } });
    expect(await updateBotFlow(quiet.steps, { ...edit, title: "Chief" })).toEqual({ ok: true, value: { routinesUpdated: 0 } });
    expect(quiet.log).toEqual(["update p1 title=Chief"]);
    const failing = fakeSteps({ failOn: "update", tasks: { "task-a": "p1" } });
    expect(await updateBotFlow(failing.steps, { ...edit, model: { instanceId: "x", model: "y" } })).toMatchObject({ ok: false, error: "rename failed" });
    expect(failing.log).toEqual(["update p1 model=y"]);
  });

  it("writes new routine prompts (a template update) for this Bot's routines only, after the files", async () => {
    const { steps, log } = fakeSteps({ tasks: { "task-a": "p1", "task-b": "other" } });
    expect(await updateBotFlow(steps, { ...edit, routinePrompts: { "task-a": "Brief me, newer." } })).toEqual({ ok: true, value: { routinesUpdated: 1 } });
    expect(log).toEqual(["list p1", "update p1", "routine-prompt task-a Brief me, newer."]);
    // Another Bot's routine: refused before anything is written.
    const other = fakeSteps({ tasks: { "task-a": "p1", "task-b": "other" } });
    expect(await updateBotFlow(other.steps, { ...edit, routinePrompts: { "task-b": "Mine now." } })).toMatchObject({ ok: false, error: "The routine task-b isn't this Bot's." });
    expect(other.log).toEqual(["list p1"]);
    // With a model change too: prompts first, then every routine's model.
    const both = fakeSteps({ tasks: { "task-a": "p1", "task-c": "p1" } });
    await updateBotFlow(both.steps, { ...edit, model: { instanceId: "claude-bots", model: "m" }, routinePrompts: { "task-a": "New." } });
    expect(both.log).toEqual(["list p1", "update p1 model=m", "routine-prompt task-a New.", "routine-model task-a m", "routine-model task-c m"]);
  });

  it("maps a stored task to an upsert with the new model, keeping trigger, pause and thread", () => {
    const task = {
      id: "task-a",
      title: "Morning brief",
      prompt: "Brief me.",
      enabled: false,
      schedule: { type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
      projectId: "p1",
      threadId: "t1",
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: "claude-bots", model: "old" },
      runtimeMode: "full-access",
      interactionMode: "default",
    } as never;
    expect(withModel(task, { instanceId: "claude-bots", model: "new" })).toEqual({
      id: "task-a",
      requireExisting: true,
      title: "Morning brief",
      prompt: "Brief me.",
      enabled: false,
      schedule: { type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
      projectId: "p1",
      threadId: "t1",
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: "claude-bots", model: "new" },
      // Always Supervised, whatever was stored.
      runtimeMode: "approval-required",
      interactionMode: "default",
    });
    // A new prompt keeps the stored model and everything else, still Supervised.
    expect(withPrompt(task, "Brief me, newer.")).toEqual({ ...withModel(task, { instanceId: "claude-bots", model: "old" }), prompt: "Brief me, newer." });
  });
});
