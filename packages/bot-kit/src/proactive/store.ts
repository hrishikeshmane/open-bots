/**
 * The proactive loop's stored shape (`<state>/control/proactive.json`, the launcher its one writer)
 * and what `GET /v1/proactive` shows of it. Parsing is strict: a damaged file is refused, never
 * guessed at. Pure and dependency-free.
 */
import { isTimeZone } from "../routines/clock.ts";
import type { DayWindow, DayPhase } from "./day.ts";
import type { BriefMark, BriefOutcome, CheckInMark, ProactiveDay, ReasonKind, Wait } from "./step.ts";
import { KEEP_DAYS, MAX_CHECK_INS_PER_DAY } from "./step.ts";

/** The owner's two switches. Both off until the owner turns one on. */
export interface ProactiveSettings {
  readonly brief: boolean;
  readonly checkIns: boolean;
  /** At least this many hours between two proactive messages (Settings' "Every 1, 2 or 4 hours"). */
  readonly checkInHours: CheckInHours;
  readonly updatedAt: string | null;
}

export type CheckInHours = 1 | 2 | 4;
export const CHECK_IN_HOURS: ReadonlyArray<CheckInHours> = [1, 2, 4];

export const DEFAULT_SETTINGS: ProactiveSettings = Object.freeze({ brief: false, checkIns: false, checkInHours: 2, updatedAt: null });

/** The routines the launcher made for the loop, on the primary Bot. Launcher-only: `secret` never leaves it. */
export interface ProactiveRoutines {
  readonly botId: string;
  readonly identity: string | null;
  readonly briefId: string | null;
  readonly checkInId: string | null;
  readonly secret: string;
}

export interface LastLook {
  readonly at: string;
  readonly wait: Wait | null;
  readonly sent: "brief" | "check-in" | null;
  readonly error: string | null;
}

export interface ProactiveStore {
  readonly version: 1;
  readonly settings: ProactiveSettings;
  readonly days: ReadonlyArray<ProactiveDay>;
  readonly lastBriefAt: string | null;
  readonly everBriefed: boolean;
  readonly routines: ProactiveRoutines | null;
  readonly last: LastLook | null;
}

export const EMPTY_STORE: ProactiveStore = Object.freeze({ version: 1, settings: DEFAULT_SETTINGS, days: [], lastBriefAt: null, everBriefed: false, routines: null, last: null });

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isIso = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const isIsoOrNull = (value: unknown): value is string | null => value === null || isIso(value);
const ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/;
const isIdOrNull = (value: unknown): value is string | null => value === null || (typeof value === "string" && ID.test(value));
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const OUTCOMES: ReadonlyArray<BriefOutcome> = ["sent", "quiet", "missed", "held"];
const REASONS: ReadonlyArray<ReasonKind> = ["card-waiting", "run-failed", "cap-paused", "urgent-event", "meeting-soon"];
const WAITS: ReadonlyArray<Wait> = ["off", "quiet-hours", "no-primary", "routine-off", "cap", "busy", "daily-cap", "too-soon", "nothing-meets-the-bar", "handled"];
const MAX_TOLD = 500;

const isHours = (value: unknown): value is CheckInHours => CHECK_IN_HOURS.includes(value as CheckInHours);

export function parseSettings(value: unknown): ProactiveSettings | null {
  if (!isRecord(value) || typeof value.brief !== "boolean" || typeof value.checkIns !== "boolean" || !isIsoOrNull(value.updatedAt)) return null;
  const checkInHours = value.checkInHours === undefined ? DEFAULT_SETTINGS.checkInHours : value.checkInHours;
  if (!isHours(checkInHours)) return null;
  return { brief: value.brief, checkIns: value.checkIns, checkInHours, updatedAt: value.updatedAt };
}

function parseBrief(value: unknown): BriefMark | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || !OUTCOMES.includes(value.outcome as BriefOutcome) || !isIso(value.at)) return undefined;
  return { outcome: value.outcome as BriefOutcome, at: value.at };
}

function parseCheckIn(value: unknown): CheckInMark | null {
  if (!isRecord(value) || !isIso(value.at) || !Array.isArray(value.reasons) || !value.reasons.every((reason) => REASONS.includes(reason as ReasonKind))) return null;
  return { at: value.at, reasons: value.reasons as ReadonlyArray<ReasonKind> };
}

export function parseDay(value: unknown): ProactiveDay | null {
  if (!isRecord(value) || typeof value.date !== "string" || !DATE.test(value.date) || !isTimeZone(value.zone)) return null;
  const brief = parseBrief(value.brief);
  if (brief === undefined || !Array.isArray(value.checkIns) || value.checkIns.length > MAX_CHECK_INS_PER_DAY || !Array.isArray(value.told) || value.told.length > MAX_TOLD) return null;
  const checkIns = value.checkIns.map(parseCheckIn);
  if (checkIns.some((mark) => mark === null) || !value.told.every((key) => typeof key === "string" && key.length <= 400)) return null;
  return { date: value.date, zone: value.zone, brief, checkIns: checkIns as ReadonlyArray<CheckInMark>, told: value.told as ReadonlyArray<string> };
}

function parseRoutines(value: unknown): ProactiveRoutines | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || typeof value.botId !== "string" || !ID.test(value.botId) || !isIdOrNull(value.identity) || !isIdOrNull(value.briefId) || !isIdOrNull(value.checkInId)) return undefined;
  if (typeof value.secret !== "string" || !/^[0-9a-f]{64}$/.test(value.secret)) return undefined;
  return { botId: value.botId, identity: value.identity, briefId: value.briefId, checkInId: value.checkInId, secret: value.secret };
}

function parseLast(value: unknown): LastLook | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || !isIso(value.at)) return undefined;
  const wait = value.wait === null || WAITS.includes(value.wait as Wait) ? (value.wait as Wait | null) : undefined;
  const sent = value.sent === null || value.sent === "brief" || value.sent === "check-in" ? value.sent : undefined;
  const error = value.error === null || typeof value.error === "string" ? value.error : undefined;
  if (wait === undefined || sent === undefined || error === undefined) return undefined;
  return { at: value.at, wait, sent, error };
}

/** The stored file's shape, or null when it isn't one (the launcher refuses to overwrite it then). */
export function parseProactiveStore(value: unknown): ProactiveStore | null {
  if (!isRecord(value) || value.version !== 1) return null;
  const settings = parseSettings(value.settings);
  const routines = parseRoutines(value.routines);
  const last = parseLast(value.last);
  if (settings === null || routines === undefined || last === undefined || !Array.isArray(value.days) || value.days.length > KEEP_DAYS * 2) return null;
  const days = value.days.map(parseDay);
  if (days.some((day) => day === null) || !isIsoOrNull(value.lastBriefAt) || typeof value.everBriefed !== "boolean") return null;
  return { version: 1, settings, days: days as ReadonlyArray<ProactiveDay>, lastBriefAt: value.lastBriefAt, everBriefed: value.everBriefed, routines, last };
}

/**
 * A switches patch (PUT /v1/proactive): `brief` and `checkIns` (booleans) and `checkInHours` (1, 2
 * or 4), at least one. Null: not one. `widens`: it makes OpenBots louder (a switch on, check-ins
 * more often); a phone may only make it quieter.
 */
export function parseSwitchesPatch(value: unknown, current: ProactiveSettings): { readonly next: Omit<ProactiveSettings, "updatedAt">; readonly widens: boolean } | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length === 0 || keys.some((key) => key !== "brief" && key !== "checkIns" && key !== "checkInHours")) return null;
  if ((value.brief !== undefined && typeof value.brief !== "boolean") || (value.checkIns !== undefined && typeof value.checkIns !== "boolean")) return null;
  if (value.checkInHours !== undefined && !isHours(value.checkInHours)) return null;
  const next = {
    brief: (value.brief as boolean | undefined) ?? current.brief,
    checkIns: (value.checkIns as boolean | undefined) ?? current.checkIns,
    checkInHours: (value.checkInHours as CheckInHours | undefined) ?? current.checkInHours,
  };
  return { next, widens: (next.brief && !current.brief) || (next.checkIns && !current.checkIns) || next.checkInHours < current.checkInHours };
}

/** What `GET /v1/proactive` answers: the switches, the window, who speaks, today, the routines and their cost. */
export interface ProactiveView {
  readonly settings: ProactiveSettings;
  readonly window: DayWindow & { readonly quietHoursOn: boolean };
  /** The primary Bot (who speaks), or null: nobody, so nothing is sent. */
  readonly primary: { readonly slug: string } | null;
  readonly routines: { readonly brief: RoutineSummary | null; readonly checkIns: RoutineSummary | null };
  readonly today: {
    readonly date: string;
    readonly phase: DayPhase;
    readonly brief: BriefMark | null;
    readonly checkIns: number;
    readonly maxCheckIns: number;
    readonly nextBriefAt: string;
    /** The most automatic runs these switches can add in a day (most days 0 or 1): against the Bot's cap. */
    readonly runsAtMost: number;
  };
  readonly last: LastLook | null;
  readonly worker: { readonly state: "off" | "starting" | "running" | "error"; readonly intervalMs: number; readonly error: string | null };
}

export interface RoutineSummary {
  readonly id: string;
  readonly enabled: boolean;
  /** Tokens per run, settled runs that reported them (the limits worker's `routineCosts`); null: none measured yet. */
  readonly cost: { readonly last: number | null; readonly average: number | null; readonly runs: number } | null;
}
