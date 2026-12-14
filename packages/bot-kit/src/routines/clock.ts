/**
 * A routine's time in ITS time zone, and what T3 needs to run it then (docs/hld/routine-proposals.md).
 * T3 runs a fixed-time routine on the server's wall clock and has no zone field, so a daily routine
 * keeps its wall time and zone here (the launcher's routine clock), and its T3 row gets the server's
 * wall time for the NEXT occurrence (`serverScheduleFor`); the launcher's worker re-times the row
 * when that changes (after a run, across either zone's DST change). A "once" routine is T3's own
 * one-time schedule at its instant (`{ type: "once", runAt }`): T3 runs it once and never again.
 * Pure and dependency-free (the launcher loads it under Node's type stripping, limits/kit.mjs).
 *
 *   nextOccurrence(when, zone, afterMs)        the next instant a daily wall time comes round
 *   serverScheduleFor(when, zone, serverZone)  T3's fixed_time for that occurrence
 *   wallInZone(schedule, serverZone, zone)     a server fixed_time read back in another zone
 *   onceInstant(at, zone)                      "2026-10-17T09:00" in a zone → epoch ms (DST-safe)
 *   nextRuns(when, zone, nowMs, n)             the card's "next three runs"
 *   runsPerDay(when)                           against the cap on automatic work
 *   parseClockEntry / clockActions             the launcher's record and its worker's decisions
 *   clockRunAt(entry, serverZone, nowMs)       an occurrence no server time can name (the launcher runs it)
 *
 * One occurrence a year can have no server time at all: a routine on another zone's clock whose
 * time lands in the SERVER's repeated autumn hour, on its second reading (Berlin 07:30 on a New
 * York computer, Nov 1: 01:30 EST, the second 01:30). T3 fires a wall time's first reading only
 * (Schedule.ts resolves it afresh), so for that day the worker gives the row the occurrence after
 * it (T3 fires nothing that day) and runs the occurrence itself at its instant with T3's Run now
 * (`clockActions` "run"). Never T3's once: the server deletes a once task after its run, and the
 * row is the person's routine.
 */
import { isoAt } from "../chat/format.ts";
import { scheduleClock, scheduleDays, scheduleEvery } from "../chat/schedule.ts";
import { zoneOffsetMinutes } from "./schedule.ts";

/** A routine's schedule on the user's clock. Weekdays are T3's (0 = Sunday … 6 = Saturday); null: every day. */
export type RoutineWhen =
  | { readonly kind: "daily"; readonly time: string; readonly weekdays: ReadonlyArray<number> | null }
  | { readonly kind: "every"; readonly minutes: number }
  | { readonly kind: "once"; readonly at: string };

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const LOCAL_AT = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_MS = 86_400_000;
const mod = (value: number, by: number) => ((value % by) + by) % by;

/** Whether Intl knows this IANA zone. */
export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || zone === "" || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/**
 * A zone by its canonical name ("europe/paris" → "Europe/Paris", what Intl resolves it to), or
 * null when it isn't one: a zone typed in any case is saved and shown as people read it.
 */
export function canonicalTimeZone(zone: unknown): string | null {
  if (!isTimeZone(zone)) return null;
  return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
}

/** Days since 1970-01-01 → its civil date (proleptic Gregorian; H. Hinnant's algorithm). */
function civilFromDays(days: number): { readonly year: number; readonly month: number; readonly day: number } {
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1_460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

/** A civil date → days since 1970-01-01 (`Date.UTC` would do, without a Date). */
const daysFromCivil = (year: number, month: number, day: number): number => Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);

interface WallParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  /** 0 = Sunday. */
  readonly weekday: number;
}

/** The wall date and time an instant reads in a zone. */
export function wallParts(epochMs: number, zone: string): WallParts {
  const shifted = epochMs + zoneOffsetMinutes(epochMs, zone) * 60_000;
  const days = Math.floor(shifted / DAY_MS);
  const minutes = Math.floor(mod(shifted, DAY_MS) / 60_000);
  // 1970-01-01 was a Thursday (4).
  return { ...civilFromDays(days), hour: Math.floor(minutes / 60), minute: minutes % 60, weekday: mod(days + 4, 7) };
}

/**
 * The instant a wall time reads in a zone. In a DST gap (02:30 on a spring-forward night) it is
 * the instant just after the gap, at the same offset distance (03:30); in an overlap (01:30 twice)
 * the earlier one.
 */
export function wallInstant(year: number, month: number, day: number, hour: number, minute: number, zone: string): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // The instant is the wall time less the zone's offset then: one of the offsets in force a day
  // either side (no zone changes its offset twice within two days).
  const offsets = new Set([zoneOffsetMinutes(wall - DAY_MS, zone), zoneOffsetMinutes(wall, zone), zoneOffsetMinutes(wall + DAY_MS, zone)]);
  const candidates = [...offsets].map((offset) => wall - offset * 60_000).sort((a, b) => a - b);
  // An overlap: the earlier of the instants that read this wall time.
  const reads = candidates.find((instant) => wallMatches(instant, zone, hour, minute));
  if (reads !== undefined) return reads;
  // A gap: the wall time at the offset before the change, which is the later instant, just past
  // the gap (west of Greenwich and east alike; T3's own fixed-time rule does the same).
  return candidates[candidates.length - 1]!;
}

function wallMatches(instant: number, zone: string, hour: number, minute: number): boolean {
  const parts = wallParts(instant, zone);
  return parts.hour === hour && parts.minute === minute;
}

/** "2026-10-17T09:00" read in a zone → epoch ms, or null when malformed or not a real date. */
export function onceInstant(at: string, zone: string): number | null {
  const match = LOCAL_AT.exec(at);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
  const check = civilFromDays(daysFromCivil(year, month, day));
  if (check.month !== month || check.day !== day) return null;
  return wallInstant(year, month, day, hour, minute, zone);
}

/** The wall time of an instant in a zone, as `YYYY-MM-DDTHH:MM` (the form's and proposals' "once"). */
export function localAt(epochMs: number, zone: string): string {
  const parts = wallParts(epochMs, zone);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** The next instant after `afterMs` at which a daily wall time comes round in `zone`, on one of its days. */
export function nextOccurrence(when: Extract<RoutineWhen, { kind: "daily" }>, zone: string, afterMs: number): number | null {
  const match = TIME.exec(when.time);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const days = when.weekdays && when.weekdays.length > 0 && when.weekdays.length < 7 ? new Set(when.weekdays) : null;
  const today = wallParts(afterMs, zone);
  const base = daysFromCivil(today.year, today.month, today.day);
  for (let offset = 0; offset <= 8; offset += 1) {
    if (days !== null && !days.has(mod(base + offset + 4, 7))) continue;
    const date = civilFromDays(base + offset);
    const instant = wallInstant(date.year, date.month, date.day, hour, minute, zone);
    if (instant > afterMs) return instant;
  }
  return null;
}

/** T3's fixed_time (the server's wall clock) for a daily routine's next occurrence in its own zone. */
export function serverScheduleFor(
  when: Extract<RoutineWhen, { kind: "daily" }>,
  zone: string,
  serverZone: string,
  nowMs: number,
): { readonly type: "daily"; readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> } | null {
  const next = nextOccurrence(when, zone, nowMs);
  return next === null ? null : serverScheduleAt(when, zone, serverZone, next);
}

/** T3's fixed_time that reads the occurrence at `next` on the server's wall clock (its first reading, if that hour repeats). */
function serverScheduleAt(
  when: Extract<RoutineWhen, { kind: "daily" }>,
  zone: string,
  serverZone: string,
  next: number,
): { readonly type: "daily"; readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> } {
  const local = wallParts(next, zone);
  const server = wallParts(next, serverZone);
  const timeOfDay = `${String(server.hour).padStart(2, "0")}:${String(server.minute).padStart(2, "0")}`;
  const days = when.weekdays && when.weekdays.length > 0 && when.weekdays.length < 7 ? when.weekdays : null;
  if (days === null) return { type: "daily", timeOfDay };
  // The server's date may be a day either side of the zone's: the days move with it.
  const shift = mod(server.weekday - local.weekday + 3, 7) - 3;
  return { type: "daily", timeOfDay, weekdays: [...new Set(days.map((day) => mod(day + shift, 7)))].toSorted((a, b) => a - b) };
}

/**
 * The next run T3 computes for a fixed_time (Schedule.ts `nextScheduledRunAt`): the next wall-clock
 * match after `fromMs` in the server's zone, on its weekdays. T3 recomputes it from NOW whenever a
 * schedule changes (ScheduledTaskService upsert), which is why a re-time must wait on a DST change
 * day (`clockActions`, `safeServerSchedule`).
 */
export function t3NextRun(schedule: { readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> | null }, serverZone: string, fromMs: number): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(schedule.timeOfDay.trim());
  if (!match) return null;
  return nextOccurrence({ kind: "daily", time: `${match[1]!.padStart(2, "0")}:${match[2]}`, weekdays: schedule.weekdays ?? null }, serverZone, fromMs);
}

/** T3's next run for `schedule` lands on the routine's own next occurrence (within a minute). */
function landsOn(schedule: { readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> | null }, when: Extract<RoutineWhen, { kind: "daily" }>, zone: string, serverZone: string, nowMs: number): boolean {
  return landsAt(schedule, nextOccurrence(when, zone, nowMs), serverZone, nowMs);
}

/** T3's next run for `schedule`, counted from `fromMs`, is `target` (within a minute). */
function landsAt(schedule: { readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> | null }, target: number | null, serverZone: string, fromMs: number): boolean {
  const t3 = t3NextRun(schedule, serverZone, fromMs);
  return target !== null && t3 !== null && Math.abs(t3 - target) <= 60_000;
}

/**
 * Whether T3 can fire a fixed_time at this instant: it fires a wall time's FIRST reading, so the
 * second reading of the server's repeated autumn hour has no server time (Schedule.ts).
 */
function serverCanName(instant: number, serverZone: string): boolean {
  const server = wallParts(instant, serverZone);
  return wallInstant(server.year, server.month, server.day, server.hour, server.minute, serverZone) === instant;
}

/** A daily routine's occurrence before `beforeMs` (the latest one at or before it), on one of its days. */
function previousOccurrence(when: Extract<RoutineWhen, { kind: "daily" }>, zone: string, beforeMs: number): number | null {
  const match = TIME.exec(when.time);
  if (!match) return null;
  const days = when.weekdays && when.weekdays.length > 0 && when.weekdays.length < 7 ? new Set(when.weekdays) : null;
  const today = wallParts(beforeMs, zone);
  const base = daysFromCivil(today.year, today.month, today.day);
  for (let offset = 0; offset >= -8; offset -= 1) {
    if (days !== null && !days.has(mod(base + offset + 4, 7))) continue;
    const date = civilFromDays(base + offset);
    const instant = wallInstant(date.year, date.month, date.day, Number(match[1]), Number(match[2]), zone);
    if (instant <= beforeMs) return instant;
  }
  return null;
}

/** How late the launcher may still run an occurrence no server time can name: T3's own grace for a fixed time (Schedule.ts). */
export const CLOCK_RUN_GRACE_MS = 10 * 60_000;

/**
 * The routine's next occurrence when no server fixed_time can fire at it, else null: the instant
 * the launcher's worker runs it itself (and wakes for). Daily routines only.
 */
export function clockRunAt(entry: Pick<RoutineClockEntry, "when" | "timeZone">, serverZone: string, nowMs: number): number | null {
  if (entry.when.kind !== "daily") return null;
  const next = nextOccurrence(entry.when, entry.timeZone, nowMs);
  return next !== null && !serverCanName(next, serverZone) ? next : null;
}

/**
 * The server fixed_time to write so T3's next run (counted from `fromMs`) is `target`: its server
 * time, or that time on the target's server weekday only (widened by the worker later). Null when
 * neither lands on it.
 */
function landingSchedule(
  when: Extract<RoutineWhen, { kind: "daily" }>,
  zone: string,
  serverZone: string,
  target: number,
  fromMs: number,
): { readonly schedule: { readonly type: "daily"; readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> }; readonly exact: boolean } | null {
  const desired = serverScheduleAt(when, zone, serverZone, target);
  if (landsAt(desired, target, serverZone, fromMs)) return { schedule: desired, exact: true };
  const narrowed = { type: "daily" as const, timeOfDay: desired.timeOfDay, weekdays: [wallParts(target, serverZone).weekday] };
  return landsAt(narrowed, target, serverZone, fromMs) ? { schedule: narrowed, exact: false } : null;
}

/**
 * The server fixed_time to WRITE now for a daily routine: `serverScheduleFor`, unless T3 would first
 * fire it before the routine's next occurrence (saved on a DST change day, between the old and the
 * new server time: it would run twice). Then the same time on that occurrence's server weekday only,
 * which the worker widens once it may (`exact: false`). Null when neither lands on it.
 */
export function safeServerSchedule(
  when: Extract<RoutineWhen, { kind: "daily" }>,
  zone: string,
  serverZone: string,
  nowMs: number,
): { readonly schedule: { readonly type: "daily"; readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> }; readonly exact: boolean } | null {
  const target = nextOccurrence(when, zone, nowMs);
  if (target === null) return null;
  // No server time names it (the server's repeated hour): the row waits for the one after it, and
  // the launcher runs this one itself (`clockActions` "run").
  if (!serverCanName(target, serverZone)) {
    const after = nextOccurrence(when, zone, target);
    return after === null ? null : landingSchedule(when, zone, serverZone, after, nowMs);
  }
  return landingSchedule(when, zone, serverZone, target, nowMs);
}

/** A server fixed_time read back in another zone (a routine with no record of its own), at its next run. */
export function wallInZone(
  schedule: { readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> | null },
  serverZone: string,
  zone: string,
  nowMs: number,
): { readonly time: string; readonly weekdays: ReadonlyArray<number> | null } | null {
  const time = /^(\d{1,2}):(\d{2})$/.exec(schedule.timeOfDay.trim());
  if (!time) return null;
  const when = { kind: "daily" as const, time: `${time[1]!.padStart(2, "0")}:${time[2]}`, weekdays: schedule.weekdays ?? null };
  const next = nextOccurrence(when, serverZone, nowMs);
  if (next === null) return null;
  const server = wallParts(next, serverZone);
  const local = wallParts(next, zone);
  const out = `${String(local.hour).padStart(2, "0")}:${String(local.minute).padStart(2, "0")}`;
  const days = when.weekdays && when.weekdays.length > 0 && when.weekdays.length < 7 ? when.weekdays : null;
  if (days === null) return { time: out, weekdays: null };
  const shift = mod(local.weekday - server.weekday + 3, 7) - 3;
  return { time: out, weekdays: [...new Set(days.map((day) => mod(day + shift, 7)))].toSorted((a, b) => a - b) };
}

/** How soon a once routine may run: saving it (paused, its record, resumed) takes a moment, and T3 refuses a past time. */
export const ONCE_LEAD_MS = 60_000;

/** T3's one-time schedule for an instant, or null when it is less than `ONCE_LEAD_MS` away. */
export function onceSchedule(atMs: number, nowMs: number): { readonly type: "once"; readonly runAt: string } | null {
  return Number.isFinite(atMs) && atMs - nowMs >= ONCE_LEAD_MS ? { type: "once", runAt: isoAt(atMs) } : null;
}

/**
 * The schedule T3 gets for a routine on its own clock: a daily one on the server's wall clock at
 * its next occurrence, an interval as is, a once routine at its instant. Null when a once
 * routine's time has passed or a daily time is malformed.
 */
export function t3ScheduleFor(
  when: RoutineWhen,
  zone: string,
  serverZone: string,
  nowMs: number,
):
  | { readonly type: "daily"; readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> }
  | { readonly type: "interval"; readonly everyMs: number }
  | { readonly type: "once"; readonly runAt: string }
  | null {
  if (when.kind === "every") return { type: "interval", everyMs: when.minutes * 60_000 };
  if (when.kind === "once") {
    const atMs = onceInstant(when.at, zone);
    return atMs === null ? null : onceSchedule(atMs, nowMs);
  }
  return safeServerSchedule(when, zone, serverZone, nowMs)?.schedule ?? null;
}

/** The next `count` runs after `nowMs`, as instants (an interval counts from its creation, about now). */
export function nextRuns(when: RoutineWhen, zone: string, nowMs: number, count = 3): ReadonlyArray<number> {
  if (when.kind === "once") {
    const at = onceInstant(when.at, zone);
    return at !== null && at > nowMs ? [at] : [];
  }
  if (when.kind === "every") return Array.from({ length: count }, (_, index) => nowMs + (index + 1) * when.minutes * 60_000);
  const runs: Array<number> = [];
  let from = nowMs;
  while (runs.length < count) {
    const next = nextOccurrence(when, zone, from);
    if (next === null) break;
    runs.push(next);
    from = next;
  }
  return runs;
}

/** Runs on a day it runs at all (the cap counts automatic runs per day). */
export function runsPerDay(when: RoutineWhen): number {
  if (when.kind === "every") return Math.max(1, Math.floor((24 * 60) / when.minutes));
  return 1;
}

// ---------------------------------------------------------------- in words

export interface WhenText {
  /** The pane's line: "Weekdays · 7:30 AM", "Every 2 hours", "Once · Sat, Oct 17, 9:00 AM". */
  readonly line: string;
  /** A sentence: "Weekdays at 7:30 AM", "Once, on Sat, Oct 17 at 9:00 AM". */
  readonly sentence: string;
  /** The routine's zone when it isn't the viewer's ("Europe/Berlin"), else null: times are yours. */
  readonly zone: string | null;
}

/** A routine's schedule on its own clock, in words (its zone named only when it isn't the viewer's). */
export function whenText(
  when: RoutineWhen,
  zone: string,
  options: { readonly viewerZone: string; readonly state?: RoutineClockEntry["state"]; readonly locale?: string },
): WhenText {
  const named = zone === options.viewerZone ? null : zone;
  if (when.kind === "every") {
    const text = scheduleEvery(when.minutes * 60_000);
    return { line: text, sentence: text, zone: null };
  }
  if (when.kind === "daily") {
    const days = scheduleDays(when.weekdays);
    const time = scheduleClock(when.time, options.locale) ?? when.time;
    return { line: `${days} · ${time}`, sentence: `${days} at ${time}`, zone: named };
  }
  const atMs = onceInstant(when.at, zone);
  const day = atMs === null ? when.at : new Intl.DateTimeFormat(options.locale ?? "en-US", { weekday: "short", month: "short", day: "numeric", timeZone: zone }).format(atMs);
  const time = scheduleClock(when.at.slice(11), options.locale) ?? when.at.slice(11);
  const lead = options.state === "done" ? "Ran once" : options.state === "missed" ? "Missed" : "Once";
  return { line: `${lead} · ${day}, ${time}`, sentence: `${lead}, on ${day} at ${time}`, zone: named };
}

/**
 * A routine with no record of its own (made before records, or elsewhere) on a viewer's clock: a
 * daily one converted from the server's wall clock exactly (`wallInZone`), an interval as is, a
 * once one at its instant.
 * Null for other schedules, or a daily one when the server's zone isn't known.
 */
export function whenOfSchedule(
  schedule: { readonly type: string; readonly timeOfDay?: string; readonly weekdays?: ReadonlyArray<number> | null; readonly everyMs?: number; readonly runAt?: string },
  options: { readonly serverZone: string | null; readonly zone: string; readonly nowMs: number },
): RoutineWhen | null {
  if (schedule.type === "interval" && typeof schedule.everyMs === "number" && schedule.everyMs > 0) return { kind: "every", minutes: Math.max(1, Math.round(schedule.everyMs / 60_000)) };
  if (schedule.type === "once" && typeof schedule.runAt === "string" && Number.isFinite(Date.parse(schedule.runAt))) return { kind: "once", at: localAt(Date.parse(schedule.runAt), options.zone) };
  if (schedule.type !== "daily" || typeof schedule.timeOfDay !== "string" || options.serverZone === null) return null;
  const wall = wallInZone({ timeOfDay: schedule.timeOfDay, weekdays: schedule.weekdays ?? null }, options.serverZone, options.zone, options.nowMs);
  return wall === null ? null : { kind: "daily", time: wall.time, weekdays: wall.weekdays };
}

// ---------------------------------------------------------------- the launcher's record

/** What the launcher keeps per routine (`<state>/control/limits/clock.json` `routines[taskId]`). */
export interface RoutineClockEntry {
  readonly botId: string;
  readonly timeZone: string;
  readonly when: RoutineWhen;
  /** "proposal:<itemId>:<n>": the card it came from (one Create per card), else null. */
  readonly source: string | null;
  /** T3's run count when this was saved: a once routine has run when it grows. */
  readonly baseRunCount: number;
  /**
   * What this record last wrote into T3: a daily routine's server fixed_time; `everyMs` only in
   * records of builds that kept a once routine as an interval (the worker moves those to T3's once).
   */
  readonly wrote: { readonly timeOfDay: string; readonly weekdays: ReadonlyArray<number> | null } | { readonly everyMs: number } | null;
  /** Once routines: pending → done (it ran) or missed (its time passed while it was paused). */
  readonly state: "pending" | "done" | "missed" | null;
  /**
   * "Catch up on start" (daily routines only, off by default): a slot missed while the computer was
   * off runs once when the launcher starts (routines/catchUp.ts). Always false for other schedules.
   */
  readonly catchUp: boolean;
  readonly savedAt: string;
}

const BOT_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
// A card: `proposal:<T3 item id>:<n>` (item ids carry `:` and `%`); printable ASCII, no spaces or quotes.
const SOURCE = /^proposal:[!\x23-\x26\x28-\x5b\x5d-\x7e]{1,300}$/;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const weekdaysOf = (value: unknown): ReadonlyArray<number> | null | undefined => {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || value.length > 7 || !value.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)) return undefined;
  const days = [...new Set(value as Array<number>)].toSorted((a, b) => a - b);
  return days.length === 0 || days.length === 7 ? null : days;
};

/** A routine's `when` from JSON, or null when it isn't one. */
export function parseWhen(value: unknown): RoutineWhen | null {
  if (!isRecord(value)) return null;
  if (value.kind === "daily" && typeof value.time === "string" && TIME.test(value.time)) {
    const weekdays = weekdaysOf(value.weekdays);
    return weekdays === undefined ? null : { kind: "daily", time: value.time, weekdays };
  }
  if (value.kind === "every" && Number.isInteger(value.minutes) && (value.minutes as number) >= 1 && (value.minutes as number) <= 31 * 24 * 60) {
    return { kind: "every", minutes: value.minutes as number };
  }
  if (value.kind === "once" && typeof value.at === "string" && LOCAL_AT.test(value.at)) return { kind: "once", at: value.at };
  return null;
}

/** A stored or posted entry, validated (null when anything is off: the launcher refuses it). */
export function parseClockEntry(value: unknown): RoutineClockEntry | null {
  if (!isRecord(value)) return null;
  const when = parseWhen(value.when);
  if (when === null || typeof value.botId !== "string" || !BOT_ID.test(value.botId) || !isTimeZone(value.timeZone)) return null;
  if (when.kind === "once" && onceInstant(when.at, value.timeZone) === null) return null;
  const source = value.source === null || value.source === undefined ? null : typeof value.source === "string" && SOURCE.test(value.source) ? value.source : undefined;
  if (source === undefined) return null;
  const baseRunCount = Number.isInteger(value.baseRunCount) && (value.baseRunCount as number) >= 0 ? (value.baseRunCount as number) : 0;
  let wrote: RoutineClockEntry["wrote"] = null;
  if (isRecord(value.wrote)) {
    if (typeof value.wrote.timeOfDay === "string" && /^\d{1,2}:\d{2}$/.test(value.wrote.timeOfDay)) {
      const weekdays = weekdaysOf(value.wrote.weekdays);
      if (weekdays === undefined) return null;
      wrote = { timeOfDay: value.wrote.timeOfDay, weekdays };
    } else if (Number.isInteger(value.wrote.everyMs) && (value.wrote.everyMs as number) > 0) wrote = { everyMs: value.wrote.everyMs as number };
    else return null;
  }
  const state = when.kind !== "once" ? null : value.state === "done" || value.state === "missed" ? value.state : "pending";
  const savedAt = typeof value.savedAt === "string" && Number.isFinite(Date.parse(value.savedAt)) ? value.savedAt : "1970-01-01T00:00:00.000Z";
  if (value.catchUp !== undefined && typeof value.catchUp !== "boolean") return null;
  const catchUp = value.catchUp === true && when.kind === "daily";
  return { botId: value.botId, timeZone: value.timeZone, when, source, baseRunCount, wrote, state, catchUp, savedAt };
}

/** The parts of T3's row the worker reads. */
export interface ClockRow {
  readonly id: string;
  readonly enabled: boolean;
  readonly schedule: { readonly type: string; readonly timeOfDay?: string; readonly weekdays?: ReadonlyArray<number> | null; readonly everyMs?: number; readonly runAt?: string };
  readonly runCount: number;
  readonly lastRunAt: string | null;
  readonly nextRunAt: string | null;
}

export type ClockAction =
  /** Give the row this server fixed_time (DST moved the user's time on the server's clock). */
  | { readonly type: "retime"; readonly id: string; readonly schedule: { readonly type: "daily"; readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> } }
  /**
   * Run it now with T3's Run now, once: its occurrence at `dueAt` has no server time (`clockRunAt`),
   * and the row (after any re-time listed before this) won't fire before the next one.
   */
  | { readonly type: "run"; readonly id: string; readonly dueAt: string }
  /** Give an earlier build's once row (an interval) T3's one-time schedule at its instant. */
  | { readonly type: "once"; readonly id: string; readonly schedule: { readonly type: "once"; readonly runAt: string } }
  /** Record that a once routine ran, or that its time passed; `disable`: an earlier build's interval row, so it never repeats. */
  | { readonly type: "finish"; readonly id: string; readonly state: "done" | "missed"; readonly disable: boolean }
  /** Drop the record: its routine is gone, or someone else changed its schedule (theirs wins). */
  | { readonly type: "forget"; readonly id: string };

/** A run this close before a once routine's time is its run (T3 may start it a moment early). */
export const ONCE_DRIFT_MS = 60_000;

const sameDays = (a: ReadonlyArray<number> | null | undefined, b: ReadonlyArray<number> | null | undefined) => {
  const norm = (days: ReadonlyArray<number> | null | undefined) => {
    const set = [...new Set(days ?? [])].toSorted((x, y) => x - y);
    return set.length === 0 || set.length === 7 ? "daily" : set.join(",");
  };
  return norm(a) === norm(b);
};
const sameTime = (a: string | undefined, b: string) => {
  const parse = (value: string) => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
  };
  return a !== undefined && parse(a) === parse(b);
};

/**
 * The occurrence the launcher runs on this look, or null: one with no server time (`clockRunAt`
 * just before it) that came at most `CLOCK_RUN_GRACE_MS` ago, on an enabled row the record was
 * saved before, that hasn't run for it (on time, or an hour early at the first reading), and
 * whose schedule after this look (`after`) fires next at the routine's next occurrence: so T3
 * never runs it a second time that day.
 */
function clockRunDue(
  entry: RoutineClockEntry,
  row: ClockRow,
  after: { readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> | null },
  options: { readonly serverZone: string; readonly nowMs: number },
): number | null {
  if (!row.enabled || entry.when.kind !== "daily") return null;
  const due = previousOccurrence(entry.when, entry.timeZone, options.nowMs);
  if (due === null || options.nowMs - due > CLOCK_RUN_GRACE_MS || serverCanName(due, options.serverZone)) return null;
  const savedMs = Date.parse(entry.savedAt);
  if (!(savedMs < due)) return null;
  const lastMs = row.lastRunAt === null ? null : Date.parse(row.lastRunAt);
  if (lastMs !== null && Number.isFinite(lastMs)) {
    if (lastMs >= due - ONCE_DRIFT_MS) return null;
    // The first reading of the same server time: T3 fired the row an hour early for it.
    const server = wallParts(due, options.serverZone);
    const early = wallInstant(server.year, server.month, server.day, server.hour, server.minute, options.serverZone);
    if (Math.abs(lastMs - early) <= ONCE_DRIFT_MS) return null;
  }
  return landsOn(after, entry.when, entry.timeZone, options.serverZone, options.nowMs) ? due : null;
}

/** What the launcher's worker does for each record, given T3's rows now (one look). */
export function clockActions(
  entries: Readonly<Record<string, RoutineClockEntry>>,
  rows: ReadonlyArray<ClockRow>,
  options: { readonly serverZone: string; readonly nowMs: number },
): ReadonlyArray<ClockAction> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const actions: Array<ClockAction> = [];
  for (const [id, entry] of Object.entries(entries)) {
    const row = byId.get(id);
    const { when } = entry;
    if (row === undefined) {
      // The server removes a one-time task once its turn completed (T3 #37991, server 0.1.15): a
      // once row gone at or after its time ran, and its record stays as the card's memory. Gone
      // before its time, someone deleted it (the app's own Delete drops the record itself).
      const atMs = when.kind === "once" ? onceInstant(when.at, entry.timeZone) : null;
      if (atMs === null) actions.push({ type: "forget", id });
      else if (entry.state === "pending" && options.nowMs >= atMs - ONCE_DRIFT_MS) actions.push({ type: "finish", id, state: "done", disable: false });
      else if (entry.state === "pending") actions.push({ type: "forget", id });
      continue;
    }
    if (when.kind === "daily") {
      if (row.schedule.type !== "daily") {
        actions.push({ type: "forget", id });
        continue;
      }
      const wrote = entry.wrote !== null && "timeOfDay" in entry.wrote ? entry.wrote : null;
      // Changed elsewhere (not what this record wrote): theirs wins.
      if (wrote !== null && !(sameTime(row.schedule.timeOfDay, wrote.timeOfDay) && sameDays(row.schedule.weekdays, wrote.weekdays))) {
        actions.push({ type: "forget", id });
        continue;
      }
      const current = { timeOfDay: row.schedule.timeOfDay ?? "", weekdays: row.schedule.weekdays ?? null };
      const isCurrent = (schedule: { readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> | null }) => sameTime(row.schedule.timeOfDay, schedule.timeOfDay) && sameDays(row.schedule.weekdays, schedule.weekdays);
      let after: { readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> | null } = current;
      if (clockRunAt(entry, options.serverZone, options.nowMs) !== null) {
        // The next occurrence has no server time: the row skips to the one after it now (T3 would
        // otherwise fire that day at the wrong reading), and the launcher runs it at its instant.
        const skip = safeServerSchedule(when, entry.timeZone, options.serverZone, options.nowMs);
        if (skip !== null && !isCurrent(skip.schedule)) {
          actions.push({ type: "retime", id, schedule: skip.schedule });
          after = skip.schedule;
        }
      } else {
        const desired = serverScheduleFor(when, entry.timeZone, options.serverZone, options.nowMs);
        // T3 recomputes the next run from now: re-time only once that is the routine's own next
        // occurrence. On a DST change day it isn't until the new server time has passed today (else
        // the routine would run twice: at the old time, then at the new one the same day).
        if (desired !== null && !isCurrent(desired) && landsOn(desired, when, entry.timeZone, options.serverZone, options.nowMs)) {
          actions.push({ type: "retime", id, schedule: desired });
          after = desired;
        }
      }
      const due = clockRunDue(entry, row, after, options);
      if (due !== null) actions.push({ type: "run", id, dueAt: isoAt(due) });
      continue;
    }
    if (when.kind !== "once") continue;
    const atMs = onceInstant(when.at, entry.timeZone);
    if (atMs === null) continue;
    // An earlier build kept a once routine as an interval (`legacy`): moved to T3's own once while it
    // is ahead, paused once it ran or its time passed, so it never repeats.
    const legacy = row.schedule.type === "interval";
    if (!legacy && row.schedule.type !== "once") {
      actions.push({ type: "forget", id });
      continue;
    }
    if (entry.state !== "pending") {
      if (legacy && row.enabled) actions.push({ type: "finish", id, state: entry.state ?? "done", disable: true });
      continue;
    }
    // It ran at its time (a Run now before it is no "done": the reminder still comes).
    const lastMs = row.lastRunAt === null ? null : Date.parse(row.lastRunAt);
    if (row.runCount > entry.baseRunCount && lastMs !== null && Number.isFinite(lastMs) && lastMs >= atMs - ONCE_DRIFT_MS) {
      actions.push({ type: "finish", id, state: "done", disable: legacy && row.enabled });
      continue;
    }
    const ahead = onceSchedule(atMs, options.nowMs);
    if (legacy && row.enabled && ahead !== null) actions.push({ type: "once", id, schedule: ahead });
    // Paused past its time (T3 won't run or resume it), or an interval row whose time went by unrun.
    else if (options.nowMs > atMs && (!row.enabled || legacy)) actions.push({ type: "finish", id, state: "missed", disable: legacy && row.enabled });
  }
  return actions;
}
