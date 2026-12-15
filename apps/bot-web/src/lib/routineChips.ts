/**
 * The chat's "Created routine" chip on the owner's clock (the launcher's record, `~/lib/routineClock`).
 * T3 keeps a fixed-time routine on the server's wall clock (12:30 for 8:30 AM New York on a UTC
 * server), so a chip drawn from T3's row, or from a snapshot this browser took of it, said the
 * server's time after a reload or on another device. The routine form records its chip with
 * `ownChipSchedule`, and the chat redraws every chip whose routine has a record with
 * `chipsOnOwnClock`: the same helper both ways. Pure.
 */
import { onceInstant, type RoutineClockEntry, type RoutineWhen } from "@open-bots/bot-kit/routines";

/** A routine's schedule as its chip shows it (a once routine at its wall time), and its zone when it isn't the viewer's. */
export function ownChipSchedule(when: RoutineWhen, zone: string, viewerZone: string): { readonly schedule: unknown; readonly zone: string | null } {
  const schedule =
    when.kind === "daily"
      ? { type: "daily", timeOfDay: when.time, weekdays: when.weekdays }
      : when.kind === "every"
        ? { type: "interval", everyMs: when.minutes * 60_000 }
        : { type: "once", at: when.at };
  return { schedule, zone: zone === viewerZone || when.kind === "every" ? null : zone };
}

const minutesOf = (value: unknown): number => {
  const match = typeof value === "string" ? /^(\d{1,2}):(\d{2})$/.exec(value.trim()) : null;
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
};
const daysOf = (days: unknown): string => {
  const set = [...new Set(Array.isArray(days) ? (days as Array<number>) : [])].toSorted((a, b) => a - b);
  return set.length === 0 || set.length === 7 ? "daily" : set.join(",");
};

/**
 * Whether `schedule` (a T3 row's or a chip snapshot's) is the record's routine as it was saved:
 * what the record wrote into T3 (the server's clock), or the record's own wall time. A routine
 * edited outside the record since (its snapshot older) keeps the chip it had (QA-016).
 */
function isRecorded(schedule: unknown, entry: RoutineClockEntry): boolean {
  if (!schedule || typeof schedule !== "object") return false;
  const row = schedule as { readonly type?: unknown; readonly timeOfDay?: unknown; readonly weekdays?: unknown; readonly everyMs?: unknown; readonly at?: unknown; readonly runAt?: unknown };
  const { when, wrote } = entry;
  if (when.kind === "daily") {
    if (row.type !== "daily" && row.type !== "fixed_time") return false;
    const time = minutesOf(row.timeOfDay);
    const days = daysOf(row.weekdays);
    const server = wrote !== null && "timeOfDay" in wrote && minutesOf(wrote.timeOfDay) === time && daysOf(wrote.weekdays) === days;
    return server || (minutesOf(when.time) === time && daysOf(when.weekdays) === days);
  }
  if (when.kind === "once") {
    // A chip's own snapshot (`at`), T3's row (`runAt`), or an earlier build's interval row.
    if (row.type === "once") return row.at === when.at || (typeof row.runAt === "string" && Date.parse(row.runAt) === onceInstant(when.at, entry.timeZone));
    return row.type === "interval" && wrote !== null && "everyMs" in wrote && row.everyMs === wrote.everyMs;
  }
  return false;
}

/**
 * The chips' routines with each recorded one on its own clock (`ownChipSchedule`): its wall time
 * and, when it isn't the viewer's, its zone. The same array when nothing changes.
 */
export function chipsOnOwnClock<R extends { readonly id: string; readonly schedule: unknown; readonly zone?: string | null | undefined }>(
  routines: ReadonlyArray<R>,
  entries: Readonly<Record<string, RoutineClockEntry>> | null,
  viewerZone: string,
): ReadonlyArray<R> {
  if (entries === null) return routines;
  let changed = false;
  const next = routines.map((routine) => {
    const entry = Object.hasOwn(entries, routine.id) ? entries[routine.id] : undefined;
    if (entry === undefined || !isRecorded(routine.schedule, entry)) return routine;
    changed = true;
    return { ...routine, ...ownChipSchedule(entry.when, entry.timeZone, viewerZone) };
  });
  return changed ? next : routines;
}

/**
 * A paused routine whose server row is not what its record wrote into it: an edit that wrote the
 * row (paused, `saveRoutine`'s first step) and was cut before the record took the new time, so the
 * row and the dialog show the older one (qa-4 K-3). Its row says so (`MarkerOptions.editUnfinished`).
 * Only where the record says what it wrote (a daily time, an interval) or names an instant (a once
 * reminder); an older record that doesn't is never called unfinished.
 */
export function editUnfinished(routine: { readonly enabled: boolean; readonly schedule: unknown }, entry: RoutineClockEntry | null): boolean {
  if (routine.enabled || entry === null || entry.state === "done" || entry.state === "missed") return false;
  const row = (routine.schedule ?? {}) as { readonly type?: unknown; readonly timeOfDay?: unknown; readonly weekdays?: unknown; readonly everyMs?: unknown; readonly runAt?: unknown };
  const { when, wrote } = entry;
  if (when.kind === "daily") {
    if (wrote === null || !("timeOfDay" in wrote)) return false;
    return !((row.type === "daily" || row.type === "fixed_time") && minutesOf(row.timeOfDay) === minutesOf(wrote.timeOfDay) && daysOf(row.weekdays) === daysOf(wrote.weekdays));
  }
  if (when.kind === "every") {
    if (wrote === null || !("everyMs" in wrote)) return false;
    return !(row.type === "interval" && row.everyMs === wrote.everyMs);
  }
  if (row.type !== "once" || typeof row.runAt !== "string") return false;
  return Date.parse(row.runAt) !== onceInstant(when.at, entry.timeZone);
}
