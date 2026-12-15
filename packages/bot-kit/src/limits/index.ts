/**
 * @open-bots/bot-kit/limits: the cap on automatic work (PLAN "v1 scope after research 16" item 4,
 * research 16f §3.2). Pure, with no runtime imports outside bot-kit's dependency-free files, so
 * the launcher (Node type stripping) runs the same math it serves.
 *
 *   counts     automatic runs per Bot per local day (routine-triggered: T3's `scheduled` and
 *              `webhook` fires; your own Run now is not automatic) and weighted tokens per day
 *              (main-agent `turnTokenUsage`, FOUNDATION §12 weights; ACP agents report none)
 *   ledger     what the launcher saw: runs by fire key (`<taskId>:<epochMs>`, the epoch of T3's
 *              `scheduled-task-message:<taskId>:<epochMs>:<trigger>` id, which equals the row's
 *              `lastRunAt`), each routine's last row, the pause it made, and its events
 *   decisions  pause the Bot's enabled routines when a cap is reached (T3 `setEnabled(false)`;
 *              there is no pre-run hook, so the run that reaches the cap finishes); at the
 *              launcher's local midnight resume ONLY the routines the limit paused, and only those
 *              nobody touched since; the owner's own messages are never blocked
 *   text       the card ("Paused automatic work: 48 runs today"), chips and push lines
 *   plan       the 80% plan-window warning, "not reported" on Bedrock and API keys
 *
 * Default: 48 automatic runs per Bot per day, configurable per Bot and globally; a weighted-token
 * cap is off unless set.
 */
import type { PlanUsageView, PlanWindowView, UsageTokensView } from "@open-bots/t3-adapter/types";

import type { FeedEvent } from "../chat/feedRows.ts";
import { dayKey, epochOf, isoAt } from "../chat/format.ts";
import { routineTitle } from "../routines/titles.ts";
import { selectPlanMeter, weightedTokens } from "../usage/index.ts";
import { routineCosts, weekTotals, type RoutineCost, type WeekTotals } from "./costs.ts";

export * from "./costs.ts";
export * from "./budgetLine.ts";

export const DEFAULT_RUNS_PER_DAY = 48;
export const MAX_RUNS_PER_DAY = 10_000;
export const MAX_WEIGHTED_TOKENS_PER_DAY = 10_000_000_000;
/** The plan-window share that warns (research 16f §3.2: Paperclip's `warnPercent`). */
export const PLAN_WARN_PERCENT = 80;

const DAY_MS = 86_400_000;
/**
 * Runs older than this are dropped from the ledger: the cap needs today and yesterday, the cost per
 * routine (costs.ts) the last seven local days, so eight days (a 25-hour DST day and a zone ahead
 * of the launcher's included).
 */
export const KEEP_RUNS_MS = 8 * DAY_MS;
const KEEP_EVENTS_MS = 7 * DAY_MS;
const MAX_EVENTS = 40;
const MAX_RUNS = 2_000;

// ---------------------------------------------------------------- days

/** The launcher's local day (YYYY-MM-DD in `timeZone`). */
export const localDay = (epochMs: number, timeZone: string): string => dayKey(epochMs, timeZone);

/**
 * The first instant of the next local day: exact on 23- and 25-hour DST days and in zones whose
 * clocks jump at midnight (the next day then starts at 1:00).
 */
export function nextLocalMidnight(epochMs: number, timeZone: string): number {
  const today = localDay(epochMs, timeZone);
  let low = epochMs;
  let high = epochMs + 27 * 3_600_000;
  // Days are at least 23 hours; step to a time that is surely tomorrow, then search back.
  while (localDay(high, timeZone) === today) high += 3_600_000;
  // `low` is always today and `high` tomorrow: bisect to the millisecond.
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (localDay(mid, timeZone) === today) low = mid;
    else high = mid;
  }
  return high;
}

// ---------------------------------------------------------------- settings

export interface LimitValues {
  /** Automatic runs per Bot per day: always a cap (the safety cap), at least 1. */
  readonly runsPerDay: number;
  /** Weighted tokens of automatic runs per Bot per day; null: no token cap. */
  readonly weightedTokensPerDay: number | null;
  /**
   * Install-wide (defaults only): how long a routine run's card waits before the launcher declines
   * it and tells the run to carry on (routines/away.ts); 0 turns that off. Absent: the default,
   * DEFAULT_AWAY_DECLINE_MINUTES.
   */
  readonly awayDeclineMinutes?: number;
}

/** A routine run's card waits this long, by default, before the launcher declines it (routines/away.ts). */
export const DEFAULT_AWAY_DECLINE_MINUTES = 10;
export const MAX_AWAY_DECLINE_MINUTES = 24 * 60;

/** One Bot's override: an absent key uses the default; `weightedTokensPerDay: null` turns the token cap off for it. */
export interface LimitOverride {
  readonly runsPerDay?: number;
  readonly weightedTokensPerDay?: number | null;
  /**
   * The Bot it was set for (the launcher's `botIdentity`: its stored state's project and creation
   * time, hashed), so a new Bot made on a deleted one's slug never inherits its caps (R3-015).
   */
  readonly identity?: string;
}

const IDENTITY = /^[0-9a-f]{12}$/;

/**
 * An entry kept for a Bot applies only to that Bot: the same identity. One written before entries
 * carried it (no identity) goes with the slug, as it always did; the worker stamps it with the
 * Bot it finds there (service.mjs). `identity` null: no such Bot now, so a stamped entry is not its.
 */
export const sameBot = (entry: { readonly identity?: string | null } | undefined, identity: string | null | undefined): boolean =>
  entry !== undefined && (entry.identity === undefined || entry.identity === null || entry.identity === (identity ?? null));

/**
 * The worker's upkeep of the caps (R3-015): an entry from before identities is stamped with the
 * Bot on its slug now, and one for a slug no Bot has is dropped (its Bot was deleted before the
 * delete flow removed caps). Stamped entries of other slugs stay: the delete flow removes those,
 * and they never apply to another Bot. Returns the same config when nothing changes.
 */
export function stampLimitsConfig(config: LimitsConfig, bots: ReadonlyMap<string, string | null>): LimitsConfig {
  let changed = false;
  const next: Record<string, LimitOverride> = {};
  for (const [botId, entry] of Object.entries(config.bots)) {
    if (entry.identity !== undefined) next[botId] = entry;
    else if (!bots.has(botId)) changed = true;
    else {
      const identity = bots.get(botId) ?? null;
      next[botId] = identity === null ? entry : { ...entry, identity };
      changed ||= identity !== null;
    }
  }
  return changed ? { ...config, bots: next } : config;
}

export interface LimitsConfig {
  readonly version: 1;
  readonly defaults: LimitValues;
  readonly bots: Readonly<Record<string, LimitOverride>>;
}

export const DEFAULT_LIMITS: LimitValues = Object.freeze({ runsPerDay: DEFAULT_RUNS_PER_DAY, weightedTokensPerDay: null });
export const EMPTY_LIMITS_CONFIG: LimitsConfig = Object.freeze({ version: 1, defaults: DEFAULT_LIMITS, bots: Object.freeze({}) }) as LimitsConfig;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const runsValue = (value: unknown) => (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_RUNS_PER_DAY ? (value as number) : null);
const tokensValue = (value: unknown) => (Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_WEIGHTED_TOKENS_PER_DAY ? (value as number) : null);
const awayValue = (value: unknown) => (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_AWAY_DECLINE_MINUTES ? (value as number) : null);

/** A stored config, validated: anything malformed falls back to the defaults (never trusted). */
export function parseLimitsConfig(value: unknown): LimitsConfig {
  if (!isRecord(value) || value.version !== 1) return EMPTY_LIMITS_CONFIG;
  const defaults = isRecord(value.defaults) ? value.defaults : {};
  const bots: Record<string, LimitOverride> = {};
  if (isRecord(value.bots)) {
    for (const [botId, raw] of Object.entries(value.bots)) {
      if (!isRecord(raw)) continue;
      const override: { runsPerDay?: number; weightedTokensPerDay?: number | null; identity?: string } = {};
      if (typeof raw.identity === "string" && IDENTITY.test(raw.identity)) override.identity = raw.identity;
      const runs = runsValue(raw.runsPerDay);
      if (runs !== null) override.runsPerDay = runs;
      if (raw.weightedTokensPerDay === null) override.weightedTokensPerDay = null;
      else if (tokensValue(raw.weightedTokensPerDay) !== null) override.weightedTokensPerDay = tokensValue(raw.weightedTokensPerDay);
      if (override.runsPerDay !== undefined || override.weightedTokensPerDay !== undefined) bots[botId] = override;
    }
  }
  return {
    version: 1,
    defaults: {
      runsPerDay: runsValue(defaults.runsPerDay) ?? DEFAULT_RUNS_PER_DAY,
      weightedTokensPerDay: tokensValue(defaults.weightedTokensPerDay),
      ...(awayValue(defaults.awayDeclineMinutes) === null ? {} : { awayDeclineMinutes: awayValue(defaults.awayDeclineMinutes)! }),
    },
    bots,
  };
}

/** The Bot's caps: its own override when it was set for THIS Bot (`identity`), else the defaults. */
export const effectiveLimits = (config: LimitsConfig, botId: string, identity: string | null = null): LimitValues => {
  const entry = config.bots[botId];
  const override: LimitOverride = sameBot(entry, identity) ? entry! : {};
  return {
    runsPerDay: override.runsPerDay ?? config.defaults.runsPerDay,
    weightedTokensPerDay: override.weightedTokensPerDay === undefined ? config.defaults.weightedTokensPerDay : override.weightedTokensPerDay,
  };
};

export type LimitsPatchResult<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string };

const describeRuns = `a whole number from 1 to ${MAX_RUNS_PER_DAY}`;
const describeTokens = `a whole number from 1 to ${MAX_WEIGHTED_TOKENS_PER_DAY}, or null for no token cap`;

/** `PUT /v1/limits` body: `{ defaults: { runsPerDay?, weightedTokensPerDay?, awayDeclineMinutes? } }`. */
export function patchDefaults(config: LimitsConfig, body: unknown): LimitsPatchResult<LimitsConfig> {
  if (!isRecord(body) || !isRecord(body.defaults)) return { ok: false, error: "expected { defaults: { runsPerDay?, weightedTokensPerDay? } }" };
  const extra = Object.keys(body).filter((key) => key !== "defaults");
  if (extra.length > 0) return { ok: false, error: `unknown field ${extra[0]}` };
  let defaults = config.defaults;
  for (const [key, value] of Object.entries(body.defaults)) {
    if (key === "runsPerDay") {
      if (runsValue(value) === null) return { ok: false, error: `runsPerDay must be ${describeRuns}` };
      defaults = { ...defaults, runsPerDay: value as number };
    } else if (key === "weightedTokensPerDay") {
      if (value !== null && tokensValue(value) === null) return { ok: false, error: `weightedTokensPerDay must be ${describeTokens}` };
      defaults = { ...defaults, weightedTokensPerDay: value as number | null };
    } else if (key === "awayDeclineMinutes") {
      if (awayValue(value) === null) return { ok: false, error: `awayDeclineMinutes must be a whole number from 0 (off) to ${MAX_AWAY_DECLINE_MINUTES}` };
      defaults = { ...defaults, awayDeclineMinutes: value as number };
    } else return { ok: false, error: `unknown field defaults.${key}` };
  }
  return { ok: true, value: { ...config, defaults } };
}

export interface BotLimitsPatch {
  /** A number sets this Bot's cap; null goes back to the default. */
  readonly runsPerDay?: number | null;
  /** A number sets it, null turns the token cap off for this Bot, "default" goes back to the default. */
  readonly weightedTokensPerDay?: number | null | "default";
  /** Resume the routines the limit paused (Raise and resume). The new cap must be above today's count. */
  readonly resume?: boolean;
  /** Keep paused: hide the card; they still resume at midnight. */
  readonly acknowledge?: boolean;
}

/** `PUT /v1/bots/:botId/limits` body → the new config and the actions it asks for. */
export function patchBotLimits(config: LimitsConfig, botId: string, body: unknown, identity: string | null = null): LimitsPatchResult<{ readonly config: LimitsConfig; readonly resume: boolean; readonly acknowledge: boolean }> {
  if (!isRecord(body)) return { ok: false, error: "expected a JSON object" };
  // Another Bot's leftover on this slug is not a starting point.
  const previous = config.bots[botId];
  const { identity: _old, ...kept } = sameBot(previous, identity) ? previous! : {};
  const override: { runsPerDay?: number; weightedTokensPerDay?: number | null } = { ...kept };
  let resume = false;
  let acknowledge = false;
  for (const [key, value] of Object.entries(body)) {
    if (key === "runsPerDay") {
      if (value === null) delete override.runsPerDay;
      else if (runsValue(value) === null) return { ok: false, error: `runsPerDay must be ${describeRuns}, or null for the default` };
      else override.runsPerDay = value as number;
    } else if (key === "weightedTokensPerDay") {
      if (value === "default") delete override.weightedTokensPerDay;
      else if (value !== null && tokensValue(value) === null) return { ok: false, error: `weightedTokensPerDay must be ${describeTokens}, or "default"` };
      else override.weightedTokensPerDay = value as number | null;
    } else if (key === "resume") {
      if (typeof value !== "boolean") return { ok: false, error: "resume must be true or false" };
      resume = value;
    } else if (key === "acknowledge") {
      if (typeof value !== "boolean") return { ok: false, error: "acknowledge must be true or false" };
      acknowledge = value;
    } else return { ok: false, error: `unknown field ${key}` };
  }
  if (resume && acknowledge) return { ok: false, error: "resume and acknowledge are opposites: send one" };
  const bots = { ...config.bots };
  if (Object.keys(override).length === 0) delete bots[botId];
  else bots[botId] = identity === null ? override : { ...override, identity };
  return { ok: true, value: { config: { ...config, bots }, resume, acknowledge } };
}

// ---------------------------------------------------------------- the ledger

/**
 * `catch-up`: the launcher ran a missed routine once at its start ("Catch up on start", routines/catchUp.ts).
 * `clock`: the launcher ran a routine's occurrence no server time can name (routines/clock.ts `clockRunAt`).
 * T3 says `manual` for both.
 */
export type RunTrigger = "scheduled" | "webhook" | "manual" | "unknown" | "catch-up" | "clock";

/** Automatic work: routine fires and catch-ups. Your own Run now is not; an unknown fire counts (it is a safety cap). */
export const isAutomatic = (trigger: RunTrigger): boolean => trigger !== "manual";

export interface LedgerRun {
  /** `<taskId>:<epochMs>` (or `<taskId>:webhook:<runId>`, `<taskId>:gap:<n>`). */
  readonly key: string;
  readonly routineId: string;
  readonly runId: string | null;
  /** When it fired (ISO); null when only a count says it happened, some time unknown. */
  readonly at: string | null;
  readonly trigger: RunTrigger;
  /** Weighted tokens once the run settled with reported usage; null while unknown or not reported. */
  readonly weighted: number | null;
  /** The run settled (its tokens are final). */
  readonly settled: boolean;
}

export interface SeenRoutine {
  readonly runCount: number;
  readonly lastRunAt: string | null;
  readonly nextRunAt: string | null;
  readonly enabled: boolean;
  /** The schedule as JSON: a change re-arms it. */
  readonly schedule: string;
  /**
   * Since when the launcher knows it has been armed (ISO): when it saw it become enabled or
   * rescheduled, or, enabled at first sight, that first sight (what came before is unknown, so no
   * earlier slot is ever called missed). Null while it is paused. bot-web shows "Missed" only for
   * slots after this, and only when the launcher reported it.
   */
  readonly armedSince: string | null;
}

export interface PausedRoutine {
  readonly id: string;
  readonly title: string;
  /** T3's `updatedAt` right after the limit paused it: a different one means someone touched it. */
  readonly updatedAt: string;
}

export interface LimitPause {
  readonly at: string;
  /** The local day it belongs to: the next day resumes it. */
  readonly day: string;
  readonly metric: "runs" | "tokens";
  /** The count when it paused (runs, or weighted tokens). */
  readonly count: number;
  readonly cap: number;
  readonly routines: ReadonlyArray<PausedRoutine>;
  /** The last time it paused routines (a re-pause after a manual resume moves it). */
  readonly enforcedAt: string;
  /** "Keep paused": the card is dismissed (they still resume at midnight). */
  readonly acknowledgedAt: string | null;
}

export type LimitEvent =
  | {
      readonly key: string;
      readonly type: "paused";
      readonly at: string;
      readonly metric: "runs" | "tokens";
      readonly count: number;
      readonly cap: number;
      /** Titles of the routines it paused. */
      readonly routines: ReadonlyArray<string>;
    }
  | {
      readonly key: string;
      readonly type: "resumed";
      readonly at: string;
      readonly reason: "midnight" | "raised";
      /** The new cap, for "raised". */
      readonly cap: number | null;
      readonly routines: ReadonlyArray<string>;
      /** Paused by the limit, then changed by someone: left paused. */
      readonly kept: ReadonlyArray<string>;
    };

export interface BotLedger {
  readonly runs: ReadonlyArray<LedgerRun>;
  readonly seen: Readonly<Record<string, SeenRoutine>>;
  readonly pause: LimitPause | null;
  readonly events: ReadonlyArray<LimitEvent>;
  /** The Bot it was counted for (`LimitOverride.identity`): another Bot on the slug starts empty. */
  readonly identity?: string;
}

export interface LimitsLedger {
  readonly version: 1;
  readonly bots: Readonly<Record<string, BotLedger>>;
}

export const EMPTY_BOT_LEDGER: BotLedger = Object.freeze({ runs: [], seen: {}, pause: null, events: [] }) as BotLedger;
export const EMPTY_LEDGER: LimitsLedger = Object.freeze({ version: 1, bots: {} }) as LimitsLedger;

const TRIGGERS: ReadonlySet<string> = new Set(["scheduled", "webhook", "manual", "unknown", "catch-up", "clock"]);
const str = (value: unknown): value is string => typeof value === "string";
const strOrNull = (value: unknown): value is string | null => value === null || typeof value === "string";

function parseBotLedger(value: unknown): BotLedger {
  if (!isRecord(value)) return EMPTY_BOT_LEDGER;
  const runs = Array.isArray(value.runs)
    ? value.runs.filter((run): run is LedgerRun => isRecord(run) && str(run.key) && str(run.routineId) && strOrNull(run.runId) && strOrNull(run.at) && TRIGGERS.has(String(run.trigger)) && (run.weighted === null || typeof run.weighted === "number") && typeof run.settled === "boolean")
    : [];
  const seen: Record<string, SeenRoutine> = {};
  if (isRecord(value.seen)) {
    for (const [id, raw] of Object.entries(value.seen)) {
      if (isRecord(raw) && Number.isInteger(raw.runCount) && strOrNull(raw.lastRunAt) && strOrNull(raw.nextRunAt) && typeof raw.enabled === "boolean" && str(raw.schedule) && strOrNull(raw.armedSince)) seen[id] = raw as unknown as SeenRoutine;
    }
  }
  const pauseRaw = value.pause;
  const pause =
    isRecord(pauseRaw) && str(pauseRaw.at) && str(pauseRaw.day) && (pauseRaw.metric === "runs" || pauseRaw.metric === "tokens") && typeof pauseRaw.count === "number" && typeof pauseRaw.cap === "number" && Array.isArray(pauseRaw.routines) && str(pauseRaw.enforcedAt) && strOrNull(pauseRaw.acknowledgedAt)
      ? ({ ...pauseRaw, routines: pauseRaw.routines.filter((routine): routine is PausedRoutine => isRecord(routine) && str(routine.id) && str(routine.title) && str(routine.updatedAt)) } as unknown as LimitPause)
      : null;
  const events = Array.isArray(value.events) ? value.events.filter((event): event is LimitEvent => isRecord(event) && str(event.key) && str(event.at) && (event.type === "paused" || event.type === "resumed")) : [];
  return { runs, seen, pause, events, ...(typeof value.identity === "string" && IDENTITY.test(value.identity) ? { identity: value.identity } : {}) };
}

/** A stored ledger, validated (anything malformed is dropped). */
export function parseLimitsLedger(value: unknown): LimitsLedger {
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.bots)) return EMPTY_LEDGER;
  const bots: Record<string, BotLedger> = {};
  for (const [botId, raw] of Object.entries(value.bots)) bots[botId] = parseBotLedger(raw);
  return { version: 1, bots };
}

/** A routine row as the launcher reads it from T3 (`scheduledTasks.list`). */
export interface RoutineRow {
  readonly id: string;
  readonly title: string;
  readonly enabled: boolean;
  readonly schedule: unknown;
  readonly runCount: number;
  readonly lastRunAt: string | null;
  readonly nextRunAt: string | null;
  readonly updatedAt: string;
}

/** A routine run in a thread window (adapter `toRoutineRuns`), with its weighted tokens. */
export interface ObservedRun {
  readonly runId: string;
  readonly routineId: string;
  readonly trigger: RunTrigger;
  /** When the routine fired (the message id's epoch), ISO. */
  readonly firedAt: string | null;
  readonly settled: boolean;
  /** Weighted tokens (`runWeightedTokens`), null when the provider reported none. */
  readonly weighted: number | null;
}

/** Weighted tokens of a run's turns; null when no turn reported usage (ACP agents). */
export function runWeightedTokens(turns: ReadonlyArray<{ readonly tokens: UsageTokensView | null }>): number | null {
  const reported = turns.filter((turn) => turn.tokens !== null);
  if (reported.length === 0) return null;
  return Math.round(reported.reduce((total, turn) => total + weightedTokens(turn.tokens!), 0));
}

/** The ledger key of a fire: its routine and the epoch it fired at (equal in the message id and the row's lastRunAt). */
export const fireKey = (routineId: string, at: string | null, fallback: string): string => {
  const epoch = epochOf(at);
  return epoch === null ? `${routineId}:${fallback}` : `${routineId}:${epoch}`;
};

/** Within this of the row's previous `nextRunAt`, a fire the thread doesn't show was the schedule's. */
const SCHEDULED_SLACK_MS = 12 * 60_000;

/**
 * The ledger after one look at a Bot's routines (T3's rows) and the routine runs in its threads'
 * windows. Exact runs come from the windows (trigger and fire time from the message id; tokens
 * once settled); the rows' `runCount` covers fires the windows no longer show (a launcher that was
 * down): the newest at `lastRunAt`, any others at an unknown time, counted today only when the
 * previous look was today too. First sight of a routine records it without back-filling counts.
 */
export function observeBot(
  bot: BotLedger,
  input: { readonly routines: ReadonlyArray<RoutineRow>; readonly runs: ReadonlyArray<ObservedRun>; readonly nowMs: number; readonly timeZone: string },
): BotLedger {
  const nowIso = isoAt(input.nowMs);
  const today = localDay(input.nowMs, input.timeZone);
  const horizon = input.nowMs - KEEP_RUNS_MS;
  const byKey = new Map(bot.runs.map((run) => [run.key, run] as const));
  const ids = new Set(input.routines.map((routine) => routine.id));
  // 1. Exact runs from the windows.
  for (const observed of input.runs) {
    if (!ids.has(observed.routineId)) continue;
    const key = observed.trigger === "webhook" ? `${observed.routineId}:webhook:${observed.runId}` : fireKey(observed.routineId, observed.firedAt, `run:${observed.runId}`);
    const at = observed.firedAt;
    const known = byKey.get(key);
    if (known === undefined && (epochOf(at) ?? 0) < horizon) continue;
    byKey.set(key, {
      key,
      routineId: observed.routineId,
      runId: observed.runId,
      at: at ?? known?.at ?? null,
      // A catch-up or a clock run is the launcher's Run now: the window says `manual`, the ledger knows better.
      trigger: known?.trigger === "catch-up" || known?.trigger === "clock" ? known.trigger : observed.trigger,
      weighted: observed.settled ? observed.weighted : (known?.weighted ?? null),
      settled: observed.settled,
    });
  }
  // 2. Fires the rows count that the windows didn't show.
  const seen: Record<string, SeenRoutine> = {};
  for (const routine of input.routines) {
    const previous = bot.seen[routine.id];
    const schedule = JSON.stringify(routine.schedule ?? null);
    const armedSince = !routine.enabled
      ? null
      : previous === undefined || !previous.enabled || previous.schedule !== schedule || previous.armedSince === null
        ? nowIso
        : previous.armedSince;
    seen[routine.id] = { runCount: routine.runCount, lastRunAt: routine.lastRunAt, nextRunAt: routine.nextRunAt, enabled: routine.enabled, schedule, armedSince };
    if (previous === undefined || routine.runCount <= previous.runCount) continue;
    const delta = routine.runCount - previous.runCount;
    const since = epochOf(previous.lastRunAt) ?? Number.NEGATIVE_INFINITY;
    const exact = [...byKey.values()].filter((run) => run.routineId === routine.id && (epochOf(run.at) ?? Number.NEGATIVE_INFINITY) > since).length;
    let missing = delta - exact;
    if (missing <= 0) continue;
    const latestKey = fireKey(routine.id, routine.lastRunAt, `count:${routine.runCount}`);
    if (!byKey.has(latestKey)) {
      const last = epochOf(routine.lastRunAt);
      const previousNext = epochOf(previous.nextRunAt);
      const trigger: RunTrigger = last !== null && previousNext !== null && last >= previousNext && last - previousNext <= SCHEDULED_SLACK_MS ? "scheduled" : "unknown";
      byKey.set(latestKey, { key: latestKey, routineId: routine.id, runId: null, at: routine.lastRunAt, trigger, weighted: null, settled: true });
      missing -= 1;
    }
    // The rest happened between the two looks, at times nobody recorded.
    const sameDay = previous.lastRunAt !== null && routine.lastRunAt !== null && localDay(epochOf(previous.lastRunAt)!, input.timeZone) === today && localDay(epochOf(routine.lastRunAt)!, input.timeZone) === today;
    for (let index = 0; index < missing; index += 1) {
      const key = `${routine.id}:gap:${previous.runCount + index + 1}`;
      if (!byKey.has(key)) byKey.set(key, { key, routineId: routine.id, runId: null, at: sameDay ? routine.lastRunAt : null, trigger: "unknown", weighted: null, settled: true });
    }
  }
  const runs = [...byKey.values()].filter((run) => run.at === null || (epochOf(run.at) ?? 0) >= horizon).slice(-MAX_RUNS);
  const events = bot.events.filter((event) => (epochOf(event.at) ?? 0) >= input.nowMs - KEEP_EVENTS_MS).slice(-MAX_EVENTS);
  return { runs, seen, pause: bot.pause, events };
}

export interface DayCounts {
  readonly day: string;
  readonly automaticRuns: number;
  /** Your own Run now fires, for the record (never capped). */
  readonly manualRuns: number;
  /** Weighted tokens of today's automatic runs that reported usage. */
  readonly weightedTokens: number;
  /** Today's automatic runs whose tokens are not known (still running, or not reported). */
  readonly runsWithoutTokens: number;
}

export function dayCounts(bot: Pick<BotLedger, "runs">, options: { readonly nowMs: number; readonly timeZone: string }): DayCounts {
  const day = localDay(options.nowMs, options.timeZone);
  let automaticRuns = 0;
  let manualRuns = 0;
  let tokens = 0;
  let withoutTokens = 0;
  for (const run of bot.runs) {
    const at = epochOf(run.at);
    if (at === null || localDay(at, options.timeZone) !== day) continue;
    if (!isAutomatic(run.trigger)) {
      manualRuns += 1;
      continue;
    }
    automaticRuns += 1;
    if (run.weighted === null) withoutTokens += 1;
    else tokens += run.weighted;
  }
  return { day, automaticRuns, manualRuns, weightedTokens: tokens, runsWithoutTokens: withoutTokens };
}

export type LimitDecision =
  | { readonly type: "pause"; readonly metric: "runs" | "tokens"; readonly count: number; readonly cap: number; readonly routineIds: ReadonlyArray<string> }
  /** During today's pause, routines someone resumed fired again: pause them too. */
  | { readonly type: "extend"; readonly routineIds: ReadonlyArray<string>; readonly metric: "runs" | "tokens"; readonly count: number; readonly cap: number }
  | { readonly type: "resume"; readonly reason: "midnight"; readonly resume: ReadonlyArray<string>; readonly kept: ReadonlyArray<string> };

/** Which of a pause's routines to resume: still paused and untouched (or any still paused, when the owner asked). */
export function resumable(pause: Pick<LimitPause, "routines">, routines: ReadonlyArray<Pick<RoutineRow, "id" | "enabled" | "updatedAt">>, options: { readonly owner: boolean }): { readonly resume: ReadonlyArray<string>; readonly kept: ReadonlyArray<string> } {
  const byId = new Map(routines.map((routine) => [routine.id, routine] as const));
  const resume: Array<string> = [];
  const kept: Array<string> = [];
  for (const paused of pause.routines) {
    const routine = byId.get(paused.id);
    if (routine === undefined || routine.enabled) continue;
    if (options.owner || routine.updatedAt === paused.updatedAt) resume.push(paused.id);
    else kept.push(paused.id);
  }
  return { resume, kept };
}

/** Over a cap today? The runs cap first, then tokens. */
export function overCap(counts: DayCounts, limits: LimitValues): { readonly metric: "runs" | "tokens"; readonly count: number; readonly cap: number } | null {
  if (counts.automaticRuns >= limits.runsPerDay) return { metric: "runs", count: counts.automaticRuns, cap: limits.runsPerDay };
  if (limits.weightedTokensPerDay !== null && counts.weightedTokens >= limits.weightedTokensPerDay) return { metric: "tokens", count: counts.weightedTokens, cap: limits.weightedTokensPerDay };
  return null;
}

/** What the launcher does for one Bot now, if anything. */
export function limitDecision(
  bot: BotLedger,
  limits: LimitValues,
  routines: ReadonlyArray<RoutineRow>,
  options: { readonly nowMs: number; readonly timeZone: string },
): LimitDecision | null {
  const day = localDay(options.nowMs, options.timeZone);
  const enabled = routines.filter((routine) => routine.enabled).map((routine) => routine.id);
  if (bot.pause !== null) {
    if (bot.pause.day !== day) return { type: "resume", reason: "midnight", ...resumable(bot.pause, routines, { owner: false }) };
    const enforced = epochOf(bot.pause.enforcedAt) ?? 0;
    const firedSince = bot.runs.some((run) => isAutomatic(run.trigger) && (epochOf(run.at) ?? 0) > enforced);
    const over = firedSince && enabled.length > 0 ? overCap(dayCounts(bot, options), limits) : null;
    // Today's count now (one more run than at the pause): the card and the event say so.
    if (over !== null) return { type: "extend", routineIds: enabled, ...over };
    return null;
  }
  const over = overCap(dayCounts(bot, options), limits);
  if (over === null || enabled.length === 0) return null;
  return { type: "pause", ...over, routineIds: enabled };
}

/** Unique within a Bot's events (time plus how many came before). */
const eventKey = (type: string, nowMs: number, bot: Pick<BotLedger, "events">) => `${type}:${nowMs}:${bot.events.length}`;

/** The ledger after the limit paused `paused` (each with T3's `updatedAt` from `setEnabled`). */
export function recordPause(bot: BotLedger, decision: Extract<LimitDecision, { type: "pause" | "extend" }>, paused: ReadonlyArray<PausedRoutine>, options: { readonly nowMs: number; readonly timeZone: string }): BotLedger {
  const at = isoAt(options.nowMs);
  if (decision.type === "extend" && bot.pause !== null) {
    const ids = new Set(paused.map((routine) => routine.id));
    return {
      ...bot,
      pause: { ...bot.pause, metric: decision.metric, count: decision.count, cap: decision.cap, routines: [...bot.pause.routines.filter((routine) => !ids.has(routine.id)), ...paused], enforcedAt: at, acknowledgedAt: null },
      events: [...bot.events, { key: eventKey("paused", options.nowMs, bot), type: "paused", at, metric: decision.metric, count: decision.count, cap: decision.cap, routines: paused.map((routine) => routine.title) }],
    };
  }
  if (decision.type !== "pause") return bot;
  return {
    ...bot,
    pause: { at, day: localDay(options.nowMs, options.timeZone), metric: decision.metric, count: decision.count, cap: decision.cap, routines: paused, enforcedAt: at, acknowledgedAt: null },
    events: [...bot.events, { key: eventKey("paused", options.nowMs, bot), type: "paused", at, metric: decision.metric, count: decision.count, cap: decision.cap, routines: paused.map((routine) => routine.title) }],
  };
}

/** The ledger after a resume: the pause ends, an event says what came back and what stayed paused. */
export function recordResume(bot: BotLedger, input: { readonly reason: "midnight" | "raised"; readonly cap: number | null; readonly resumed: ReadonlyArray<string>; readonly kept: ReadonlyArray<string> }, nowMs: number): BotLedger {
  if (bot.pause === null) return bot;
  const title = (id: string) => bot.pause!.routines.find((routine) => routine.id === id)?.title ?? id;
  return {
    ...bot,
    pause: null,
    events: [...bot.events, { key: eventKey("resumed", nowMs, bot), type: "resumed", at: isoAt(nowMs), reason: input.reason, cap: input.cap, routines: input.resumed.map(title), kept: input.kept.map(title) }],
  };
}

export const acknowledgePause = (bot: BotLedger, nowMs: number): BotLedger => (bot.pause === null ? bot : { ...bot, pause: { ...bot.pause, acknowledgedAt: isoAt(nowMs) } });

/** A run a handoff (or its answer) started in a Bot's chat, from the launcher's handoff ledger: automatic work. */
export interface HandoffRun {
  /** `handoff:<record id>` or `answer:<record id>`. */
  readonly key: string;
  readonly runId: string;
  /** When it started (ISO). */
  readonly at: string;
}

/** The pseudo routine id handoff runs are kept under in a Bot's limits ledger (never a T3 routine). */
export const HANDOFF_ROUTINE_ID = "handoff";

/**
 * Handoff and result runs count against the receiver's automatic work (docs/hld/handoffs-rooms.md
 * §2.9): each is kept once, by its key, like a routine fire (trigger `unknown`: automatic, its
 * tokens not known). The same ledger object when nothing is new.
 */
export function withHandoffRuns(bot: BotLedger, runs: ReadonlyArray<HandoffRun>, nowMs: number): BotLedger {
  const known = new Set(bot.runs.map((run) => run.key));
  const horizon = nowMs - KEEP_RUNS_MS;
  const added = runs.filter((run) => !known.has(run.key) && (epochOf(run.at) ?? 0) >= horizon);
  if (added.length === 0) return bot;
  const fresh: ReadonlyArray<LedgerRun> = added.map((run) => ({ key: run.key, routineId: HANDOFF_ROUTINE_ID, runId: run.runId, at: run.at, trigger: "unknown", weighted: null, settled: true }));
  return { ...bot, runs: [...bot.runs, ...fresh].slice(-MAX_RUNS) };
}

/** Drops Bots that are gone (their routines can't run any more). */
export function pruneLedger(ledger: LimitsLedger, botIds: ReadonlySet<string>): LimitsLedger {
  const bots = Object.fromEntries(Object.entries(ledger.bots).filter(([botId]) => botIds.has(botId)));
  return Object.keys(bots).length === Object.keys(ledger.bots).length ? ledger : { version: 1, bots };
}

/** New events in `next` that `previous` didn't have, oldest first (for pushes: limit hit, resumed). */
export function newLimitEvents(previous: BotLedger | undefined, next: BotLedger): ReadonlyArray<LimitEvent> {
  const known = new Set((previous?.events ?? []).map((event) => event.key));
  return next.events.filter((event) => !known.has(event.key));
}

// ---------------------------------------------------------------- what the API serves

export interface BotLimitsStatus {
  readonly botId: string;
  readonly limits: LimitValues;
  /** This Bot's own setting, when it has one. */
  readonly override: LimitOverride | null;
  readonly today: DayCounts;
  /** Today's pause, when the limit paused its routines. */
  readonly pause: LimitPause | null;
  /** The launcher's next local midnight (ISO): counts reset and the pause ends. */
  readonly resetsAt: string;
  /** Pauses and resumes of the last week, oldest first: chips in the chat. */
  readonly events: ReadonlyArray<LimitEvent>;
  /** When the launcher saw each routine armed (enabled or rescheduled), for missed slots. */
  readonly armedSince: Readonly<Record<string, string | null>>;
  /** Each routine's latest catch-up run in the ledger (ISO), from "Catch up on start". */
  readonly caughtUp: Readonly<Record<string, string>>;
  /** What each routine's runs cost (costs.ts), by routine id; absent from launchers before it. */
  readonly routineCosts?: Readonly<Record<string, RoutineCost>>;
  /** The last seven days' routine runs and tokens, on the owner's clock; absent from launchers before it. */
  readonly week?: WeekTotals;
}

export interface LimitsWorkerStatus {
  /** running: enforcing; starting: no look at T3 yet; error: the last look failed; off: not started (a sidecar without it). */
  readonly state: "running" | "starting" | "error" | "off";
  readonly lastCycleAt: string | null;
  readonly error: string | null;
}

export interface LimitsOverview {
  readonly version: 1;
  /** The launcher's IANA time zone (the T3 server's clock: same host). */
  readonly timeZone: string;
  readonly day: string;
  readonly resetsAt: string;
  readonly defaults: LimitValues;
  readonly worker: LimitsWorkerStatus;
  /** A limits file the launcher can't use (damaged, left as it is): nothing is counted or paused. */
  readonly problem?: string | null;
  readonly bots: ReadonlyArray<BotLimitsStatus>;
}

export type BotLimitsResponse = BotLimitsStatus & { readonly timeZone: string; readonly worker: LimitsWorkerStatus; readonly problem?: string | null };

export function botLimitsStatus(
  botId: string,
  config: LimitsConfig,
  bot: BotLedger | undefined,
  options: { readonly nowMs: number; readonly timeZone: string; /** The owner's calendar for the week (the routine clock's zone); default `timeZone`. */ readonly weekTimeZone?: string },
  identity: string | null = null,
): BotLimitsStatus {
  // Only what was kept for THIS Bot (R3-015): a deleted Bot's counts and caps on the slug don't count.
  const ledger = sameBot(bot, identity) ? bot! : EMPTY_BOT_LEDGER;
  const entry = config.bots[botId];
  const today = localDay(options.nowMs, options.timeZone);
  return {
    botId,
    limits: effectiveLimits(config, botId, identity),
    override: sameBot(entry, identity) ? entry! : null,
    today: dayCounts(ledger, options),
    pause: ledger.pause !== null && ledger.pause.day === today ? ledger.pause : null,
    resetsAt: isoAt(nextLocalMidnight(options.nowMs, options.timeZone)),
    events: ledger.events,
    armedSince: Object.fromEntries(Object.entries(ledger.seen).map(([id, seen]) => [id, seen.armedSince] as const)),
    caughtUp: caughtUpRuns(ledger),
    routineCosts: routineCosts(ledger, { nowMs: options.nowMs, timeZone: options.weekTimeZone ?? options.timeZone }),
    week: weekTotals(ledger, { nowMs: options.nowMs, timeZone: options.weekTimeZone ?? options.timeZone }),
  };
}

/** Each routine's latest catch-up run (ISO). */
function caughtUpRuns(bot: Pick<BotLedger, "runs">): Record<string, string> {
  const latest: Record<string, string> = {};
  for (const run of bot.runs) {
    if (run.trigger !== "catch-up" || run.at === null) continue;
    if (!(run.routineId in latest) || (epochOf(run.at) ?? 0) > (epochOf(latest[run.routineId]) ?? 0)) latest[run.routineId] = run.at;
  }
  return latest;
}

/**
 * The ledger after the launcher ran a missed routine once at its start (T3's Run now: `at` is the
 * row's `lastRunAt` after it, the epoch in its message id): automatic work, counted today. The
 * window's later look at the run keeps the trigger and adds its tokens.
 */
export function recordCatchUp(bot: BotLedger, run: { readonly routineId: string; readonly at: string }, trigger: "catch-up" | "clock" = "catch-up"): BotLedger {
  const key = fireKey(run.routineId, run.at, trigger);
  const runs = bot.runs.filter((existing) => existing.key !== key);
  const caught: LedgerRun = { key, routineId: run.routineId, runId: null, at: run.at, trigger, weighted: null, settled: true };
  return { ...bot, runs: [...runs, caught].slice(-MAX_RUNS) };
}

/** The ledger after the launcher ran an occurrence no server time can name (routines/clock.ts "run"): automatic work, like a catch-up. */
export const recordClockRun = (bot: BotLedger, run: { readonly routineId: string; readonly at: string }): BotLedger => recordCatchUp(bot, run, "clock");

// ---------------------------------------------------------------- words

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
const capText = (metric: "runs" | "tokens", count: number) => (metric === "runs" ? `${plural(count, "run")} today` : `${plural(Math.round(count), "weighted token")} today`);

/** The cap to offer on "Raise to N and resume": half again, and above today's count. */
/**
 * The cap to offer on "Raise to N and resume", from TODAY's count (`liveCount`, which grows while
 * a resumed routine runs again) with room to spare: runs max(count + 24, cap × 1.5), tokens
 * max(count × 1.5, cap × 1.5). Always above the count, so the launcher never refuses it.
 */
export function suggestedRaise(pause: Pick<LimitPause, "metric" | "count" | "cap">, liveCount: number = pause.count): number {
  const count = Math.ceil(Math.max(pause.count, liveCount));
  if (pause.metric === "runs") return Math.min(Math.max(count + 24, Math.ceil(pause.cap * 1.5)), MAX_RUNS_PER_DAY);
  return Math.min(Math.max(Math.ceil(count * 1.5), Math.ceil(pause.cap * 1.5), count + 1), MAX_WEIGHTED_TOKENS_PER_DAY);
}

/** Today's count for the pause's metric: the live one when the status carries it. */
const liveCountOf = (pause: Pick<LimitPause, "metric" | "count">, today: DayCounts | undefined): number =>
  Math.max(pause.count, today ? (pause.metric === "runs" ? today.automaticRuns : today.weightedTokens) : 0);

export interface LimitCard {
  /** "Paused automatic work: 48 runs today". */
  readonly title: string;
  readonly body: string;
  readonly keepLabel: string;
  readonly raiseLabel: string;
  /** The PUT body for Raise and resume (just `resume` when the cap was already raised above today's count). */
  readonly raise: { readonly runsPerDay: number; readonly resume: true } | { readonly weightedTokensPerDay: number; readonly resume: true } | { readonly resume: true };
}

/** The details card for today's pause, or null (none, or Keep paused dismissed it). */
export function limitCard(status: Pick<BotLimitsStatus, "pause" | "resetsAt"> & Partial<Pick<BotLimitsStatus, "limits" | "today">>, formatTime: (iso: string) => string): LimitCard | null {
  const pause = status.pause;
  if (pause === null || pause.acknowledgedAt !== null) return null;
  const live = liveCountOf(pause, status.today);
  const names = pause.routines.map((routine) => routineTitle(routine.title));
  const which = names.length === 0 ? "No routine was running" : names.length === 1 ? `${names[0]} is paused` : `${names.length} routines are paused`;
  const card = {
    title: `Paused automatic work: ${capText(pause.metric, live)}`,
    body: `${which} until ${formatTime(status.resetsAt)}, when the count starts again. Your own messages still go through.`,
    keepLabel: "Keep paused",
  };
  // The cap was raised since (Settings, another device) above the count: resuming is all it takes.
  const current = status.limits ? (pause.metric === "runs" ? status.limits.runsPerDay : status.limits.weightedTokensPerDay) : null;
  if (current !== null && current > live) return { ...card, raiseLabel: `Resume (the cap is ${current.toLocaleString("en-US")} now)`, raise: { resume: true } };
  const to = suggestedRaise(pause, live);
  return {
    ...card,
    raiseLabel: `Raise to ${to.toLocaleString("en-US")} and resume`,
    raise: pause.metric === "runs" ? { runsPerDay: to, resume: true } : { weightedTokensPerDay: to, resume: true },
  };
}

/** From this share of a cap the routines block says the day's count (simplify-v04 change 2). */
export const USAGE_LINE_FROM = 0.75;

/**
 * Whether the routines block shows the day's count: from 75% of either cap (the limit card covers
 * 100%), and always while something is wrong with the counting (a problem, the worker not running),
 * which the line says. "0 of 48 automatic runs today" at rest is noise.
 */
export function usageLineShown(status: Pick<BotLimitsStatus, "today" | "limits">, counting: { readonly problem: boolean; readonly running: boolean }): boolean {
  if (counting.problem || !counting.running) return true;
  const runs = status.limits.runsPerDay > 0 && status.today.automaticRuns >= USAGE_LINE_FROM * status.limits.runsPerDay;
  const tokens = status.limits.weightedTokensPerDay !== null && status.limits.weightedTokensPerDay > 0 && status.today.weightedTokens >= USAGE_LINE_FROM * status.limits.weightedTokensPerDay;
  return runs || tokens;
}

/** "12 of 48 automatic runs today" for the routines block. */
export function usageLine(status: Pick<BotLimitsStatus, "today" | "limits">): string {
  const runs = `${status.today.automaticRuns} of ${status.limits.runsPerDay} automatic runs today`;
  if (status.limits.weightedTokensPerDay === null) return runs;
  return `${runs} · ${Math.round(status.today.weightedTokens).toLocaleString("en-US")} of ${status.limits.weightedTokensPerDay.toLocaleString("en-US")} weighted tokens`;
}

/** One line per event, for a push or a log: "Paused automatic work: 48 runs today (Morning scan)". */
export function limitEventText(event: LimitEvent): string {
  if (event.type === "paused") {
    const which = event.routines.length > 0 ? ` (${event.routines.map(routineTitle).join(", ")})` : "";
    return `Paused automatic work: ${capText(event.metric, event.count)}${which}`;
  }
  const why = event.reason === "midnight" ? "a new day" : `limit raised to ${event.cap ?? "more"}`;
  const kept = event.kept.length > 0 ? `; ${event.kept.map(routineTitle).join(", ")} stayed paused (changed while paused)` : "";
  return `Resumed automatic work: ${why}${kept}`;
}

/** Chat chips for the limit's pauses and resumes (`FeedOptions.events`). */
export function limitFeedEvents(events: ReadonlyArray<LimitEvent>): ReadonlyArray<FeedEvent> {
  return events.map((event): FeedEvent =>
    event.type === "paused"
      ? {
          key: `limit:${event.key}`,
          at: event.at,
          icon: "limit",
          text: "Paused automatic work:",
          strong: capText(event.metric, event.count),
          detail: event.routines.length > 0 ? event.routines.map(routineTitle).join(", ") : null,
          more: `The daily cap is ${event.metric === "runs" ? plural(event.cap, "automatic run") : plural(event.cap, "weighted token")}. Routines resume at midnight; your own messages still go through.`,
          tone: "warn",
          tag: "limit",
        }
      : {
          key: `limit:${event.key}`,
          at: event.at,
          icon: "limit",
          text: event.reason === "midnight" ? "Resumed automatic work" : "Raised the limit and resumed",
          strong: event.reason === "raised" && event.cap !== null ? `${event.cap.toLocaleString("en-US")} a day` : null,
          detail: event.kept.length > 0 ? `${event.kept.map(routineTitle).join(", ")} stayed paused` : null,
          more: event.kept.length > 0 ? "Routines changed while paused stay paused: resume them in the Bot's details." : null,
          tone: "default",
          tag: "limit",
        },
  );
}

// ---------------------------------------------------------------- the plan window

export interface PlanNotice {
  /** warn: a window is at 80% or more; ok: below; not-reported: this login reports no windows (Bedrock, API keys); none: no plan data. */
  readonly state: "warn" | "ok" | "not-reported" | "none";
  readonly window: PlanWindowView | null;
  /** "Claude Max". */
  readonly label: string | null;
  /** "82% of this week's plan used", "Plan usage: not reported". */
  readonly text: string;
  /** "Resets Fri 9:00 AM. Routines may stop at the limit; your own messages too." */
  readonly detail: string | null;
}

const WINDOW_WORDS: Readonly<Record<string, string>> = { session: "this session's", weekly: "this week's", monthly: "this month's" };

/**
 * The plan-window warning for Bots: the window with the highest use at or above 80% (any kind:
 * the 5-hour session window runs out first), else the meter's own. Bedrock and API-key logins
 * report no windows: "not reported", never a guess.
 */
export function planNotice(plan: PlanUsageView | null, options: { readonly preferInstanceIds?: ReadonlyArray<string>; readonly formatTime?: (iso: string) => string; readonly warnPercent?: number } = {}): PlanNotice {
  const meter = selectPlanMeter(plan, options.preferInstanceIds ? { preferInstanceIds: options.preferInstanceIds } : {});
  if (meter === null) return { state: "none", window: null, label: null, text: "Plan usage: not reported", detail: null };
  if (meter.windows.length === 0) {
    return { state: "not-reported", window: null, label: meter.label, text: "Plan usage: not reported", detail: meter.note };
  }
  const warnAt = options.warnPercent ?? PLAN_WARN_PERCENT;
  const hot = meter.windows.filter((window) => window.usedPercent >= warnAt).toSorted((a, b) => b.usedPercent - a.usedPercent)[0] ?? null;
  const window = hot ?? meter.window ?? meter.windows[0]!;
  const share = `${Math.round(window.usedPercent)}% of ${WINDOW_WORDS[window.kind] ?? `the ${window.label}`} plan used`;
  const resets = window.resetsAt ? `Resets ${options.formatTime ? options.formatTime(window.resetsAt) : window.resetsAt}.` : null;
  if (hot === null) return { state: "ok", window, label: meter.label, text: share, detail: resets };
  return {
    state: "warn",
    window,
    label: meter.label,
    text: share,
    detail: `${resets ? `${resets} ` : ""}At the limit, routines stop with a plan-limit notice, and so do your own messages.`,
  };
}

/** A chat chip for a plan window at 80% or more, placed when this browser first saw it (stable per window). */
export function planWarningEvent(notice: PlanNotice, firstSeenAt: string): FeedEvent | null {
  if (notice.state !== "warn" || notice.window === null) return null;
  return {
    key: `plan:${notice.window.id}:${notice.window.resetsAt ?? "open"}`,
    at: firstSeenAt,
    icon: "limit",
    text: notice.label ? `${notice.label}:` : "Plan:",
    strong: notice.text,
    detail: null,
    more: notice.detail,
    tone: "warn",
    tag: "plan-warning",
  };
}
