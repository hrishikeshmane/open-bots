/**
 * Does what the Bots have planned this week fit in the plan? (settings-plus §1.9, #29). An
 * ESTIMATE from past runs, never a promise. Pure.
 *
 *   usageForecast(input)   the routine runs due before the weekly window resets, each priced at
 *                          its routine's 7-day average, turned into percent points of the plan by
 *                          the host ratio; null when there is no weekly window to forecast
 *   usedSplit(input)       the week's used percent split into your Bots and everything else
 *   botsWeighted(...)      the Bots' weighted tokens in T3's usage summary (the split's numerator)
 *
 * Where each number comes from (docs/dev/usage-forecast.md):
 * - `used`: T3's plan probe (the provider's own number for the weekly window), real.
 * - a routine's cost: the launcher's ledger (limits `routineCosts`): the average weighted tokens
 *   of its settled runs in the last seven days that reported tokens. Real per run; the average is
 *   what we assume the next run costs.
 * - the host ratio: `used` ÷ the weighted tokens T3's transcript scan found for the provider on
 *   this computer since the window began. The provider reports one percentage, not tokens, so
 *   this ratio is how many plan points a weighted token costs HERE. Use on other computers or
 *   the provider's own apps moves `used` but not the scan, so the ratio runs high then and the
 *   estimate errs towards "may not fit".
 */
import type { PlanWindowView, UsageSummaryView } from "@open-bots/t3-adapter/types";

import type { RoutineCost } from "../limits/costs.ts";
import type { RoutineClockEntry } from "../routines/clock.ts";
import { upcomingRuns, type UpcomingRoutine } from "../routines/week.ts";
import { pathWithin, weightedTokens } from "./tokens.ts";

/** Every run of a routine that fires every minute for a week (T3's floor), so no run is dropped. */
const MAX_RUNS = 7 * 24 * 60;

export interface ForecastInput {
  readonly nowMs: number;
  /** The plan's weekly window (T3's plan probe); anything else (null, a session window) has no forecast. */
  readonly window: PlanWindowView | null;
  /** The Bots' routines (T3's scheduled tasks), paused ones included: they plan nothing. */
  readonly routines: ReadonlyArray<UpcomingRoutine & { readonly id: string }>;
  /** Each routine's cost (the launcher's `routineCosts`), by routine id; a routine absent has no history. */
  readonly costs: Readonly<Record<string, Pick<RoutineCost, "average">>>;
  /** All weighted tokens of the window's provider on this computer since the window began (`summaryWeighted`), when read. */
  readonly hostWeighted: number | null;
  /** The launcher's (server's) zone, for fixed-time routines (`upcomingRuns`). */
  readonly serverZone: string | null;
  /** The launcher's routine clock records, by routine id. */
  readonly entries?: Readonly<Record<string, Pick<RoutineClockEntry, "when" | "timeZone" | "state">>>;
}

/**
 * Why `planned` is or isn't a number:
 *   estimate     priced from past runs (`unmeasured` > 0: a lower bound, some routines have no history)
 *   nothing-due  no routine runs before the reset: nothing is planned (a fact, not an estimate)
 *   no-history   routines are due, but none has a run that reported tokens yet
 *   no-ratio     T3's scan has no tokens for this window yet, so a token can't be turned into plan points
 */
export type ForecastBasis = "estimate" | "nothing-due" | "no-history" | "no-ratio";

export interface UsageForecast {
  readonly basis: ForecastBasis;
  /** Percent points of the weekly plan the due runs are expected to use; null when it can't be told. */
  readonly planned: number | null;
  /** Percent points used so far (the provider's number). */
  readonly used: number;
  /** Percent points left (100 − used, never below 0). */
  readonly left: number;
  /** `planned` ≤ `left`; null when `planned` is. At the limit with anything due, false. */
  readonly fits: boolean | null;
  /** How far `planned` goes past `left` (0 when it fits or isn't known). */
  readonly over: number;
  readonly atLimit: boolean;
  /** When the window resets (epoch ms). */
  readonly resetsAtMs: number;
  /** Routine runs due before the reset. */
  readonly runs: number;
  /** Of those, runs whose routine has a 7-day average (the priced ones). */
  readonly pricedRuns: number;
  /** Routines due before the reset with no cost history yet: `planned` leaves them out. */
  readonly unmeasured: ReadonlyArray<string>;
}

/** The weekly window's reset (epoch ms) when it is a weekly window that hasn't reset yet, else null. */
export function weeklyReset(window: PlanWindowView | null, nowMs: number): number | null {
  if (window === null || window.kind !== "weekly" || !window.resetsAt) return null;
  const at = Date.parse(window.resetsAt);
  return Number.isFinite(at) && at > nowMs ? at : null;
}

const clampPercent = (value: number) => Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));

export function usageForecast(input: ForecastInput): UsageForecast | null {
  const resetsAtMs = weeklyReset(input.window, input.nowMs);
  if (resetsAtMs === null || input.window === null) return null;
  const used = clampPercent(input.window.usedPercent);
  const left = 100 - used;
  const atLimit = left <= 0;
  let runs = 0;
  let pricedRuns = 0;
  let weighted = 0;
  const unmeasured: Array<string> = [];
  for (const routine of input.routines) {
    const due = upcomingRuns(routine, { nowMs: input.nowMs, serverZone: input.serverZone, entry: input.entries?.[routine.id] ?? null, untilMs: resetsAtMs - 1, max: MAX_RUNS }).length;
    if (due === 0) continue;
    runs += due;
    const average = input.costs[routine.id]?.average ?? null;
    if (average === null || !Number.isFinite(average) || average < 0) {
      unmeasured.push(routine.id);
      continue;
    }
    pricedRuns += due;
    weighted += due * average;
  }
  const base = { used, left, atLimit, resetsAtMs, runs, pricedRuns, unmeasured };
  if (runs === 0) return { ...base, basis: "nothing-due", planned: 0, fits: true, over: 0 };
  if (pricedRuns === 0) return { ...base, basis: "no-history", planned: null, fits: atLimit ? false : null, over: 0 };
  const host = input.hostWeighted;
  // A ratio needs both sides: plan points used and the tokens that used them.
  if (host === null || !Number.isFinite(host) || host <= 0 || used <= 0) return { ...base, basis: "no-ratio", planned: null, fits: atLimit ? false : null, over: 0 };
  const planned = (weighted * used) / host;
  return { ...base, basis: "estimate", planned, fits: planned <= left && !(atLimit && planned > 0), over: Math.max(0, planned - left) };
}

/** The Bots' weighted tokens in T3's usage summary: buckets under the bots config dirs, of `provider`, from `sinceDay`. */
export function botsWeighted(summary: UsageSummaryView, botsDirs: ReadonlyArray<string | null | undefined>, options: { readonly provider: string; readonly sinceDay?: string }): number {
  const dirs = botsDirs.filter((dir): dir is string => typeof dir === "string" && dir.trim() !== "");
  return summary.buckets
    .filter((bucket) => bucket.provider === options.provider && (options.sinceDay === undefined || bucket.day >= options.sinceDay))
    .filter((bucket) => bucket.sourcePath !== null && dirs.some((dir) => pathWithin(bucket.sourcePath!, dir)))
    .reduce((total, bucket) => total + weightedTokens(bucket.tokens), 0);
}

export interface UsedSplit {
  /** Percent points of the plan your Bots used (estimate: their share of this computer's tokens). */
  readonly bots: number;
  /** The rest of `used`: your own sessions here, and use elsewhere on the same plan. */
  readonly other: number;
}

/**
 * The used percent split by token share (the same host ratio as the forecast). Null when the scan
 * has nothing to split by: then only the total is shown.
 */
export function usedSplit(input: { readonly used: number; readonly botsWeighted: number | null; readonly hostWeighted: number | null }): UsedSplit | null {
  const used = clampPercent(input.used);
  const { botsWeighted: bots, hostWeighted: host } = input;
  if (bots === null || host === null || !Number.isFinite(bots) || !Number.isFinite(host) || host <= 0 || bots < 0) return null;
  // The scan and the probe count differently: the Bots never exceed the whole.
  const share = used * Math.min(1, bots / host);
  return { bots: share, other: used - share };
}

/**
 * Whole percents for a legend that add up: the Bots' and the rest's rounded so they sum to the
 * rounded total, and the planned share rounded up from any part of a point ("<1" is a 1).
 */
export function roundedShares(split: UsedSplit | null, used: number, planned: number | null): { readonly used: number; readonly bots: number | null; readonly other: number | null; readonly planned: number | null } {
  const total = Math.round(clampPercent(used));
  const bots = split === null ? null : Math.min(total, Math.round(split.bots));
  return { used: total, bots, other: bots === null ? null : total - bots, planned: planned === null ? null : planned > 0 && planned < 1 ? 1 : Math.round(planned) };
}
