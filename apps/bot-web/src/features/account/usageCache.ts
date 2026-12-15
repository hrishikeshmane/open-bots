/**
 * The server's usage summary, asked for only where Usage is open (docs/guide/safety.md "Usage
 * prices": every summary makes the server fetch LiteLLM's price list from GitHub when its copy is
 * over a day old, and retry a minute after a failure; QA MVP: New Bot, Edit, Import and the Bot
 * panel set it off on every visit, offline too). This browser keeps (localStorage
 * `openbots.usageCache.v1`):
 *   summaries  the last answer per range, shown while a hold lasts
 *   holds      per server: prices couldn't be fetched (offline), so no summary is asked for again
 *              for a day; Usage shows the last answer meanwhile
 *   proven     per server, the models Bots completed a turn on and the last day seen (bot-kit
 *              `provenModels` over each summary read): New Bot's and Settings' "on your plan" hints
 *              read these and never scan
 */
import { provenModels } from "@open-bots/bot-kit/usage";
import type { UsageRange, UsageSummaryState, UsageSummaryView } from "@open-bots/t3-adapter";

import { appLocale } from "@open-bots/bot-kit/locale";
const KEY = "openbots.usageCache.v1";
const DAY_MS = 24 * 3_600_000;
/** The server's own price TTL: a copy older than this means its last fetch failed. */
export const PRICES_TTL_MS = DAY_MS;
/** How long a server whose prices couldn't be fetched is left alone: "at most once a day". */
export const HOLD_MS = DAY_MS;
/** How far back a model that completed a turn counts as one that runs here. */
export const PROVEN_MS = 30 * DAY_MS;
const MAX_SUMMARIES = 6;

export interface UsageCache {
  readonly summaries: Readonly<Record<string, { readonly at: number; readonly summary: UsageSummaryView }>>;
  readonly holds: Readonly<Record<string, number>>;
  readonly proven: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

const EMPTY: UsageCache = { summaries: {}, holds: {}, proven: {} };

export const rangeKey = (environmentId: string, range: UsageRange) => `${environmentId}|${range.sinceDay}|${range.untilDay}|${range.timeZone}`;

/** The summary says the server couldn't fetch prices: none at all, or a copy past its day. */
export function pricesUnreachable(summary: UsageSummaryView, nowMs: number): boolean {
  if (summary.pricing.status === "unavailable") return true;
  const fetched = Date.parse(summary.pricing.fetchedAt ?? "");
  return Number.isFinite(fetched) && nowMs - fetched > PRICES_TTL_MS;
}

/** A server is on hold (no summary asked for) until this time, or null. */
export function holdUntil(cache: UsageCache, environmentId: string, nowMs: number): number | null {
  const until = cache.holds[environmentId];
  return typeof until === "number" && until > nowMs ? until : null;
}

/** The cache after a summary answered: kept for its range, a hold when prices failed, its proven models. */
export function recordSummary(cache: UsageCache, input: { readonly environmentId: string; readonly range: UsageRange; readonly summary: UsageSummaryView; readonly botsDirs: ReadonlyArray<string | null | undefined>; readonly nowMs: number }): UsageCache {
  const { environmentId, summary, nowMs } = input;
  const key = rangeKey(environmentId, input.range);
  const summaries = Object.entries({ ...cache.summaries, [key]: { at: nowMs, summary } })
    .toSorted(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_SUMMARIES);
  const holds = { ...cache.holds };
  if (pricesUnreachable(summary, nowMs)) holds[environmentId] = nowMs + HOLD_MS;
  else delete holds[environmentId];
  const seen = { ...cache.proven[environmentId] };
  for (const model of provenModels(summary, input.botsDirs)) seen[model] = nowMs;
  for (const [model, at] of Object.entries(seen)) if (nowMs - at > PROVEN_MS) delete seen[model];
  return { summaries: Object.fromEntries(summaries), holds, proven: { ...cache.proven, [environmentId]: seen } };
}

/** The models Bots ran on in the last 30 days, as far as Usage has read, or null when it never has. */
export function provenFromCache(cache: UsageCache, environmentId: string, nowMs: number): ReadonlySet<string> | null {
  const seen = cache.proven[environmentId];
  if (seen === undefined) return null;
  return new Set(Object.entries(seen).filter(([, at]) => nowMs - at <= PROVEN_MS).map(([model]) => model));
}

/** What Usage shows while a server is on hold: the last answer for the range, else why there is none. */
export function heldState(cache: UsageCache, environmentId: string, range: UsageRange, until: number): UsageSummaryState {
  const kept = cache.summaries[rangeKey(environmentId, range)];
  if (kept) return { status: "ready", refreshing: false, error: null, summary: kept.summary };
  const at = new Date(until).toLocaleTimeString(appLocale(), { hour: "numeric", minute: "2-digit" });
  return { status: "error", refreshing: false, error: `prices couldn't be fetched (offline?); OpenBots asks again after ${at}`, summary: null };
}

export function readUsageCache(): UsageCache {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return EMPTY;
    const value = parsed as Partial<UsageCache>;
    const record = (entry: unknown) => (entry !== null && typeof entry === "object" && !Array.isArray(entry) ? entry : {});
    return { summaries: record(value.summaries) as UsageCache["summaries"], holds: record(value.holds) as UsageCache["holds"], proven: record(value.proven) as UsageCache["proven"] };
  } catch {
    return EMPTY;
  }
}

export function writeUsageCache(cache: UsageCache): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    // Storage full or blocked: the next visit asks again.
  }
}
