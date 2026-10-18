/**
 * T3 limits and validators our domain code checks itself against (contract
 * tests in bot-kit), so they never import @t3tools/contracts. Pure: contracts
 * schemas only, safe in lib-ESNext packages.
 */
import { MIN_SCHEDULED_TASK_INTERVAL_MS, ScheduledTaskUpsertSchedule } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

/** T3's floor for interval routines (`MIN_SCHEDULED_TASK_INTERVAL_MS`). */
export const T3_MIN_SCHEDULED_TASK_INTERVAL_MS: number = MIN_SCHEDULED_TASK_INTERVAL_MS;

/** Decodes a schedule exactly as T3's `scheduledTasks.upsert` does; throws when T3 would refuse it. */
export const decodeT3UpsertSchedule: (input: unknown) => unknown = Schema.decodeUnknownSync(ScheduledTaskUpsertSchedule);
