/**
 * Starter routines: templates in a BotSpec that become T3 scheduled tasks bound to the Bot's
 * home thread. They mirror the shapes of T3's schedule_task / scheduledTasks.* and are mapped
 * when applied. Imported routines are ALWAYS created paused (`enabled: false`); the spec has no
 * way to say otherwise.
 */
import * as Schema from "effect/Schema";

import { maintenancePromptProblem } from "../chat/maintenance.ts";
import { Id, Line, NonBlankText } from "./primitives.ts";

/** T3's own floor (`MIN_SCHEDULED_TASK_INTERVAL_MS`). Routines made locally in chat keep it. */
export const T3_MIN_INTERVAL_MS = 60_000;
/**
 * Floor for routines in a BotSpec, which can be shared (the Grok floor). A shared bundle with a
 * one-minute routine is a token-burn vector.
 */
export const MIN_SPEC_ROUTINE_INTERVAL_MS = 5 * 60_000;
const MAX_ROUTINE_INTERVAL_MS = 31 * 24 * 60 * 60_000;

/** ISO weekday, 1 = Monday … 7 = Sunday (human-friendly, used in the spec). */
export const IsoWeekday = Schema.Literals([1, 2, 3, 4, 5, 6, 7]);
export type IsoWeekday = typeof IsoWeekday.Type;
/** T3 weekday, 0 = Sunday … 6 = Saturday (contracts/src/scheduledTask.ts). */
export type T3Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const ISO_TO_T3: Readonly<Record<IsoWeekday, T3Weekday>> = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 0 };
const T3_TO_ISO: Readonly<Record<T3Weekday, IsoWeekday>> = { 0: 7, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 };

export const isoToT3Weekday = (day: IsoWeekday): T3Weekday => ISO_TO_T3[day];
export const t3ToIsoWeekday = (day: T3Weekday): IsoWeekday => T3_TO_ISO[day];

/** Spec weekdays → T3 `weekdays`, sorted and deduplicated. Omitted (every day) stays omitted. */
export function isoToT3Weekdays(days: ReadonlyArray<IsoWeekday> | undefined): ReadonlyArray<T3Weekday> | undefined {
  return days === undefined ? undefined : [...new Set(days.map(isoToT3Weekday))].toSorted((a, b) => a - b);
}

/** T3 `weekdays` → spec weekdays (Monday first), sorted and deduplicated. */
export function t3ToIsoWeekdays(days: ReadonlyArray<T3Weekday> | undefined): ReadonlyArray<IsoWeekday> | undefined {
  return days === undefined ? undefined : [...new Set(days.map(t3ToIsoWeekday))].toSorted((a, b) => a - b);
}

/** IANA zone name or "UTC". A hint: T3 runs fixed-time tasks in server-local time for now. */
export const TimeZoneHint = Schema.String.check(
  Schema.isPattern(/^(?:UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+)$/, { expected: 'an IANA time zone like "Europe/Berlin", or "UTC"' }),
  Schema.isMaxLength(64),
);

export const RoutineSchedule = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("interval"),
    everyMs: Schema.Int.check(
      Schema.isBetween(
        { minimum: MIN_SPEC_ROUTINE_INTERVAL_MS, maximum: MAX_ROUTINE_INTERVAL_MS },
        { expected: "an interval between 5 minutes (300000 ms) and 31 days" },
      ),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("fixed_time"),
    timeOfDay: Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/, { expected: 'a 24-hour time like "07:30"' })),
    /** ISO weekdays (map with `isoToT3Weekdays` when applying). Omitted = every day. */
    weekdays: Schema.optional(Schema.Array(IsoWeekday).check(Schema.isMinLength(1), Schema.isUnique())),
    timezone: Schema.optional(TimeZoneHint),
  }),
  /** The URL and HMAC secret are minted locally when the owner enables it, never shipped. */
  Schema.Struct({ type: Schema.Literal("webhook") }),
]).annotate({ expected: 'a schedule of type "interval", "fixed_time" or "webhook"' });
export type RoutineSchedule = typeof RoutineSchedule.Type;

/**
 * Where a routine's run lands. Default: the Bot's home thread. A `room` delivery comes back with
 * team bundles (TeamSpec); until then a BotSpec can't aim a routine at a room.
 */
export const RoutineDelivery = Schema.Union([
  Schema.Struct({ type: Schema.Literal("home") }),
  /** A fresh thread per run (needs T3's unbound-task support). */
  Schema.Struct({ type: Schema.Literal("isolated") }),
]).annotate({ expected: 'a delivery of type "home" or "isolated"' });
export type RoutineDelivery = typeof RoutineDelivery.Type;

export const RoutineSpec = Schema.Struct({
  /** Stable template id; BotState.routines maps it to the T3 task. */
  id: Id,
  title: Line(120),
  // Never one of T3's maintenance commands (a shared Bot's routine that tidies its chat on a timer).
  prompt: NonBlankText(8_000).check(Schema.makeFilter((prompt) => maintenancePromptProblem(prompt) ?? undefined, { expected: "a prompt that isn't a chat command" })),
  schedule: RoutineSchedule,
  delivery: Schema.optional(RoutineDelivery),
  /** A run that answers exactly this token posts nothing. */
  quietToken: Schema.optional(Schema.Literal("NO_REPLY")),
  /** UI hint for first-party templates only. Imports are always paused regardless. */
  suggestEnable: Schema.optional(Schema.Boolean),
});
export type RoutineSpec = typeof RoutineSpec.Type;
