/**
 * The owner's day as the proactive loop sees it (docs/design/proactive.md "When"): quiet hours split
 * every 24 hours into a quiet stretch and a day. A day starts when quiet hours end and is named by
 * the owner's local date at that instant, so a brief is "once per day" by a date key that survives
 * a restart, a sleep and a zone change. Pure and dependency-free (the launcher loads it under Node's
 * type stripping, proactive/kit.mjs).
 */
import { isTimeZone, wallInstant, wallParts } from "../routines/clock.ts";

import { appLocale } from "../locale/index.ts";
/** Quiet hours as the proactive loop reads them: the notifications' window, always set, on a zone. */
export interface DayWindow {
  /** 24-hour "HH:MM": quiet hours start (the day ends). */
  readonly start: string;
  /** 24-hour "HH:MM": quiet hours end (the day starts, and the brief is due). */
  readonly end: string;
  /** An IANA zone. */
  readonly zone: string;
}

/** The notifications' own defaults (bot-kit notify DEFAULT_PUSH_CONFIG), used when its window is missing or malformed. */
export const DEFAULT_WINDOW = { start: "22:00", end: "07:00" } as const;

export type DayPhase = "quiet" | "day";

export interface DayNow {
  readonly phase: DayPhase;
  /** The local date ("YYYY-MM-DD") of the most recent quiet-hours end at or before now: today's key. */
  readonly date: string;
  /** That end, epoch ms: the day started (the brief became due). */
  readonly startedAt: number;
  /** The next quiet-hours start after `startedAt`, epoch ms: the day ends. */
  readonly endsAt: number;
  /** The quiet hours' start before `startedAt`, epoch ms: what ran after it ran "overnight". */
  readonly quietFrom: number;
  /** The next quiet-hours end after now, epoch ms: tomorrow's brief. */
  readonly nextStartAt: number;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_MS = 86_400_000;

const minutesOf = (value: string): number | null => {
  const match = HHMM.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/**
 * The window from the notifications' quiet hours: their times whether or not they hold pushes (the
 * switch only decides whether pushes wait), on their zone, else the owner's, else the host's.
 * A missing, malformed or empty window (start === end) falls back to 22:00–07:00.
 */
export function dayWindow(quiet: { readonly start?: unknown; readonly end?: unknown; readonly timeZone?: unknown } | null, fallbackZone: string): DayWindow {
  const zone = isTimeZone(quiet?.timeZone) ? quiet.timeZone : isTimeZone(fallbackZone) ? fallbackZone : "UTC";
  const start = typeof quiet?.start === "string" ? quiet.start : "";
  const end = typeof quiet?.end === "string" ? quiet.end : "";
  const a = minutesOf(start);
  const b = minutesOf(end);
  if (a === null || b === null || a === b) return { ...DEFAULT_WINDOW, zone };
  return { start, end, zone };
}

const pad = (value: number) => String(value).padStart(2, "0");
const dateOf = (epochMs: number, zone: string): string => {
  const parts = wallParts(epochMs, zone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
};

/** The instant a wall "HH:MM" reads on the local date of `epochMs` shifted by `dayShift` days. */
function wallOn(epochMs: number, dayShift: number, clock: string, zone: string): number {
  const parts = wallParts(epochMs + dayShift * DAY_MS, zone);
  const minutes = minutesOf(clock) ?? 0;
  return wallInstant(parts.year, parts.month, parts.day, Math.floor(minutes / 60), minutes % 60, zone);
}

/** The latest instant at or before `now` that a daily wall time came round in `zone`. */
function latestAtOrBefore(now: number, clock: string, zone: string): number {
  for (let shift = 0; shift >= -2; shift -= 1) {
    const at = wallOn(now, shift, clock, zone);
    if (at <= now) return at;
  }
  return wallOn(now, -1, clock, zone);
}

/** The first instant after `after` that a daily wall time comes round in `zone`. */
function firstAfter(after: number, clock: string, zone: string): number {
  for (let shift = 0; shift <= 2; shift += 1) {
    const at = wallOn(after, shift, clock, zone);
    if (at > after) return at;
  }
  return wallOn(after, 1, clock, zone);
}

/** Where `now` sits in the owner's day. */
export function dayNow(now: number, window: DayWindow): DayNow {
  const startedAt = latestAtOrBefore(now, window.end, window.zone);
  const endsAt = firstAfter(startedAt, window.start, window.zone);
  return {
    phase: now >= endsAt ? "quiet" : "day",
    date: dateOf(startedAt, window.zone),
    startedAt,
    endsAt,
    quietFrom: latestAtOrBefore(startedAt, window.start, window.zone),
    nextStartAt: firstAfter(now, window.end, window.zone),
  };
}

/** "07:00" as a reader's clock ("7:00 AM" in en-US). */
export function clockWords(clock: string, locale = "en-US"): string {
  const minutes = minutesOf(clock);
  if (minutes === null) return clock;
  const at = Date.UTC(2026, 0, 1, Math.floor(minutes / 60), minutes % 60);
  return new Intl.DateTimeFormat(locale ?? appLocale(), { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(at);
}
