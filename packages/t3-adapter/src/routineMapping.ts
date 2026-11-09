/**
 * Routines ↔ T3 scheduled tasks, as pure mappers (contracts types only), so Node scripts can use
 * them too (script.ts runs under type stripping and avoids client-runtime state modules).
 */
import type { ScheduledTask, ScheduledTaskSchedule, ScheduledTaskUpsertInput, ScheduledTaskWebhookDelivery, ScheduledTaskWebhookDeliverySummary } from "@t3tools/contracts";
import { ProviderInstanceId, ScheduledTaskId, scheduledTaskThreadMode } from "@t3tools/contracts";

import type { RoutineInput, RoutineSchedule, RoutineView, RoutineWebhookView, WebhookDeliverySummaryView, WebhookDeliveryView, WebhookRoutineInput } from "./types.ts";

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
    case "once":
      return { type: "once", runAt: (schedule as { runAt: string }).runAt };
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
    threadMode: scheduledTaskThreadMode(task),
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

function toUpsertSchedule(schedule: RoutineInput["schedule"]): ScheduledTaskUpsertInput["schedule"] {
  switch (schedule.type) {
    case "interval":
      return { type: "interval", everyMs: schedule.everyMs };
    case "once":
      return { type: "once", runAt: schedule.runAt };
    case "daily":
      return { type: "fixed_time", timeOfDay: schedule.timeOfDay, ...(schedule.weekdays === undefined ? {} : { weekdays: [...schedule.weekdays] }) };
  }
}

/** Our routine input to T3's upsert payload (Supervised, the thread's root workspace). */
export function toUpsertInput(input: RoutineInput): ScheduledTaskUpsertInput {
  return {
    ...(input.id === undefined ? {} : { id: ScheduledTaskId.make(input.id), requireExisting: true }),
    title: input.title,
    prompt: input.prompt,
    enabled: input.enabled,
    schedule: toUpsertSchedule(input.schedule),
    projectId: input.projectId,
    threadId: input.threadId,
    threadMode: input.threadId === null ? "new_thread" : input.freshSession === true ? "fresh_session" : "continue",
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
    ...(task.threadMode === undefined ? {} : { threadMode: task.threadMode }),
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

/** The header the launcher's event posts sign with (T3 checks it: HMAC-SHA256 of the body, hex, `sha256=`). */
export const EVENT_SIGNATURE = Object.freeze({ encoding: "hex" as const, prefix: "sha256=" });

/** A webhook routine's upsert payload (the launcher's event triggers): Supervised, signed requests only. */
export function toWebhookUpsertInput(input: WebhookRoutineInput): ScheduledTaskUpsertInput {
  return {
    ...(input.id === undefined ? {} : { id: ScheduledTaskId.make(input.id), requireExisting: true }),
    title: input.title,
    prompt: input.prompt,
    enabled: input.enabled,
    schedule: {
      type: "webhook",
      signature: { header: input.signature.header, encoding: EVENT_SIGNATURE.encoding, prefix: EVENT_SIGNATURE.prefix, ...(input.signature.secret === undefined ? {} : { secret: input.signature.secret }) },
      maxDeliveryAgeMinutes: null,
    } as ScheduledTaskUpsertInput["schedule"],
    projectId: input.projectId,
    threadId: input.threadId,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make(input.model.instanceId), model: input.model.model },
    runtimeMode: ROUTINE_RUNTIME_MODE,
    interactionMode: "default",
  };
}

/** A task's webhook endpoint (null path: not a webhook routine). */
export function toRoutineWebhook(task: ScheduledTask): RoutineWebhookView {
  return { id: task.id, projectId: task.projectId, enabled: task.enabled, path: task.webhook?.path ?? null, hasSecret: task.webhook?.hasSecret === true };
}

export function toWebhookDeliverySummary(delivery: ScheduledTaskWebhookDeliverySummary): WebhookDeliverySummaryView {
  return {
    id: delivery.id,
    receivedAt: delivery.receivedAt,
    method: delivery.method,
    contentType: delivery.contentType,
    bodyBytes: delivery.bodyBytes,
    outcome: delivery.outcome,
    signatureVerified: delivery.signatureVerified,
    missingFields: [...delivery.missingFields],
    error: delivery.error,
  };
}

export function toWebhookDelivery(delivery: ScheduledTaskWebhookDelivery): WebhookDeliveryView {
  return {
    ...toWebhookDeliverySummary(delivery),
    query: delivery.query,
    headers: { ...delivery.headers },
    body: delivery.body,
    bodyTruncated: delivery.bodyTruncated,
    renderedPrompt: delivery.renderedPrompt,
  };
}
