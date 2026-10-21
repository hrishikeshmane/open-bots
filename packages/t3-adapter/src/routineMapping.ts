/**
 * Routines ↔ T3 scheduled tasks, as pure mappers (contracts types only), so Node scripts can use
 * them too (script.ts runs under type stripping and avoids client-runtime state modules).
 */
import type { ScheduledTask, ScheduledTaskSchedule, ScheduledTaskUpsertInput } from "@t3tools/contracts";
import { ProviderInstanceId, ScheduledTaskId } from "@t3tools/contracts";

import type { RoutineInput, RoutineSchedule, RoutineView } from "./types.ts";

/** Bot routines always ask before acting (Supervised). */
export const ROUTINE_RUNTIME_MODE = "approval-required" as const;

export function toRoutineSchedule(schedule: ScheduledTaskSchedule): RoutineSchedule {
  const raw = schedule as { readonly type?: unknown };
  switch (raw.type) {
    case "interval":
      return { type: "interval", everyMs: (schedule as { everyMs: number }).everyMs };
    case "fixed_time": {
      const fixed = schedule as { timeOfDay: string; weekdays?: ReadonlyArray<number> };
      return { type: "daily", timeOfDay: fixed.timeOfDay, weekdays: fixed.weekdays ? [...fixed.weekdays] : null };
    }
    case "webhook":
      return { type: "webhook" };
    default:
      return { type: "unknown", raw: JSON.stringify(schedule) };
  }
}

export function toRoutineView(task: ScheduledTask): RoutineView {
  return {
    id: task.id,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    schedule: toRoutineSchedule(task.schedule),
    projectId: task.projectId,
    threadId: task.threadId,
    model: { instanceId: task.modelSelection.instanceId, model: task.modelSelection.model },
    runtimeMode: task.runtimeMode,
    nextRunAt: task.nextRunAt,
    lastRunAt: task.lastRunAt,
    lastRunStatus: task.lastRunStatus,
    lastRunError: task.lastRunError,
    runCount: task.runCount,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    createdBy: task.createdBy,
    creationSource: task.creationSource,
  };
}

/** Our routine input to T3's upsert payload (Supervised, the thread's root workspace). */
export function toUpsertInput(input: RoutineInput): ScheduledTaskUpsertInput {
  return {
    ...(input.id === undefined ? {} : { id: ScheduledTaskId.make(input.id), requireExisting: true }),
    title: input.title,
    prompt: input.prompt,
    enabled: input.enabled,
    schedule:
      input.schedule.type === "interval"
        ? { type: "interval", everyMs: input.schedule.everyMs }
        : {
            type: "fixed_time",
            timeOfDay: input.schedule.timeOfDay,
            ...(input.schedule.weekdays === undefined ? {} : { weekdays: [...input.schedule.weekdays] }),
          },
    projectId: input.projectId,
    threadId: input.threadId,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make(input.model.instanceId), model: input.model.model },
    runtimeMode: ROUTINE_RUNTIME_MODE,
    interactionMode: "default",
  };
}

/**
 * A stored task re-saved with another model: same id, trigger, prompt, thread and pause state,
 * still Supervised. Used when a Bot changes model (T3 runs each task with its own model).
 */
export function withModel(task: ScheduledTask, model: { readonly instanceId: string; readonly model: string }): ScheduledTaskUpsertInput {
  return {
    id: task.id,
    requireExisting: true,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    // The stored trigger reads back as a writable one (a webhook keeps its stored secret).
    schedule: task.schedule as ScheduledTaskUpsertInput["schedule"],
    projectId: task.projectId,
    threadId: task.threadId,
    workspaceStrategy: task.workspaceStrategy,
    modelSelection: { instanceId: ProviderInstanceId.make(model.instanceId), model: model.model },
    runtimeMode: ROUTINE_RUNTIME_MODE,
    interactionMode: task.interactionMode,
  };
}

/**
 * A stored task re-saved on another thread: same id, trigger, prompt, model and pause state, still
 * Supervised. Start fresh moves a Bot's home-bound routines to its new home chat (a paused one
 * stays paused).
 */
export function withThread(task: ScheduledTask, threadId: string): ScheduledTaskUpsertInput {
  return {
    ...withModel(task, task.modelSelection),
    threadId: threadId as ScheduledTaskUpsertInput["threadId"],
    modelSelection: task.modelSelection,
  };
}
