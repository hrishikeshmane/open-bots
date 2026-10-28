/**
 * The notifier's memory, as plain data the launcher persists (`<state>/notifications/push-log.json`):
 * which events were handled (dedupe: one push per request id and per run, across restarts), which
 * pushes went out (the per-Bot hourly limit), what the limit held back, and the cards that stopped
 * waiting (`closed`: every `stale-request`, and each `request-answered` that had been pinged). Plus
 * quiet hours. Pure: every function takes `now` (epoch ms) and returns a new log.
 */
import type { AnsweringSurface, RequestClosedKind } from "./closed.ts";
import type { QuietHours } from "./config.ts";

/** One card that stopped waiting, as the push log keeps it (a week, at most MAX_CLOSED). */
export interface ClosedRequestEntry {
  readonly event: RequestClosedKind;
  readonly requestId: string;
  /** The Bot's slug. */
  readonly bot: string;
  readonly threadId: string;
  readonly answeredFrom: AnsweringSurface | null;
  readonly how: string | null;
  /** A needs-you push or a reminder had named it (so its follow-up went out). */
  readonly pinged: boolean;
  readonly at: number;
}

export interface PushLog {
  /** Events already pushed, or dropped on purpose (rate limit, muted): never pushed again. */
  readonly handled: ReadonlyArray<{ readonly key: string; readonly at: number }>;
  /** Pushes sent, with the Bots each one was about. */
  readonly pushes: ReadonlyArray<{ readonly bots: ReadonlyArray<string>; readonly at: number }>;
  /** Events the hourly limit held back. */
  readonly suppressed: ReadonlyArray<{ readonly bot: string; readonly key: string; readonly at: number }>;
  /** Cards that stopped waiting: the stale-request ledger (a status digest reads it). */
  readonly closed: ReadonlyArray<ClosedRequestEntry>;
}

export const EMPTY_PUSH_LOG: PushLog = Object.freeze({ handled: [], pushes: [], suppressed: [], closed: [] });

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** Handled keys are kept a week (a request still pending after that is pushed again once). */
export const HANDLED_TTL_MS = 7 * DAY;
export const MAX_HANDLED = 4000;
const MAX_PUSHES = 2000;
export const MAX_CLOSED = 500;
const CLOSED_KINDS: ReadonlySet<string> = new Set(["request-answered", "stale-request"]);
const ANSWERING: ReadonlySet<string> = new Set(["app", "slack", "telegram"]);
/** A ceiling across all Bots, whatever the per-Bot limit says. */
export const MAX_PUSHES_PER_HOUR = 60;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** A stored log, read leniently (bad entries dropped). */
export function decodePushLog(value: unknown): PushLog {
  if (!isRecord(value)) return EMPTY_PUSH_LOG;
  const list = (raw: unknown) => (Array.isArray(raw) ? raw.filter(isRecord) : []);
  return {
    handled: list(value.handled).flatMap((entry) => (typeof entry.key === "string" && finite(entry.at) ? [{ key: entry.key, at: entry.at }] : [])),
    pushes: list(value.pushes).flatMap((entry) =>
      Array.isArray(entry.bots) && finite(entry.at) ? [{ bots: entry.bots.filter((bot): bot is string => typeof bot === "string"), at: entry.at }] : [],
    ),
    suppressed: list(value.suppressed).flatMap((entry) =>
      typeof entry.bot === "string" && typeof entry.key === "string" && finite(entry.at) ? [{ bot: entry.bot, key: entry.key, at: entry.at }] : [],
    ),
    closed: list(value.closed).flatMap((entry) =>
      typeof entry.event === "string" && CLOSED_KINDS.has(entry.event) && typeof entry.requestId === "string" && typeof entry.bot === "string" && typeof entry.threadId === "string" && finite(entry.at)
        ? [
            {
              event: entry.event as RequestClosedKind,
              requestId: entry.requestId,
              bot: entry.bot,
              threadId: entry.threadId,
              answeredFrom: typeof entry.answeredFrom === "string" && ANSWERING.has(entry.answeredFrom) ? (entry.answeredFrom as AnsweringSurface) : null,
              how: typeof entry.how === "string" ? entry.how.slice(0, 40) : null,
              pinged: entry.pinged === true,
              at: entry.at,
            },
          ]
        : [],
    ),
  };
}

/** Drops what is too old to matter (and caps the lists). */
export function prunePushLog(log: PushLog, now: number): PushLog {
  return {
    handled: log.handled.filter((entry) => now - entry.at < HANDLED_TTL_MS).slice(-MAX_HANDLED),
    pushes: log.pushes.filter((entry) => now - entry.at < DAY).slice(-MAX_PUSHES),
    suppressed: log.suppressed.filter((entry) => now - entry.at < DAY).slice(-MAX_PUSHES),
    closed: log.closed.filter((entry) => now - entry.at < HANDLED_TTL_MS).slice(-MAX_CLOSED),
  };
}

/** Notes a card that stopped waiting, once per request. */
export function recordClosed(log: PushLog, entry: Omit<ClosedRequestEntry, "at">, now: number): PushLog {
  if (log.closed.some((old) => old.requestId === entry.requestId)) return log;
  return { ...log, closed: [...log.closed, { ...entry, at: now }].slice(-MAX_CLOSED) };
}

export const wasHandled = (log: PushLog, key: string): boolean => log.handled.some((entry) => entry.key === key);

export function markHandled(log: PushLog, keys: ReadonlyArray<string>, now: number): PushLog {
  const fresh = [...new Set(keys)].filter((key) => !wasHandled(log, key));
  return fresh.length === 0 ? log : { ...log, handled: [...log.handled, ...fresh.map((key) => ({ key, at: now }))].slice(-MAX_HANDLED) };
}

export function recordPush(log: PushLog, bots: ReadonlyArray<string>, now: number): PushLog {
  return { ...log, pushes: [...log.pushes, { bots: [...new Set(bots)], at: now }].slice(-MAX_PUSHES) };
}

export function recordSuppressed(log: PushLog, entries: ReadonlyArray<{ readonly bot: string; readonly key: string }>, now: number): PushLog {
  return entries.length === 0 ? log : { ...log, suppressed: [...log.suppressed, ...entries.map((entry) => ({ ...entry, at: now }))].slice(-MAX_PUSHES) };
}

/** Pushes about `bot` in the hour before `now`. */
export const pushesThisHour = (log: PushLog, bot: string, now: number): number =>
  log.pushes.filter((entry) => now - entry.at < HOUR && entry.bots.includes(bot)).length;

/**
 * Which of `bots` may be in the next push: each under its own hourly limit, and all of them only
 * while the whole install is under MAX_PUSHES_PER_HOUR.
 */
export function allowedBots(log: PushLog, bots: ReadonlyArray<string>, now: number, maxPerBotPerHour: number): ReadonlySet<string> {
  const total = log.pushes.filter((entry) => now - entry.at < HOUR).length;
  if (total >= MAX_PUSHES_PER_HOUR) return new Set();
  return new Set(bots.filter((bot) => pushesThisHour(log, bot, now) < maxPerBotPerHour));
}

export function dayCounts(log: PushLog, now: number): { readonly sentLastDay: number; readonly suppressedLastDay: number } {
  return {
    sentLastDay: log.pushes.filter((entry) => now - entry.at < DAY).length,
    suppressedLastDay: log.suppressed.filter((entry) => now - entry.at < DAY).length,
  };
}

// ---------------------------------------------------------------- quiet hours

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const validClock = (value: string): boolean => HHMM.test(value);

const minutesOf = (value: string): number => {
  const match = HHMM.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : 0;
};

/** The wall-clock minute of the day (0–1439) and second at `now` in `timeZone` (undefined: the runtime's). */
function wallClock(now: number, timeZone: string | undefined): { readonly minute: number; readonly second: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", ...(timeZone ? { timeZone } : {}) }).formatToParts(now);
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  return { minute: (part("hour") % 24) * 60 + part("minute"), second: part("second") };
}

/**
 * When the quiet window that contains `now` ends (epoch ms), or null outside quiet hours (or when
 * they are off). The window is [start, end) in the zone's wall clock and may wrap midnight;
 * start === end means no quiet hours. Daylight-saving shifts move the end by up to an hour.
 */
export function quietUntil(now: number, quiet: QuietHours, fallbackZone?: string): number | null {
  if (!quiet.enabled || !validClock(quiet.start) || !validClock(quiet.end)) return null;
  const start = minutesOf(quiet.start);
  const end = minutesOf(quiet.end);
  if (start === end) return null;
  const { minute, second } = wallClock(now, quiet.timeZone ?? fallbackZone);
  const inside = start < end ? minute >= start && minute < end : minute >= start || minute < end;
  if (!inside) return null;
  const left = (end - minute + 1440) % 1440;
  return now + left * 60_000 - second * 1000 - (now % 1000);
}
