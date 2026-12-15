/**
 * Time formatting for the chat feed. Pure; the locale is passed in so tests and every surface
 * agree.
 */

import { appLocale } from "../locale/index.ts";

/**
 * T3's `formatDuration` (packages/shared/src/orchestrationTiming.ts), ported so bot-kit stays
 * free of T3 imports: "4.2s", "48s", "1m 12s", "1h 3m".
 */
export function formatDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) return "0ms";
  if (durationMs < 1_000) return `${Math.max(1, Math.round(durationMs))}ms`;
  if (durationMs < 10_000) {
    const tenths = Math.round(durationMs / 100) / 10;
    return tenths >= 10 ? "10s" : `${tenths.toFixed(1)}s`;
  }
  if (durationMs < 60_000) return `${Math.round(durationMs / 1_000)}s`;
  const totalSeconds = Math.round(durationMs / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0) parts.push(`${seconds}s`);
  return parts.join(" ");
}

/** The live "working" timer (mockup `.pending time`): whole seconds under a minute, then `formatDuration`. */
export function formatWorkingTimer(elapsedMs: number): string {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return "0s";
  if (elapsedMs < 60_000) return `${Math.floor(elapsedMs / 1_000)}s`;
  return formatDuration(Math.floor(elapsedMs / 1_000) * 1_000);
}

const pad = (value: number, width = 2) => String(value).padStart(width, "0");

/**
 * An instant (epoch ms) as ISO 8601 in UTC ("2026-10-14T14:30:00.000Z"), the same string as
 * `Date#toISOString` for years 0–9999. Integer arithmetic (Hinnant's civil-from-days), so pure
 * code needs no Date object and no clock.
 */
export function isoAt(epochMs: number): string {
  const whole = Math.floor(epochMs);
  const days = Math.floor(whole / 86_400_000);
  const inDay = whole - days * 86_400_000;
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor((doe - Math.floor(doe / 1_460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  const hours = Math.floor(inDay / 3_600_000);
  const minutes = Math.floor((inDay % 3_600_000) / 60_000);
  const seconds = Math.floor((inDay % 60_000) / 1_000);
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}T${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(inDay % 1_000, 3)}Z`;
}

export const epochOf = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : null;
};

/** Intl formatters are costly to build; one per (kind, locale, time zone) for the session. */
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(kind: string, locale: string | undefined, timeZone: string | undefined, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${kind}|${locale ?? ""}|${timeZone ?? ""}`;
  let value = formatters.get(key);
  if (value === undefined) {
    value = new Intl.DateTimeFormat(locale ?? appLocale(), { ...options, ...(timeZone ? { timeZone } : {}) });
    formatters.set(key, value);
  }
  return value;
}

/**
 * Results by key, dropped wholesale past a size (the feed derives every row's clock and day on
 * every streamed update: Intl formatting is most of the deriver's time without this).
 */
function memo<V>(limit: number) {
  let entries = new Map<string, V>();
  return (key: string, make: () => V): V => {
    const known = entries.get(key);
    if (known !== undefined) return known;
    const value = make();
    if (entries.size >= limit) entries = new Map();
    entries.set(key, value);
    return value;
  };
}
const clocks = memo<string | null>(4_000);
const days = memo<string>(4_000);

/** "7:42 AM" in the given locale and time zone. */
export function formatClock(iso: string | null | undefined, locale?: string, timeZone?: string): string | null {
  if (!iso) return null;
  return clocks(`${locale ?? ""}|${timeZone ?? ""}|${iso}`, () => {
    const epoch = epochOf(iso);
    return epoch === null ? null : formatter("clock", locale, timeZone, { hour: "numeric", minute: "2-digit" }).format(epoch);
  });
}

/** When a limit resets: "Thu 9:00 AM" within the week ahead, "Oct 30" beyond it; null without a time. */
export function formatResetTime(iso: string | null | undefined, now: number, locale?: string, timeZone?: string): string | null {
  const epoch = epochOf(iso);
  if (epoch === null) return null;
  return epoch - now < 6 * 86_400_000
    ? formatter("reset-soon", locale, timeZone, { weekday: "short", hour: "numeric", minute: "2-digit" }).format(epoch)
    : formatter("reset-later", locale, timeZone, { month: "short", day: "numeric" }).format(epoch);
}

/** Calendar day key (YYYY-MM-DD) in a time zone, for day captions. */
export function dayKey(epoch: number, timeZone?: string): string {
  // Time zone offsets are whole minutes: one minute is always one calendar day.
  return days(`${timeZone ?? ""}|${Math.floor(epoch / 60_000)}`, () => {
    const parts = formatter("day", "en-CA", timeZone, { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(epoch);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  });
}

/** The calendar day before a day key (`2026-03-09` → `2026-03-08`): by the calendar, never 24 hours back. */
export function previousDayKey(day: string): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return dayKey(Date.UTC(year, month - 1, date - 1), "UTC");
}

/** "Today", "Yesterday", "Monday" (this week) or "Oct 12" / "Oct 12, 2025". */
export function dayCaption(epoch: number, now: number, locale?: string, timeZone?: string): string {
  const day = dayKey(epoch, timeZone);
  const today = dayKey(now, timeZone);
  if (day === today) return "Today";
  // The day before by the calendar: just after midnight following a 23-hour day (DST starts), 24 hours back is two days back.
  if (day === previousDayKey(today)) return "Yesterday";
  if (now - epoch < 6 * 86_400_000 && epoch < now) return formatter("weekday", locale, timeZone, { weekday: "long" }).format(epoch);
  const sameYear = day.slice(0, 4) === dayKey(now, timeZone).slice(0, 4);
  return sameYear
    ? formatter("month-day", locale, timeZone, { month: "short", day: "numeric" }).format(epoch)
    : formatter("month-day-year", locale, timeZone, { month: "short", day: "numeric", year: "numeric" }).format(epoch);
}

/**
 * T3's `liveThoughtLine` (client-runtime work-log/presentation.ts), ported: the plain first
 * sentence of a reasoning text, or a bold-only heading line. The pending row's label.
 */
export function liveThoughtLine(markdown: string): string {
  const heading = /^\s*\*\*([^*\r\n]+)\*\*[ \t]*\r?(?:\n|$)/.exec(markdown)?.[1];
  const text = (heading ?? markdown)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*(?:#{1,6}|[-*+]|\d+\.)[ \t]+/gm, "")
    .replace(/`+|\*\*|~~/g, "")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?![\w*])/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
  if (heading !== undefined) return text;
  const end = /[.?!]["'”’)]?(?=\s)/.exec(text);
  return end ? text.slice(0, end.index + end[0].length) : text;
}

/** A live label without a trailing period or ellipsis ("Comparing offsite venues"). */
export function bareLabel(text: string): string {
  return text.replace(/(?:\.{3}|…|\.)\s*$/u, "").trim();
}

/** "venues.csv" from "/workspace/offsite/venues.csv". */
export const baseName = (path: string): string => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) ?? path;

/** First line, trimmed to `max` characters. */
export function firstLine(text: string, max = 120): string {
  const line = text.trim().split(/\r?\n/, 1)[0] ?? "";
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** A long message's collapsed form: at most this many lines … */
export const MESSAGE_CLAMP_LINES = 14;
/** … and characters (a 200 KB paste would otherwise be a 70,000 px bubble, QA-033). */
export const MESSAGE_CLAMP_CHARS = 1_400;

/**
 * The start of a long message for its collapsed bubble, or null when it shows in full. Cuts at
 * a line end when one is near, never inside a surrogate pair; trailing blank space goes.
 */
export function clampMessage(text: string, limits: { readonly lines?: number; readonly chars?: number } = {}): string | null {
  const maxLines = limits.lines ?? MESSAGE_CLAMP_LINES;
  const maxChars = limits.chars ?? MESSAGE_CLAMP_CHARS;
  let end = text.length;
  let lines = 1;
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) !== 10) continue;
    lines += 1;
    if (lines > maxLines) {
      end = index;
      break;
    }
  }
  if (end > maxChars) {
    end = maxChars;
    const newline = text.lastIndexOf("\n", end);
    if (newline > maxChars * 0.6) end = newline;
    // Never split a surrogate pair (an emoji cut in half renders as U+FFFD).
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  if (end >= text.length) return null;
  return text.slice(0, end).trimEnd();
}
