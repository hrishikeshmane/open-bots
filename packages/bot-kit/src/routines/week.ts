/**
 * The routine calendar (v0.5 I3): a Bot's routine runs over the next seven days, read only.
 *
 * Every routine's first run is T3's own `nextRunAt` (its scheduler's word). The runs after it
 * follow T3's rule (Schedule.ts `nextScheduledRunAt`, which T3 applies from each run's end): an
 * interval adds its period (one minute at least), a fixed time comes round on the server's wall
 * clock on its weekdays (`t3NextRun`). A daily routine on the launcher's routine clock follows its
 * own zone instead (`nextOccurrence`): the launcher's worker re-times the row across DST so T3's
 * next run is always that, and outside a DST change both agree to the minute (t3-adapter's
 * scheduleParity test checks them against T3's own function). The one occurrence a year no server
 * time can name (clock.ts `clockRunAt`) is the launcher's run and comes first. A once reminder runs once. Pure.
 *
 *   upcomingRuns(routine, options)   the instants it runs next (the dialog's "next three")
 *   routineWeek(routines, options)   seven days of runs on the viewer's clock, busy routines folded
 */
import type { RoutineView } from "@open-bots/t3-adapter/types";

import { dayKey, epochOf } from "../chat/format.ts";
import { scheduleEvery } from "../chat/schedule.ts";
import { clockRunAt, nextOccurrence, t3NextRun, wallInstant, type RoutineClockEntry } from "./clock.ts";
import { serverOffsetAt } from "./schedule.ts";
import { T3_MISSED_GRACE_MS } from "./timing.ts";
import { routineTitle } from "./titles.ts";

import { appLocale } from "../locale/index.ts";
const DAY_MS = 86_400_000;
/** T3's floor for an interval (contracts MIN_SCHEDULED_TASK_INTERVAL_MS). */
const MIN_INTERVAL_MS = 60_000;
/** A routine that runs more often than this in a day is one "Every …" line for that day, not its runs. */
export const WEEK_RUNS_SHOWN_PER_DAY = 3;

export type UpcomingRoutine = Pick<RoutineView, "enabled" | "schedule" | "nextRunAt">;

export interface UpcomingOptions {
  readonly nowMs: number;
  /** The launcher's (the server host's) zone; null when no launcher said (the offset is then read from the next run). */
  readonly serverZone: string | null;
  /** The routine's record on the launcher's clock, when it has one. */
  readonly entry?: Pick<RoutineClockEntry, "when" | "timeZone" | "state"> | null;
  /** Runs at or before this instant (default: no bound). */
  readonly untilMs?: number;
  /** At most this many runs (default 3). */
  readonly max?: number;
}

/** The fixed-time run after `fromMs` on the server's clock: its zone when known, else the offset its next run shows. */
function nextFixed(routine: UpcomingRoutine, fromMs: number, options: UpcomingOptions): number | null {
  if (routine.schedule.type !== "daily") return null;
  const entry = options.entry ?? null;
  if (entry?.when.kind === "daily") return nextOccurrence(entry.when, entry.timeZone, fromMs);
  const schedule = { timeOfDay: routine.schedule.timeOfDay, weekdays: routine.schedule.weekdays };
  if (options.serverZone !== null) return t3NextRun(schedule, options.serverZone, fromMs);
  // A fixed offset: the server's wall clock is UTC's, shifted.
  const offset = serverOffsetAt(routine)?.offsetMinutes;
  if (offset === undefined) return null;
  const shift = offset * 60_000;
  const next = t3NextRun(schedule, "UTC", fromMs + shift);
  return next === null ? null : next - shift;
}

/**
 * When a routine runs next, as instants, soonest first: T3's `nextRunAt`, then T3's rule from each
 * run. Nothing for a paused routine, a webhook, or a once reminder that ran or missed its time. A
 * fixed-time `nextRunAt` more than T3's grace in the past is a run T3 will skip (the server was off):
 * the list starts at the next slot instead.
 */
export function upcomingRuns(routine: UpcomingRoutine, options: UpcomingOptions): ReadonlyArray<number> {
  const max = options.max ?? 3;
  const until = options.untilMs ?? Number.POSITIVE_INFINITY;
  let first = epochOf(routine.nextRunAt);
  if (!routine.enabled || first === null || max <= 0) return [];
  const once = options.entry?.when.kind === "once";
  if (once && options.entry?.state !== "pending") return [];
  if (routine.schedule.type === "daily" && first < options.nowMs - T3_MISSED_GRACE_MS) {
    first = nextFixed(routine, options.nowMs, options);
    if (first === null) return [];
  }
  // An occurrence no server time can name comes before T3's next run: the launcher runs it (clock.ts).
  const entry = options.entry ?? null;
  const launcher = routine.schedule.type === "daily" && entry?.when.kind === "daily" && options.serverZone !== null ? clockRunAt(entry, options.serverZone, options.nowMs) : null;
  if (launcher !== null && launcher < first) first = launcher;
  const runs: Array<number> = [];
  let at: number | null = first;
  while (at !== null && at <= until && runs.length < max) {
    runs.push(at);
    if (once) break;
    if (routine.schedule.type === "interval") at += Math.max(routine.schedule.everyMs, MIN_INTERVAL_MS);
    else if (routine.schedule.type === "daily") at = nextFixed(routine, at, options);
    else at = null;
  }
  return runs;
}

// ---------------------------------------------------------------- the week

export interface WeekRun {
  readonly routineId: string;
  readonly title: string;
  readonly atMs: number;
  /** "7:30 AM" on the viewer's clock. */
  readonly time: string;
}

/** A routine that runs more than `WEEK_RUNS_SHOWN_PER_DAY` times that day: one line. */
export interface WeekRepeat {
  readonly routineId: string;
  readonly title: string;
  /** "Every 2 hours". */
  readonly every: string;
  /** The phone's: "Every 2 h", "Every 45 min". */
  readonly everyShort: string;
  /** Its runs that day (from now, today). */
  readonly count: number;
  readonly firstMs: number;
}

export interface WeekDay {
  /** YYYY-MM-DD on the viewer's clock. */
  readonly key: string;
  /** "Today", "Tomorrow", "Wed". */
  readonly label: string;
  /** "Oct 21". */
  readonly date: string;
  readonly runs: ReadonlyArray<WeekRun>;
  readonly repeats: ReadonlyArray<WeekRepeat>;
}

export interface RoutineWeek {
  readonly days: ReadonlyArray<WeekDay>;
  /** Paused routines (no runs to show), by title. */
  readonly paused: ReadonlyArray<{ readonly routineId: string; readonly title: string }>;
  /** Routines with no next run a calendar can show (webhooks, a once reminder that is over, no next run). */
  readonly unscheduled: ReadonlyArray<{ readonly routineId: string; readonly title: string }>;
  /** Runs in the seven days. */
  readonly total: number;
}

export interface WeekOptions {
  readonly nowMs: number;
  /** The viewer's zone: days and times are theirs. */
  readonly timeZone: string;
  readonly serverZone: string | null;
  /** The launcher's routine clock records, by routine id. */
  readonly entries?: Readonly<Record<string, Pick<RoutineClockEntry, "when" | "timeZone" | "state">>>;
  readonly locale?: string;
  readonly days?: number;
}

/** "Every 45 min", "Every hour", "Every 3 h": a repeating routine's period in a phone's narrow column. */
export function everyShort(everyMs: number): string {
  const minutes = Math.round(everyMs / 60_000);
  if (minutes < 60) return `Every ${minutes} min`;
  if (minutes % 60 === 0 && minutes < 24 * 60) return minutes === 60 ? "Every hour" : `Every ${minutes / 60} h`;
  return scheduleEvery(everyMs);
}

/** Runs a week can hold at most per routine (every minute for seven days, folded per day anyway). */
const MAX_RUNS_PER_ROUTINE = 7 * 24 * 60;

/**
 * Seven days (today first) of the routines' runs on the viewer's clock, soonest first within a day.
 * A routine that runs more than three times in a day is one "Every 2 hours · 12 runs" line there.
 */
export function routineWeek(routines: ReadonlyArray<UpcomingRoutine & Pick<RoutineView, "id" | "title">>, options: WeekOptions): RoutineWeek {
  const count = options.days ?? 7;
  const zone = { timeZone: options.timeZone };
  const keys: Array<string> = [];
  // Noon steps never skip or repeat a calendar day across DST.
  for (let index = 0; keys.length < count && index < count + 2; index += 1) {
    const key = dayKey(options.nowMs + index * DAY_MS, options.timeZone);
    if (!keys.includes(key)) keys.push(key);
  }
  const last = keys.at(-1)!;
  let until = options.nowMs + count * DAY_MS;
  while (dayKey(until, options.timeZone) > last) until -= 15 * 60_000;
  const perDay = new Map(keys.map((key) => [key, new Map<string, Array<number>>()] as const));
  const paused: Array<{ routineId: string; title: string }> = [];
  const unscheduled: Array<{ routineId: string; title: string }> = [];
  for (const routine of routines) {
    const title = routineTitle(routine.title);
    if (!routine.enabled) {
      paused.push({ routineId: routine.id, title });
      continue;
    }
    const runs = upcomingRuns(routine, { nowMs: options.nowMs, serverZone: options.serverZone, entry: options.entries?.[routine.id] ?? null, untilMs: until, max: MAX_RUNS_PER_ROUTINE });
    if (runs.length === 0) unscheduled.push({ routineId: routine.id, title });
    for (const at of runs) {
      const day = perDay.get(dayKey(at, options.timeZone));
      if (day === undefined) continue;
      const list = day.get(routine.id) ?? [];
      list.push(at);
      day.set(routine.id, list);
    }
  }
  const time = new Intl.DateTimeFormat(options.locale ?? appLocale(), { hour: "numeric", minute: "2-digit", ...zone });
  const weekday = new Intl.DateTimeFormat(options.locale ?? "en-US", { weekday: "short", ...zone });
  const date = new Intl.DateTimeFormat(options.locale ?? "en-US", { month: "short", day: "numeric", ...zone });
  const byId = new Map(routines.map((routine) => [routine.id, routine] as const));
  let total = 0;
  const days = keys.map((key, index): WeekDay => {
    const runs: Array<WeekRun> = [];
    const repeats: Array<WeekRepeat> = [];
    for (const [routineId, list] of perDay.get(key)!) {
      const routine = byId.get(routineId)!;
      const title = routineTitle(routine.title);
      total += list.length;
      if (list.length > WEEK_RUNS_SHOWN_PER_DAY && routine.schedule.type === "interval") {
        repeats.push({ routineId, title, every: scheduleEvery(routine.schedule.everyMs), everyShort: everyShort(routine.schedule.everyMs), count: list.length, firstMs: list[0]! });
      } else {
        for (const atMs of list) runs.push({ routineId, title, atMs, time: time.format(atMs) });
      }
    }
    runs.sort((a, b) => a.atMs - b.atMs || a.title.localeCompare(b.title));
    repeats.sort((a, b) => a.firstMs - b.firstMs || a.title.localeCompare(b.title));
    // That day's noon names it.
    const [year, month, dayOfMonth] = key.split("-").map(Number) as [number, number, number];
    const sample = wallInstant(year, month, dayOfMonth, 12, 0, options.timeZone);
    const label = index === 0 ? "Today" : index === 1 ? "Tomorrow" : weekday.format(sample);
    return { key, label, date: date.format(sample), runs, repeats };
  });
  return { days, paused, unscheduled, total };
}
