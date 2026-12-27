/**
 * Routines: a Bot's T3 scheduled tasks. Live list (`scheduledTasks.subscribe`),
 * create/update, enable/disable, delete and run now. The owner creates routines
 * here, from bot-web over RPC. A Claude Bot can also save its own with T3's
 * schedule_task when the launcher's T3 guard is ready (t3Guard/routines.mjs);
 * T3 marks those `createdBy: "agent"`, and they list here like the owner's.
 * Every routine runs Supervised in one of the Bot's chats.
 */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";

import { describeError, wrapCommand } from "./commands.ts";
import type { T3Runtime } from "./runtime.ts";
import { toRoutineView, toUpsertInput } from "./routineMapping.ts";
import type { RoutineInput, RoutinesState } from "./types.ts";

export { ROUTINE_RUNTIME_MODE, toRoutineSchedule, toRoutineView, toUpsertInput } from "./routineMapping.ts";

const LOADING: RoutinesState = Object.freeze({ status: "loading", error: null, routines: [] });
const NO_ROUTINES = Atom.make<RoutinesState>(LOADING);

export function makeRoutines(rt: T3Runtime) {
  const { server } = rt.core;
  const family = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): RoutinesState => {
      const result = get(server.scheduledTasksLive({ environmentId, input: {} }));
      if (AsyncResult.isSuccess(result)) {
        return { status: "ready", error: null, routines: result.value.tasks.map(toRoutineView) };
      }
      if (AsyncResult.isFailure(result)) {
        return { status: "error", error: describeError(Cause.squash(result.cause)), routines: [] };
      }
      return LOADING;
    }).pipe(Atom.withLabel(`t3-adapter:routines:${environmentId}`)),
  );

  return {
    /** Every routine on the server; filter by `projectId` / `threadId` for one Bot. */
    listAtom: (environmentId: EnvironmentId | null) => (environmentId === null ? NO_ROUTINES : family(environmentId)),
    upsert: wrapCommand(
      server.upsertScheduledTask,
      (input: RoutineInput) => ({ environmentId: input.environmentId, input: toUpsertInput(input) }),
      (result) => toRoutineView(result.task),
    ),
    setEnabled: wrapCommand(
      server.setScheduledTaskEnabled,
      (input: { readonly environmentId: EnvironmentId; readonly id: string; readonly enabled: boolean }) => ({
        environmentId: input.environmentId,
        input: { id: ScheduledTaskId.make(input.id), enabled: input.enabled },
      }),
      (result) => toRoutineView(result.task),
    ),
    remove: wrapCommand(
      server.deleteScheduledTask,
      (input: { readonly environmentId: EnvironmentId; readonly id: string }) => ({
        environmentId: input.environmentId,
        input: { id: ScheduledTaskId.make(input.id) },
      }),
      () => undefined,
    ),
    runNow: wrapCommand(
      server.runScheduledTaskNow,
      (input: { readonly environmentId: EnvironmentId; readonly id: string }) => ({
        environmentId: input.environmentId,
        input: { id: ScheduledTaskId.make(input.id) },
      }),
      (result) => toRoutineView(result.task),
    ),
  };
}

export type Routines = ReturnType<typeof makeRoutines>;
