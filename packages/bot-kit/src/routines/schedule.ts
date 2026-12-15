/**
 * Routine schedules in words, and the clock they run on.
 *
 * T3 runs a fixed-time routine on the SERVER's local wall clock (ScheduledTaskService uses
 * `DateTime.withCurrentZoneLocal`), and no RPC says which zone that is. Every fixed-time routine
 * carries the evidence, though: its `timeOfDay` is server wall time and its `nextRunAt` is the UTC
 * instant T3 computed from it, so their difference is the server's UTC offset at that instant
 * (modulo a day: `serverOffsetAt` settles UTC+13/−11-style pairs). `routineClock` compares that
 * with the browser's offset at the same occurrence: same → "your time", else the server's offset,
 * and with no fixed-time routine yet it says it is assuming yours. Once a save shows the server's
 * clock differs, `clockMismatch` offers the schedule that runs at the time you meant. A server's
 * future DST changes can't be read from one next run; each routine's own next run gives its own.
 */
import type { RoutineSchedule, RoutineView } from "@open-bots/t3-adapter/types";

import { scheduleClock, scheduleDays, scheduleEvery } from "../chat/schedule.ts";

import { appLocale } from "../locale/index.ts";
export interface ScheduleText {
  /** "Weekdays", "Fridays", "Every 2 hours", "When something happens". */
  readonly when: string;
  /** "7:30 AM" for fixed-time routines (the server's wall clock), else null. */
  readonly time: string | null;
  /** The pane's line (mockup): "Weekdays · 7:30 AM", "Every 2 hours". */
  readonly line: string;
  /** A sentence: "Weekdays at 7:30 AM". */
  readonly sentence: string;
}

const CUSTOM: ScheduleText = { when: "Custom schedule", time: null, line: "Custom schedule", sentence: "A schedule this version can't show" };

export function scheduleText(schedule: RoutineSchedule, locale?: string): ScheduleText {
  switch (schedule.type) {
    case "daily": {
      const when = scheduleDays(schedule.weekdays);
      const time = scheduleClock(schedule.timeOfDay, locale);
      if (time === null) return { when, time: null, line: when, sentence: when };
      return { when, time, line: `${when} · ${time}`, sentence: `${when} at ${time}` };
    }
    case "interval": {
      const when = scheduleEvery(schedule.everyMs);
      return { when, time: null, line: when, sentence: when };
    }
    case "webhook":
      return { when: "When something happens", time: null, line: "When something happens", sentence: "When something happens" };
    case "once": {
      // A row with no record of its own: its instant on this viewer's clock.
      const atMs = Date.parse(schedule.runAt);
      if (!Number.isFinite(atMs)) return CUSTOM;
      const day = new Intl.DateTimeFormat(locale ?? "en-US", { weekday: "short", month: "short", day: "numeric" }).format(atMs);
      const time = new Intl.DateTimeFormat(locale ?? "en-US", { hour: "numeric", minute: "2-digit" }).format(atMs);
      return { when: "Once", time, line: `Once · ${day}, ${time}`, sentence: `Once, on ${day} at ${time}` };
    }
    default:
      return CUSTOM;
  }
}

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

/** Minutes east of UTC that `timeZone` is at `epochMs` (DST-correct, from Intl's wall time). */
export function zoneOffsetMinutes(epochMs: number, timeZone: string): number {
  let format = offsetFormatters.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    offsetFormatters.set(timeZone, format);
  }
  const parts = format.formatToParts(epochMs);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return Math.round((wall - Math.floor(epochMs / 1000) * 1000) / 60_000);
}

/** "UTC", "UTC+2", "UTC−7", "UTC+5:30" (a real minus sign). */
export function formatUtcOffset(minutes: number): string {
  if (minutes === 0) return "UTC";
  const sign = minutes > 0 ? "+" : "−";
  const abs = Math.abs(minutes);
  const hours = Math.floor(abs / 60);
  const rest = abs % 60;
  return `UTC${sign}${hours}${rest === 0 ? "" : `:${String(rest).padStart(2, "0")}`}`;
}

const TIME_OF_DAY = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const DAY_MS = 86_400_000;

const MIN_OFFSET = -12 * 60;
const MAX_OFFSET = 14 * 60;
const mod = (value: number, by: number) => ((value % by) + by) % by;

export interface ServerOffset {
  /** Minutes east of UTC at `atMs`. */
  readonly offsetMinutes: number;
  /** The routine's next run, the instant the offset holds at. */
  readonly atMs: number;
  /**
   * Another offset reads the same and nothing tells them apart (UTC+13 vs UTC−11, UTC+14 vs
   * UTC−10, UTC+12 vs UTC−12: a wall time only fixes the offset modulo a day).
   */
  readonly alternative: number | null;
}

/**
 * The server's UTC offset at a fixed-time routine's next run: its wall-clock `timeOfDay` minus
 * the UTC time of `nextRunAt`. That fixes the offset modulo 24 h, and real offsets span 26 h
 * (UTC−12…UTC+14), so three pairs read alike. The routine's weekdays pick between them (T3 ran
 * the day check on the server's date), else the one nearer this browser's offset wins and the
 * other is kept as `alternative`. Null for other schedules or no next run.
 */
export function serverOffsetAt(routine: Pick<RoutineView, "schedule" | "nextRunAt">, options: { readonly timeZone?: string } = {}): ServerOffset | null {
  if (routine.schedule.type !== "daily" || !routine.nextRunAt) return null;
  const match = TIME_OF_DAY.exec(routine.schedule.timeOfDay.trim());
  const atMs = Date.parse(routine.nextRunAt);
  if (!match || !Number.isFinite(atMs)) return null;
  const wall = Number(match[1]) * 60 + Number(match[2]);
  const base = mod(wall - Math.floor(mod(atMs, DAY_MS) / 60_000), 24 * 60);
  let candidates = [base, base - 24 * 60].filter((offset) => offset >= MIN_OFFSET && offset <= MAX_OFFSET);
  const days = routine.schedule.weekdays;
  if (candidates.length > 1 && days && days.length > 0 && days.length < 7) {
    // The server's weekday at the run under each reading (0 = Sunday; 1970-01-01 was a Thursday).
    const fits = candidates.filter((offset) => days.includes(mod(Math.floor((atMs + offset * 60_000) / DAY_MS) + 4, 7)));
    if (fits.length > 0) candidates = fits;
  }
  const browser = options.timeZone ? zoneOffsetMinutes(atMs, options.timeZone) : 0;
  const [best, other] = candidates.toSorted((a, b) => Math.abs(a - browser) - Math.abs(b - browser));
  return { offsetMinutes: best!, atMs, alternative: other === undefined || best === browser ? null : other };
}

export interface RoutineClock {
  /** local: the server runs on this browser's zone. server: it doesn't. assumed: nothing shows it yet. */
  readonly basis: "local" | "server" | "assumed";
  /** The server's offset (minutes east of UTC) as known or assumed. */
  readonly offsetMinutes: number;
  /** Short zone label for a time: "PDT", "UTC", "UTC−7". */
  readonly label: string;
  /** One sentence for the form and tooltips. */
  readonly note: string;
}

function shortZoneName(epochMs: number, timeZone: string, locale?: string): string {
  try {
    const name = new Intl.DateTimeFormat(locale ?? "en-US", { timeZone, timeZoneName: "short" }).formatToParts(epochMs).find((part) => part.type === "timeZoneName")?.value;
    return name && !/^GMT[+-]/.test(name) ? (name === "GMT" ? "UTC" : name) : formatUtcOffset(zoneOffsetMinutes(epochMs, timeZone));
  } catch {
    return formatUtcOffset(zoneOffsetMinutes(epochMs, timeZone));
  }
}

/**
 * Which clock this server's routines run on, from the soonest fixed-time routine with a next run
 * (any routine on the server: they all share its clock).
 */
export function routineClock(
  routines: ReadonlyArray<Pick<RoutineView, "schedule" | "nextRunAt"> & { readonly enabled?: boolean }>,
  options: { readonly timeZone: string; readonly nowMs: number; readonly locale?: string },
): RoutineClock {
  const evidence = routines
    .map((routine) => serverOffsetAt(routine, options))
    .filter((value): value is ServerOffset => value !== null)
    .toSorted((a, b) => a.atMs - b.atMs)[0];
  if (!evidence) {
    const label = shortZoneName(options.nowMs, options.timeZone, options.locale);
    // Only a daily routine with a next run shows the server's clock: say which one is missing
    // (a saved routine that is paused is not "until a routine is saved", RC-18), and call them
    // paused only when they are (an enabled one may have no next run yet).
    const daily = routines.filter((routine) => routine.schedule.type === "daily");
    const reason =
      daily.length === 0
        ? "Until a daily routine is saved"
        : daily.every((routine) => routine.enabled === false)
          ? "While every daily routine is paused"
          : "While no daily routine has a next run";
    return {
      basis: "assumed",
      offsetMinutes: zoneOffsetMinutes(options.nowMs, options.timeZone),
      label,
      note: `Runs on the server's clock. ${reason}, this assumes the server shares your time zone (${label}).`,
    };
  }
  // Both offsets at the same occurrence, so DST on either side is compared like for like.
  const browser = zoneOffsetMinutes(evidence.atMs, options.timeZone);
  if (browser === evidence.offsetMinutes) {
    const label = shortZoneName(evidence.atMs, options.timeZone, options.locale);
    const zone = label === options.timeZone ? label : `${options.timeZone} (${label})`;
    return { basis: "local", offsetMinutes: browser, label, note: `Times are ${zone}, the same clock as the server's.` };
  }
  const label = formatUtcOffset(evidence.offsetMinutes);
  const or = evidence.alternative === null ? "" : `; ${formatUtcOffset(evidence.alternative)} reads the same`;
  return {
    basis: "server",
    offsetMinutes: evidence.offsetMinutes,
    label,
    note: `Times are on the server's clock (${label}${or}), ${hoursApart(evidence.offsetMinutes - browser)} yours.`,
  };
}

function hoursApart(diff: number): string {
  const abs = Math.abs(diff);
  const hours = abs % 60 === 0 ? `${abs / 60}h` : `${Math.floor(abs / 60)}h ${abs % 60}m`;
  return `${hours} ${diff > 0 ? "ahead of" : "behind"}`;
}

/** A server wall time's next occurrence after `nowMs`, as an instant, given the server's offset. */
function nextInstantOf(wallMinutes: number, offsetMinutes: number, nowMs: number): number {
  let instant = Math.floor(nowMs / DAY_MS) * DAY_MS + (wallMinutes - offsetMinutes) * 60_000;
  while (instant <= nowMs) instant += DAY_MS;
  while (instant - DAY_MS > nowMs) instant -= DAY_MS;
  return instant;
}

/**
 * "7:30 AM" on the server's clock → the same instant on this browser's clock ("4:30 PM"), at its
 * next occurrence (so this browser's DST is the one in force then, not now).
 */
export function localTimeOf(timeOfDay: string, clock: Pick<RoutineClock, "offsetMinutes">, options: { readonly timeZone: string; readonly nowMs: number; readonly locale?: string }): string | null {
  const match = TIME_OF_DAY.exec(timeOfDay.trim());
  if (!match) return null;
  const instant = nextInstantOf(Number(match[1]) * 60 + Number(match[2]), clock.offsetMinutes, options.nowMs);
  return new Intl.DateTimeFormat(options.locale ?? appLocale(), { hour: "numeric", minute: "2-digit", timeZone: options.timeZone }).format(instant);
}

/**
 * The zone label for one routine's time: the server's offset at THAT routine's next run (a server
 * with DST shows each routine's own), else the clock's.
 */
export function routineZoneLabel(routine: Pick<RoutineView, "schedule" | "nextRunAt">, clock: Pick<RoutineClock, "label">, options: { readonly timeZone: string }): string {
  const own = serverOffsetAt(routine, options);
  return own ? formatUtcOffset(own.offsetMinutes) : clock.label;
}

/**
 * What routine chips record as each routine's zone (QA-017): with the server's clock known to
 * differ (`routineClock` basis "server"), the label at that routine's own next run, else the
 * clock's; null when the clocks match; nothing while no routine shows the clock ("assumed"):
 * `serverZone` then stays undefined and `zones` empty.
 */
export function routineZones(
  routines: ReadonlyArray<Pick<RoutineView, "id" | "schedule" | "nextRunAt">>,
  options: { readonly timeZone: string; readonly nowMs: number },
): { readonly serverZone: string | null | undefined; readonly zones: ReadonlyMap<string, string | null> } {
  const clock = routineClock(routines, options);
  if (clock.basis === "assumed") return { serverZone: undefined, zones: new Map() };
  if (clock.basis === "local") return { serverZone: null, zones: new Map(routines.map((routine) => [routine.id, null] as const)) };
  return { serverZone: clock.label, zones: new Map(routines.map((routine) => [routine.id, routineZoneLabel(routine, clock, options)] as const)) };
}

/** The next day this zone's offset changes (daylight saving), within a year, else null. */
export function nextOffsetChange(timeZone: string, fromMs: number): number | null {
  const now = zoneOffsetMinutes(fromMs, timeZone);
  for (let day = 1; day <= 366; day += 1) {
    if (zoneOffsetMinutes(fromMs + day * DAY_MS, timeZone) !== now) return fromMs + day * DAY_MS;
  }
  return null;
}

export interface ClockMismatch {
  /** The server's clock at the routine's next run ("UTC", "UTC+13"). */
  readonly serverLabel: string;
  /** The saved time, meant on your clock ("7:30 AM"). */
  readonly meant: string;
  /** When it will run, on your clock ("12:30 AM"). */
  readonly runs: string;
  /** The schedule that runs at `meant` on your clock: the server's wall time, days moved across midnight. */
  readonly shifted: { readonly type: "daily"; readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> };
  /** `shifted`'s time on the server's clock ("2:30 PM"). */
  readonly shiftedServerTime: string;
  /** Your clock's next DST change ("Nov 1"): the server's may not change with it. Null within a year. */
  readonly yourClockChanges: string | null;
  /** The server's offset could also be this one (see `serverOffsetAt`). */
  readonly alternativeLabel: string | null;
}

/**
 * After saving a fixed-time routine whose time was meant on this browser's clock (the zone was
 * assumed, or matched): does the server's clock, as the saved routine's next run shows it, differ
 * at that run? Then the schedule that would run at the meant time. Null when they agree, or when
 * nothing shows it (paused routines have no next run).
 */
export function clockMismatch(saved: Pick<RoutineView, "schedule" | "nextRunAt">, options: { readonly timeZone: string; readonly nowMs: number; readonly locale?: string }): ClockMismatch | null {
  const server = serverOffsetAt(saved, options);
  if (server === null || saved.schedule.type !== "daily") return null;
  const browser = zoneOffsetMinutes(server.atMs, options.timeZone);
  if (server.offsetMinutes === browser) return null;
  const match = TIME_OF_DAY.exec(saved.schedule.timeOfDay.trim())!;
  const meantMinutes = Number(match[1]) * 60 + Number(match[2]);
  const wall = meantMinutes - browser + server.offsetMinutes;
  const dayShift = Math.floor(wall / (24 * 60));
  const minutes = mod(wall, 24 * 60);
  const timeOfDay = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const days = saved.schedule.weekdays;
  const shifted =
    days && days.length > 0 && days.length < 7
      ? { type: "daily" as const, timeOfDay, weekdays: [...new Set(days.map((day) => mod(day + dayShift, 7)))].toSorted((a, b) => a - b) }
      : { type: "daily" as const, timeOfDay };
  const clockText = (atMs: number, timeZone: string) => new Intl.DateTimeFormat(options.locale ?? appLocale(), { hour: "numeric", minute: "2-digit", timeZone }).format(atMs);
  const change = nextOffsetChange(options.timeZone, options.nowMs);
  return {
    serverLabel: formatUtcOffset(server.offsetMinutes),
    meant: scheduleClock(saved.schedule.timeOfDay, options.locale) ?? saved.schedule.timeOfDay,
    runs: clockText(server.atMs, options.timeZone),
    shifted,
    shiftedServerTime: scheduleClock(timeOfDay, options.locale) ?? timeOfDay,
    yourClockChanges: change === null ? null : new Intl.DateTimeFormat(options.locale ?? appLocale(), { month: "short", day: "numeric", timeZone: options.timeZone }).format(change),
    alternativeLabel: server.alternative === null ? null : formatUtcOffset(server.alternative),
  };
}
