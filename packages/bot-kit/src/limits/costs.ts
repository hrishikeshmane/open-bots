/**
 * Cost per routine (research 25 §5 #11): what each routine's runs cost, from the ledger the
 * launcher already keeps for the cap (`LedgerRun.weighted`, per run, by routine). Pure and
 * dependency-free (the launcher runs it under Node's type stripping).
 *
 *   routineCosts(bot, { nowMs, timeZone })  per routine: the last settled run's weighted tokens,
 *                                           the average over the last seven days, run counts
 *   weekTotals(bot, { nowMs, timeZone })    the last seven local days (today and the six before,
 *                                           on `timeZone`'s calendar): runs and weighted tokens
 *   costLine(cost) / weekLine(week)         "12.4k tokens · avg 9.8k", "This week: 23 runs · 184k tokens"
 *   costShort(cost) / costTitle(cost)       "12.4k · avg 9.8k" (a phone's calendar), the tooltip's words
 *
 * Every trigger counts (a routine's fires, catch-ups and your own Run now are all its runs).
 * Averages and the last cost use settled runs that reported tokens only: a run still going, or on
 * an agent that reports none (ACP), is never a 0. No such run: null, which reads "—".
 */
import { dayKey, epochOf, isoAt } from "../chat/format.ts";

/** The pseudo routine of handoff runs (index.ts HANDOFF_ROUTINE_ID): no routine's cost. */
const HANDOFF = "handoff";

/** The days the costs look back over (today and the six before). */
export const COST_WEEK_DAYS = 7;

interface CostRun {
  readonly routineId: string;
  readonly at: string | null;
  readonly weighted: number | null;
  readonly settled: boolean;
}

export interface RoutineCost {
  /** The newest run's time (ISO), settled or not. */
  readonly lastRunAt: string | null;
  /** Weighted tokens of the newest settled run; null while it reported none (or none settled). */
  readonly last: number | null;
  /** The average weighted tokens of the last seven days' settled runs that reported tokens; null when there are none. */
  readonly average: number | null;
  /** Its runs in the last seven days (every trigger). */
  readonly runs: number;
  /** …of which settled with tokens (the average's runs). */
  readonly measured: number;
}

export interface WeekTotals {
  /** The first and last local day of the window (YYYY-MM-DD). */
  readonly from: string;
  readonly to: string;
  /** The calendar the days are on (the owner's). */
  readonly timeZone: string;
  /** Routine runs in the window (every trigger; handoff runs are not routines). */
  readonly runs: number;
  /** Weighted tokens of those runs that reported them. */
  readonly weightedTokens: number;
  /** Runs whose tokens are not known (still running, or not reported). */
  readonly runsWithoutTokens: number;
}

/** The YYYY-MM-DD `back` calendar days before `day` (pure calendar math: no DST in it). */
export function daysBefore(day: string, back: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return isoAt(Date.UTC(year, month - 1, date - back)).slice(0, 10);
}

/** Today and the six local days before it, on `timeZone`'s calendar. */
export function weekDays(nowMs: number, timeZone: string): ReadonlySet<string> {
  const today = dayKey(nowMs, timeZone);
  return new Set(Array.from({ length: COST_WEEK_DAYS }, (_, index) => daysBefore(today, index)));
}

const inWeek = (run: CostRun, days: ReadonlySet<string>, timeZone: string, nowMs: number): boolean => {
  const at = epochOf(run.at);
  return at !== null && at <= nowMs && days.has(dayKey(at, timeZone));
};

const measuredOf = (run: CostRun): number | null => (run.settled && run.weighted !== null && Number.isFinite(run.weighted) ? run.weighted : null);

/** Each routine's cost, by routine id (routines with no run in the ledger are absent). */
export function routineCosts(bot: { readonly runs: ReadonlyArray<CostRun> }, options: { readonly nowMs: number; readonly timeZone: string }): Readonly<Record<string, RoutineCost>> {
  const days = weekDays(options.nowMs, options.timeZone);
  const byRoutine = new Map<string, Array<CostRun>>();
  for (const run of bot.runs) {
    if (run.routineId === HANDOFF) continue;
    const list = byRoutine.get(run.routineId) ?? [];
    list.push(run);
    byRoutine.set(run.routineId, list);
  }
  const out: Record<string, RoutineCost> = {};
  for (const [routineId, runs] of byRoutine) {
    // Newest first by time; a run with no known time is the oldest.
    const sorted = runs.toSorted((a, b) => (epochOf(b.at) ?? Number.NEGATIVE_INFINITY) - (epochOf(a.at) ?? Number.NEGATIVE_INFINITY));
    const newestSettled = sorted.find((run) => run.settled && epochOf(run.at) !== null) ?? null;
    const week = runs.filter((run) => inWeek(run, days, options.timeZone, options.nowMs));
    const measured = week.map(measuredOf).filter((value): value is number => value !== null);
    out[routineId] = {
      lastRunAt: sorted.find((run) => epochOf(run.at) !== null)?.at ?? null,
      last: newestSettled === null ? null : measuredOf(newestSettled),
      average: measured.length === 0 ? null : Math.round(measured.reduce((sum, value) => sum + value, 0) / measured.length),
      runs: week.length,
      measured: measured.length,
    };
  }
  return out;
}

/** The last seven local days' routine runs and their weighted tokens. */
export function weekTotals(bot: { readonly runs: ReadonlyArray<CostRun> }, options: { readonly nowMs: number; readonly timeZone: string }): WeekTotals {
  const days = weekDays(options.nowMs, options.timeZone);
  const today = dayKey(options.nowMs, options.timeZone);
  let runs = 0;
  let tokens = 0;
  let without = 0;
  for (const run of bot.runs) {
    if (run.routineId === HANDOFF || !inWeek(run, days, options.timeZone, options.nowMs)) continue;
    runs += 1;
    const measured = measuredOf(run);
    if (measured === null) without += 1;
    else tokens += measured;
  }
  return { from: daysBefore(today, COST_WEEK_DAYS - 1), to: today, timeZone: options.timeZone, runs, weightedTokens: Math.round(tokens), runsWithoutTokens: without };
}

/** "980", "12.4k", "1.3M": a token count short enough for a row. */
export function shortTokens(count: number): string {
  const value = Math.round(count);
  if (value < 1_000) return String(value);
  if (value < 1_000_000) return `${trim(value / 1_000)}k`;
  return `${trim(value / 1_000_000)}M`;
}
const trim = (value: number) => (value >= 100 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/u, ""));

/**
 * A routine row's quiet cost line: "12.4k tokens · avg 9.8k" ("—" for a part with no settled run
 * that reported tokens), "Tokens not reported" when none of its runs did, null with no run at all.
 */
export function costLine(cost: RoutineCost | undefined): string | null {
  if (cost === undefined || cost.lastRunAt === null) return null;
  if (cost.last === null && cost.average === null) return "Tokens not reported";
  return `${cost.last === null ? "—" : `${shortTokens(cost.last)} tokens`} · avg ${cost.average === null ? "—" : shortTokens(cost.average)}`;
}

/** The shortest form, for a phone's calendar block after the routine's name: "12.4k · avg 9.8k", "no tokens". */
export function costShort(cost: RoutineCost | undefined): string | null {
  if (cost === undefined || cost.lastRunAt === null) return null;
  if (cost.last === null && cost.average === null) return "no tokens";
  return `${cost.last === null ? "—" : shortTokens(cost.last)} · avg ${cost.average === null ? "—" : shortTokens(cost.average)}`;
}

/** The longer words, for a tooltip: "Last run: 12,400 weighted tokens. 7-day average: 9,800 over 5 runs." */
export function costTitle(cost: RoutineCost | undefined): string | null {
  if (cost === undefined || cost.lastRunAt === null) return null;
  const last = cost.last === null ? "Last run: tokens not reported." : `Last run: ${cost.last.toLocaleString("en-US")} weighted tokens.`;
  const average =
    cost.average === null
      ? "No run in the last 7 days reported tokens."
      : `7-day average: ${cost.average.toLocaleString("en-US")} over ${cost.measured} ${cost.measured === 1 ? "run" : "runs"}.`;
  return `${last} ${average}`;
}

/** "This week: 23 runs · 184k tokens" (tokens "not reported" when no run reported them), null with no runs. */
export function weekLine(week: WeekTotals | undefined): string | null {
  if (week === undefined || week.runs === 0) return null;
  const runs = `${week.runs} ${week.runs === 1 ? "run" : "runs"}`;
  const tokens = week.runs === week.runsWithoutTokens ? "tokens not reported" : `${shortTokens(week.weightedTokens)} tokens`;
  return `This week: ${runs} · ${tokens}`;
}
