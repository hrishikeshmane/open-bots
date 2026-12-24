/**
 * The quiet-hours day line (docs/design/shell/settings-plus.md §1.5), as pure numbers: what the
 * track draws and what each drag, key and field writes. The data stays `PushConfig.quietHours`
 * ("HH:MM" start and end that may wrap midnight); this module works in minutes of the day.
 *
 *   lineOrigin(q)          where the line starts: noon, else midnight, else the middle of the day,
 *                          so quiet is always one band (picked only while nothing is dragged)
 *   bands(q, origin)       the quiet band as 0..1 pieces (two only mid-drag, across the line's edge)
 *   dragHandle(...)        one end follows the pointer, never past the other, at least 30 minutes
 *   dragBand(...)          both ends move together and keep the length
 *   stepKey(...)           arrows 15 minutes, Page Up / Down an hour, Home / End the line's ends
 *   timeLabels(...)        the two strong times under the handles, merged into one when close
 *   ticks(...)             the faint hour marks, hidden where a strong time sits
 *   quietPatch(...)        the `quietHours` patch the two time fields write, from any of the above
 */
import { scheduleClock } from "../chat/schedule.ts";
import { appLocale } from "../locale/index.ts";
import type { QuietHours } from "./config.ts";

export const DAY = 1440;
export const NOON = 720;
/** A drag and an arrow move 15 minutes. */
export const STEP = 15;
/** The shortest window, and so the longest (a day less this). */
export const MIN_SPAN = 30;
export const MAX_SPAN = DAY - MIN_SPAN;
/** Two strong times closer than this (px) share one label, "11:30–13:30". */
export const MERGE_PX = 56;
/** A label in the line keeps this far (px) from its ends. */
export const EDGE_PX = 44;

/** Minutes of the day, start and end; the window runs from start up to (not including) end. */
export interface QuietSpan {
  readonly start: number;
  readonly end: number;
}

const mod = (value: number) => ((value % DAY) + DAY) % DAY;
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** "22:30" → 1350, or null for anything else. */
export function clockToMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** 1350 → "22:30" (rounded to the minute, any value wraps into the day). */
export function minutesToClock(minutes: number): string {
  const whole = mod(Math.round(minutes));
  return `${String(Math.floor(whole / 60)).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}`;
}

/** 1350 as the app writes every time: "10:30 PM", or "22:30" where the person's locale has a 24-hour clock. */
export const clockWords = (minutes: number, locale?: string): string => scheduleClock(minutesToClock(minutes), locale) ?? minutesToClock(minutes);

/** Whether `locale`'s clock says AM and PM. */
export const twelveHour = (locale?: string): boolean => new Intl.DateTimeFormat(locale ?? appLocale(), { hour: "numeric" }).resolvedOptions().hour12 === true;

/** An hour mark's words: "6 PM" (a mark is always on the hour), or "18:00". */
const markWords = (minutes: number, locale?: string): string =>
  twelveHour(locale) ? new Intl.DateTimeFormat(locale ?? appLocale(), { hour: "numeric", timeZone: "UTC" }).format(Date.UTC(2026, 0, 1, 0, mod(Math.round(minutes)))) : clockWords(minutes, locale);

/**
 * What the labels need, in px at 16px text: half a strong time and half a shared one (how far each
 * stays from the line's ends), how close two times may come before they share one, and the room a
 * strong or shared time keeps clear of a mark's label. "10:30 PM" is wider than "22:30".
 */
export function labelRoom(locale?: string): { readonly half: number; readonly halfBoth: number; readonly merge: number; readonly clear: number; readonly clearBoth: number } {
  return twelveHour(locale) ? { half: 32, halfBoth: 64, merge: 72, clear: 54, clearBoth: 86 } : { half: 22, halfBoth: 40, merge: MERGE_PX, clear: 40, clearBoth: 64 };
}

/** How long the window is, 0 to 1439 (0: start equals end, which holds nothing). */
export const spanOf = (q: QuietSpan): number => mod(q.end - q.start);

/** Whether minute `m` is quiet (the launcher's rule: `limits.ts` `quietUntil`). */
export const holds = (q: QuietSpan, m: number): boolean => spanOf(q) > 0 && mod(m - q.start) < spanOf(q);

/**
 * Where the line starts. Noon, so a night is one band in the middle; midnight when the quiet span
 * holds noon; when it holds both, the hour in the middle of the day (or, for a day shorter than an
 * hour, its 15-minute step, or its exact middle), so the band never wraps the line's edge.
 */
export function lineOrigin(q: QuietSpan): number {
  if (!holds(q, NOON)) return NOON;
  if (!holds(q, 0)) return 0;
  const middle = mod(q.end + (DAY - spanOf(q)) / 2);
  for (const unit of [60, STEP]) {
    const candidate = mod(Math.floor(middle / unit) * unit);
    if (!holds(q, candidate)) return candidate;
  }
  return middle;
}

/** A minute's place on the line, 0 (its start) to just under 1. */
export const position = (minute: number, origin: number): number => mod(minute - origin) / DAY;

/** The window in line minutes: `s` from the line's start, `e` = s + span (past DAY only mid-drag). */
function lineSpan(q: QuietSpan, origin: number): { readonly s: number; readonly e: number } {
  const s = mod(q.start - origin);
  return { s, e: s + spanOf(q) };
}

/** The band as pieces of the line (0..1): one, or two while a drag carries it over an edge. */
export function bands(q: QuietSpan, origin: number): ReadonlyArray<{ readonly left: number; readonly width: number }> {
  const { s, e } = lineSpan(q, origin);
  if (e <= DAY) return [{ left: s / DAY, width: (e - s) / DAY }];
  return [
    { left: s / DAY, width: (DAY - s) / DAY },
    { left: 0, width: (e - DAY) / DAY },
  ];
}

/** Where the two handles sit (0..1). The end handle of a band that ends on the line's end sits at 1. */
export function handlePositions(q: QuietSpan, origin: number): { readonly start: number; readonly end: number } {
  const { s, e } = lineSpan(q, origin);
  return { start: s / DAY, end: e <= DAY ? e / DAY : (e - DAY) / DAY };
}

const snapTo = (value: number, step: number) => Math.round(value / step) * step;

/**
 * One end follows the pointer at `fraction` (0..1) of the line. In line minutes it never passes the
 * other end, keeps the window between 30 minutes and a day less 30, and stays on the line. With
 * `snap`, the moved end lands on the 15-minute step (a release); without, it follows 1:1 (a drag).
 */
export function dragHandle(q: QuietSpan, kind: "start" | "end", fraction: number, origin: number, snap: boolean): QuietSpan {
  const { s, e } = lineSpan(q, origin);
  const raw = clamp(fraction, 0, 1) * DAY;
  const x = snap ? snapTo(raw, STEP) : raw;
  const [low, high] = kind === "start" ? [Math.max(0, e - MAX_SPAN), e - MIN_SPAN] : [s + MIN_SPAN, Math.min(DAY, s + MAX_SPAN)];
  // A saved window under 30 minutes at the line's edge leaves no room on the line: keys move it.
  if (low > high) return q;
  const at = mod(clamp(x, low, high) + origin);
  return kind === "start" ? { start: at, end: q.end } : { start: q.start, end: at };
}

/** The band moved by `deltaFraction` of the line: both ends, the length kept (snapped: by whole steps). */
export function dragBand(q: QuietSpan, deltaFraction: number, snap: boolean): QuietSpan {
  const raw = deltaFraction * DAY;
  const delta = snap ? snapTo(raw, STEP) : raw;
  return { start: mod(q.start + delta), end: mod(q.end + delta) };
}

const KEY_STEP: Readonly<Record<string, number>> = { ArrowRight: STEP, ArrowUp: STEP, ArrowLeft: -STEP, ArrowDown: -STEP, PageUp: 60, PageDown: -60 };

/**
 * A key on one handle, or null for a key the slider doesn't use. Arrows and Page keys move that end
 * round the clock (the line may start somewhere else afterwards), the window kept between 30
 * minutes and a day less 30; Home and End put it at the line's start and end.
 */
export function stepKey(q: QuietSpan, kind: "start" | "end", key: string, origin: number): QuietSpan | null {
  if (key === "Home" || key === "End") return dragHandle(q, kind, key === "Home" ? 0 : 1, origin, false);
  const delta = KEY_STEP[key];
  if (delta === undefined) return null;
  // Signed, so a big step can't jump through the other end.
  const span = spanOf(q);
  if (kind === "start") {
    const next = clamp(span - delta, MIN_SPAN, MAX_SPAN);
    return { start: mod(q.end - next), end: q.end };
  }
  const next = clamp(span + delta, MIN_SPAN, MAX_SPAN);
  return { start: q.start, end: mod(q.start + next) };
}

/** Whole minutes (a drag's live value is fractional; what is saved and spoken never is). */
export const roundSpan = (q: QuietSpan): QuietSpan => ({ start: mod(Math.round(q.start)), end: mod(Math.round(q.end)) });

/**
 * The strong times under the handles, at pixel `x` on a line `width` wide: one each, or one shared
 * "11:30 AM–1:30 PM" when the handles are too close for two (`labelRoom`). Kept half a label from the line's ends.
 */
export function timeLabels(q: QuietSpan, origin: number, width: number, locale?: string): ReadonlyArray<{ readonly key: "start" | "end" | "both"; readonly text: string; readonly x: number }> {
  const at = handlePositions(q, origin);
  const room = labelRoom(locale);
  const edge = (x: number, half: number) => clamp(x, half, Math.max(half, width - half));
  const [sx, ex] = [at.start * width, at.end * width];
  const start = clockWords(q.start, locale);
  const end = clockWords(q.end, locale);
  if (Math.abs(ex - sx) < room.merge) return [{ key: "both", text: `${start}–${end}`, x: edge((sx + ex) / 2, room.halfBoth) }];
  return [
    { key: "start", text: start, x: edge(sx, room.half) },
    { key: "end", text: end, x: edge(ex, room.half) },
  ];
}

/**
 * The faint marks under the line: every `every` minutes from its start (180, or 360 on a phone),
 * the line's last one included. Hidden within a strong time's `labelRoom` (or its own `room`).
 */
export function ticks(origin: number, width: number, every: number, strong: ReadonlyArray<number | { readonly x: number; readonly room: number }>, locale?: string): ReadonlyArray<{ readonly text: string; readonly x: number; readonly labelX: number }> {
  const out: Array<{ readonly text: string; readonly x: number; readonly labelX: number }> = [];
  for (let m = 0; m <= DAY; m += every) {
    const x = (m / DAY) * width;
    const labelX = clamp(x, 18, Math.max(18, width - 18));
    if (strong.some((at) => (typeof at === "number" ? Math.abs(at - labelX) < labelRoom(locale).clear : Math.abs(at.x - labelX) < at.room))) continue;
    out.push({ text: markWords(origin + m, locale), x, labelX });
  }
  return out;
}

/**
 * Where the day's own marks go (the sun, "Check-ins"): the middle of the day's larger piece, kept
 * EDGE_PX from the line's ends. With quiet hours off, the middle of the line.
 */
export function dayMiddle(q: QuietSpan | null, origin: number, width: number): number {
  if (q === null || spanOf(q) === 0) return 0.5;
  const { s, e } = lineSpan(q, origin);
  const middle = e <= DAY ? (s >= DAY - e ? s / 2 : (e + DAY) / 2) / DAY : ((e - DAY + s) / 2) / DAY;
  const margin = width > 0 ? EDGE_PX / width : 0;
  return margin >= 0.5 ? 0.5 : clamp(middle, margin, 1 - margin);
}

/**
 * The patch the two time fields write (PushSettings' quiet-hours row): only the ends that changed,
 * with the viewer's zone, or null when nothing did. Every drag, key and field goes through this.
 */
export function quietPatch(saved: Pick<QuietHours, "start" | "end">, next: QuietSpan, zone: string): { readonly quietHours: { readonly start?: string; readonly end?: string; readonly timeZone: string } } | null {
  const start = minutesToClock(next.start);
  const end = minutesToClock(next.end);
  const changed = { ...(start === saved.start ? {} : { start }), ...(end === saved.end ? {} : { end }) };
  return Object.keys(changed).length === 0 ? null : { quietHours: { ...changed, timeZone: zone } };
}

/** The saved window in minutes, or null when it isn't two valid times. */
export function spanFromQuiet(quiet: Pick<QuietHours, "start" | "end">): QuietSpan | null {
  const start = clockToMinutes(quiet.start);
  const end = clockToMinutes(quiet.end);
  return start === null || end === null ? null : { start, end };
}
