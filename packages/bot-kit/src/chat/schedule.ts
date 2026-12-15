/**
 * Human text for a T3 routine schedule, as an agent's `schedule_task` input or a RoutineView
 * carries it: "Fridays at 5:00 PM", "Weekdays at 7:30 AM", "Every 2 hours". Pure.
 * T3 weekdays are 0 (Sunday) … 6 (Saturday). The pieces (`scheduleDays`, `scheduleClock`,
 * `scheduleEvery`) are shared with `@open-bots/bot-kit/routines` (details pane: "Weekdays · 7:30 AM").
 */

import { appLocale } from "../locale/index.ts";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** "7:30 AM" for a 24-hour "HH:MM" wall-clock time (no zone conversion), or null when malformed. */
export function scheduleClock(timeOfDay: string, locale?: string): string | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(timeOfDay);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return new Intl.DateTimeFormat(locale ?? appLocale(), { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(Date.UTC(2026, 0, 1, hours, minutes));
}

/** "Every day", "Weekdays", "Weekends", "Fridays", "Mon, Wed, Fri". Empty or all seven = every day. */
export function scheduleDays(weekdays: ReadonlyArray<number> | null | undefined): string {
  const set = [...new Set((weekdays ?? []).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort();
  if (set.length === 0 || set.length === 7) return "Every day";
  if (set.join() === "1,2,3,4,5") return "Weekdays";
  if (set.join() === "0,6") return "Weekends";
  if (set.length === 1) return `${DAY_NAMES[set[0]!]}s`;
  return set.map((day) => DAY_NAMES[day]!.slice(0, 3)).join(", ");
}

/** "Every 15 minutes", "Every hour", "Every 2 days". */
export function scheduleEvery(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return minutes === 1 ? "Every minute" : `Every ${minutes} minutes`;
  if (minutes % 60 !== 0 && minutes < 24 * 60) return `Every ${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "Every hour" : `Every ${hours} hours`;
  if (hours % 24 !== 0) return `Every ${hours} hours`;
  const daysCount = Math.round(hours / 24);
  return daysCount === 1 ? "Every day" : `Every ${daysCount} days`;
}

/** Schedule text, or null when the shape is unknown. Accepts T3's wire shape or our RoutineSchedule. */
export function describeSchedule(schedule: unknown, locale?: string): string | null {
  if (!schedule || typeof schedule !== "object") return null;
  const record = schedule as Record<string, unknown>;
  switch (record.type) {
    case "fixed_time":
    case "daily": {
      const time = typeof record.timeOfDay === "string" ? scheduleClock(record.timeOfDay, locale) : null;
      if (time === null) return null;
      return `${scheduleDays(Array.isArray(record.weekdays) ? (record.weekdays as number[]) : null)} at ${time}`;
    }
    case "interval":
      return typeof record.everyMs === "number" && record.everyMs > 0 ? scheduleEvery(record.everyMs) : null;
    case "webhook":
      return "When something happens";
    case "once": {
      // A once routine on its own clock (routines/clock.ts): its wall time as written; T3's row (`runAt`) on this viewer's clock.
      if (typeof record.runAt === "string" && record.at === undefined) {
        const atMs = Date.parse(record.runAt);
        if (!Number.isFinite(atMs)) return null;
        const runDay = new Intl.DateTimeFormat(locale ?? appLocale(), { weekday: "short", month: "short", day: "numeric" }).format(atMs);
        return `Once, on ${runDay} at ${new Intl.DateTimeFormat(locale ?? appLocale(), { hour: "numeric", minute: "2-digit" }).format(atMs)}`;
      }
      const at = typeof record.at === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(record.at) : null;
      if (!at) return null;
      const day = new Intl.DateTimeFormat(locale ?? appLocale(), { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(Date.UTC(Number(at[1]), Number(at[2]) - 1, Number(at[3])));
      return `Once, on ${day} at ${scheduleClock(`${at[4]}:${at[5]}`, locale) ?? `${at[4]}:${at[5]}`}`;
    }
    default:
      return null;
  }
}

/**
 * The zone a fixed-time schedule's time is read in, when the server's clock differs from this
 * browser's ("4:00 PM UTC", QA-017): bot-kit routines `routineClock(...).label` when its basis is
 * "server", else null (same clock, or not known yet).
 */
export function withScheduleZone(text: string | null, schedule: unknown, zone: string | null | undefined): string | null {
  if (text === null || !zone) return text;
  const type = schedule && typeof schedule === "object" ? (schedule as { type?: unknown }).type : null;
  return type === "daily" || type === "fixed_time" || type === "once" ? `${text} ${zone}` : text;
}
