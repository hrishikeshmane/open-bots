/**
 * Missed and overdue routine runs: what T3 never says.
 *
 * T3's scheduler (vendor/t3code/apps/server/src/scheduledTasks):
 *   - Schedule.ts `MISSED_FIXED_TIME_GRACE_MS` = 10 minutes: `isMissedFixedTimeRun` is true when a
 *     due fixed-time run is more than 10 minutes late (the server was off or asleep);
 *   - ScheduledTaskService `rescheduleMissedRun` then only moves `next_run_at` to the next
 *     occurrence and logs "Skipping missed schedule task run": `lastRunAt`, `runCount` and
 *     `lastRunStatus` stay, and nothing reaches the thread. So a skipped run leaves the row with a
 *     `nextRunAt` past the slot and a `lastRunAt` before it, and that is the only trace;
 *   - interval schedules are never "missed": an overdue interval run fires once on the next poll;
 *   - `setEnabled(true)` and a schedule edit (`upsert`) re-aim `next_run_at` from now, so a
 *     routine paused (or rescheduled) over its slot did not miss it. The row can't tell that
 *     apart from a skip, so callers pass `armedSince` (when the launcher saw it last enabled or
 *     rescheduled) when they know it.
 *
 * Overdue is the other half: a `nextRunAt` more than 15 minutes in the past means the scheduler
 * stopped ticking (Hermes flags the same), and a run still working past its window is late too.
 *
 * Fixed times are on the SERVER's wall clock. With its IANA zone (the launcher reports it) the
 * occurrences are exact across DST; without, the offset is inferred from the routine's own next
 * run (`serverOffsetAt`) and a run within 90 minutes before a slot still covers it (a DST change
 * between the slot and the next run moves the inferred slot by an hour). Pure.
 */
import type { RoutineView } from "@open-bots/t3-adapter/types";

import { dayKey, epochOf, isoAt } from "../chat/format.ts";
import { serverOffsetAt, zoneOffsetMinutes } from "./schedule.ts";

/** T3's grace before a late fixed-time run is skipped (Schedule.ts MISSED_FIXED_TIME_GRACE_MS). */
export const T3_MISSED_GRACE_MS = 10 * 60_000;
/** A next run this far in the past: the scheduler is not ticking (Hermes: 15 minutes). */
export const OVERDUE_AFTER_MS = 15 * 60_000;
/** A fixed-time run still working after this long is past its window. */
export const FIXED_RUN_WINDOW_MS = 60 * 60_000;

const DAY_MS = 86_400_000;
/** How far back missed slots are counted. */
const LOOKBACK_DAYS = 7;
/** Without the server's zone, a run this long before an inferred slot still covers it (DST). */
const OFFSET_SLACK_MS = 90 * 60_000;
const TIME_OF_DAY = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export interface MissedRun {
  /** The latest slot T3 skipped (ISO). */
  readonly dueAt: string;
  /** Skipped slots since the routine last ran (or was armed), up to a week back; at least 1. */
  readonly count: number;
}

/** Midnight UTC of a YYYY-MM-DD date. */
const utcDay = (date: string) => {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day);
};
/** 0 = Sunday, like T3's `DateTime.toParts(...).weekDay` (1970-01-01 was a Thursday). */
const weekdayOf = (date: string) => (((Math.floor(utcDay(date) / DAY_MS) + 4) % 7) + 7) % 7;
const shiftDate = (date: string, days: number) => isoAt(utcDay(date) + days * DAY_MS).slice(0, 10);

/** An instant for a wall time on a date in `timeZone` (the earlier one in a fall-back hour, shifted past a spring-forward gap). */
export function wallTimeInZone(date: string, minutes: number, timeZone: string): number {
  const wall = utcDay(date) + minutes * 60_000;
  let guess = wall - zoneOffsetMinutes(wall, timeZone) * 60_000;
  // Two refinements settle any real offset change (the offset at the guess may differ from the wall's).
  for (let step = 0; step < 2; step += 1) guess = wall - zoneOffsetMinutes(guess, timeZone) * 60_000;
  return guess;
}

/**
 * The slots of a fixed-time routine on the server's clock, newest first, from today back
 * `LOOKBACK_DAYS` (only those at or before `untilMs`). Null when the clock can't be known.
 */
function slotsBefore(
  routine: Pick<RoutineView, "schedule" | "nextRunAt">,
  untilMs: number,
  options: { readonly serverTimeZone?: string | null | undefined },
): { readonly slots: ReadonlyArray<number>; readonly exact: boolean } | null {
  if (routine.schedule.type !== "daily") return null;
  const match = TIME_OF_DAY.exec(routine.schedule.timeOfDay.trim());
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  const days = routine.schedule.weekdays && routine.schedule.weekdays.length > 0 ? new Set(routine.schedule.weekdays) : null;
  const zone = options.serverTimeZone ?? null;
  let offset: number | null = null;
  if (zone === null) {
    offset = serverOffsetAt(routine)?.offsetMinutes ?? null;
    if (offset === null) return null;
  }
  const today = zone !== null ? dayKey(untilMs, zone) : isoAt(untilMs + offset! * 60_000).slice(0, 10);
  const slots: Array<number> = [];
  for (let back = 0; back <= LOOKBACK_DAYS; back += 1) {
    const date = shiftDate(today, -back);
    if (days !== null && !days.has(weekdayOf(date))) continue;
    const instant = zone !== null ? wallTimeInZone(date, minutes, zone) : utcDay(date) + (minutes - offset!) * 60_000;
    if (instant <= untilMs) slots.push(instant);
  }
  return { slots, exact: zone !== null };
}

/**
 * The fixed-time slot T3 skipped most recently, or null: the routine is enabled, a slot passed
 * more than T3's grace ago, T3's `nextRunAt` has moved past it, nothing ran at or after it, and
 * the routine existed (and was armed) by then.
 */
export function missedRun(
  routine: Pick<RoutineView, "enabled" | "schedule" | "nextRunAt" | "lastRunAt" | "createdAt">,
  options: {
    readonly nowMs: number;
    /** The server's IANA zone (the launcher's), for exact slots; else the offset is inferred. */
    readonly serverTimeZone?: string | null;
    /** When the routine was last enabled or rescheduled, as observed (ISO). */
    readonly armedSince?: string | null;
  },
): MissedRun | null {
  if (!routine.enabled || routine.schedule.type !== "daily") return null;
  const next = epochOf(routine.nextRunAt);
  if (next === null) return null;
  const found = slotsBefore(routine, options.nowMs - T3_MISSED_GRACE_MS, options);
  if (found === null || found.slots.length === 0) return null;
  const anchor = Math.max(epochOf(routine.createdAt) ?? 0, epochOf(options.armedSince) ?? 0);
  const last = epochOf(routine.lastRunAt) ?? Number.NEGATIVE_INFINITY;
  const slack = found.exact ? 0 : OFFSET_SLACK_MS;
  // Slots T3 is done with (its next run is later) while the routine was armed, newest first.
  const armed = found.slots.filter((slot) => slot >= anchor && slot < next);
  const uncovered = armed.filter((slot) => last < slot - slack);
  // Only the newest slot decides: when it ran, nothing is missing now.
  if (armed.length === 0 || uncovered[0] !== armed[0]) return null;
  return { dueAt: isoAt(armed[0]!), count: uncovered.length };
}

/**
 * `missedRun` on the launcher's word: its zone and since when it has watched the routine armed
 * (`GET /v1/bots/:botId/limits` `timeZone`, `armedSince`). Without it (no launcher token, a
 * launcher without the limits worker, a routine it hasn't seen armed yet) nothing is called
 * missed: the row alone can't tell a pause over the slot from a skip.
 */
export function reportedMissedRun(
  routine: Pick<RoutineView, "id" | "enabled" | "schedule" | "nextRunAt" | "lastRunAt" | "createdAt">,
  options: { readonly nowMs: number; readonly launcher: { readonly timeZone: string; readonly armedSince: Readonly<Record<string, string | null>> } | null },
): MissedRun | null {
  const armed = options.launcher?.armedSince[routine.id];
  if (options.launcher == null || typeof armed !== "string") return null;
  return missedRun(routine, { nowMs: options.nowMs, serverTimeZone: options.launcher.timeZone, armedSince: armed });
}

export type OverdueRun =
  /** Its next run is more than 15 minutes past and nothing went out: the scheduler stopped. */
  | { readonly kind: "late"; readonly dueAt: string }
  /** Its latest run is still working past its window. */
  | { readonly kind: "running"; readonly since: string };

/**
 * An overdue routine, or null. `latestRun` is the routine's latest run in the chat (status and
 * when it started), when the chat has it.
 */
export function overdueRun(
  routine: Pick<RoutineView, "enabled" | "schedule" | "nextRunAt" | "lastRunAt" | "lastRunStatus">,
  options: { readonly nowMs: number; readonly latestRun?: { readonly status: string; readonly startedAt: string | null } | null },
): OverdueRun | null {
  const run = options.latestRun;
  if (run && ACTIVE.has(run.status)) {
    const since = epochOf(run.startedAt);
    const window = routine.schedule.type === "interval" ? Math.min(Math.max(routine.schedule.everyMs, OVERDUE_AFTER_MS), DAY_MS) : FIXED_RUN_WINDOW_MS;
    if (since !== null && options.nowMs - since > window) return { kind: "running", since: run.startedAt! };
  }
  if (!routine.enabled) return null;
  // A dispatch stuck in "running" holds the scheduler back for this routine too.
  if (routine.lastRunStatus === "running") {
    const at = epochOf(routine.lastRunAt);
    return at !== null && options.nowMs - at > OVERDUE_AFTER_MS ? { kind: "late", dueAt: routine.lastRunAt! } : null;
  }
  const next = epochOf(routine.nextRunAt);
  if (next === null || routine.schedule.type === "webhook") return null;
  return options.nowMs - next > OVERDUE_AFTER_MS ? { kind: "late", dueAt: routine.nextRunAt! } : null;
}

const ACTIVE = new Set(["preparing", "queued", "starting", "running", "waiting"]);
