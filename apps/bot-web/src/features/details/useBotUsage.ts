/**
 * "Usage this week" for one Bot (FOUNDATION.md §12):
 *   real       runs and per-turn tokens from T3's records of the Bot's home thread (routines run
 *              there too): the live window's runs and turns, every older run and turn with its
 *              tokens from T3's full record of the thread (`usage.backfillAtom`, when the week
 *              reaches past the window; stopped and failed turns count their last call: RC-06),
 *              older runs paged from T3's history (`usage.historyAtom`, the run count's fallback),
 *              and the plan window's used percent (T3's plan probe, F4's planAtom);
 *   estimated  the Bot's share of the plan: used percent × the Bot's weighted tokens / all of the
 *              provider's weighted tokens on the host (T3's usage summary). Only asked for when the
 *              login reports a weekly window and Usage is open (`ask`, its breakdown): the summary is
 *              a transcript scan on the server and refreshes its price list (`useUsageSummary`).
 */
import { useAtomValue } from "@effect/atom-react";
import { botWeekUsage, dayInTimeZone, summaryWeighted, usageWeek, type BotWeekUsage, type PlanMeter } from "@open-bots/bot-kit/usage";
import type { EnvironmentId, ThreadRunHistoryView, ThreadUsageBackfillView, UsageRange } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useRef } from "react";

import { t3 } from "../../connection/client";
import { usePlan, useUsageSummary } from "../account/usePlan";
import { browserZone } from "./ui";

export interface BotUsageState {
  readonly usage: BotWeekUsage;
  readonly meter: PlanMeter | null;
  /** Older history is being paged (the run count is still a lower bound). */
  readonly counting: boolean;
  /** Paging older history failed: the run count stays a lower bound. */
  readonly historyError: string | null;
  /**
   * T3's full record of the thread (every turn's tokens): idle (the live window covers the week),
   * loading, ready, too-large (tokens cover the window only), or error.
   */
  readonly backfill: { readonly status: "idle" | "loading" | "ready" | "too-large" | "error"; readonly error: string | null };
  /** The host-wide summary the share needs is still loading. */
  readonly estimating: boolean;
  readonly summaryError: string | null;
}

const NO_RANGE: UsageRange = { sinceDay: "1970-01-01", untilDay: "1970-01-01", timeZone: "UTC" };

/**
 * Threads whose full record T3 said was too large, for a day, in this browser
 * (`openbots.usageTooLarge.v1`): the record only grows, and building it is the server's whole
 * transcript, so a reload doesn't ask again.
 */
const TOO_LARGE_KEY = "openbots.usageTooLarge.v1";
const TOO_LARGE_FOR_MS = 24 * 3_600_000;

function tooLargeMarks(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(TOO_LARGE_KEY) ?? "{}");
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function knownTooLarge(environmentId: string, threadId: string | null): boolean {
  if (threadId === null) return false;
  const until = tooLargeMarks()[`${environmentId}/${threadId}`];
  return typeof until === "number" && until > Date.now();
}

function rememberTooLarge(environmentId: string, threadId: string): void {
  const nowMs = Date.now();
  const marks = Object.fromEntries(Object.entries(tooLargeMarks()).filter(([, until]) => typeof until === "number" && until > nowMs));
  marks[`${environmentId}/${threadId}`] = nowMs + TOO_LARGE_FOR_MS;
  try {
    window.localStorage.setItem(TOO_LARGE_KEY, JSON.stringify(marks));
  } catch {
    // Storage full or blocked: the adapter still remembers it for this tab.
  }
}

export function useBotUsage(environmentId: EnvironmentId, homeThreadId: string | null, nowMs: number, ask: boolean): BotUsageState {
  const { meter } = usePlan(environmentId);
  const weekly = meter?.window?.kind === "weekly" ? meter.window : null;
  const week = useMemo(() => usageWeek(weekly, nowMs), [weekly, nowMs]);
  const thread = useAtomValue(t3.usage.threadAtom(environmentId, homeThreadId));
  const zone = browserZone();
  const sinceDay = dayInTimeZone(week.startMs, zone);
  const untilDay = dayInTimeZone(nowMs, zone);
  // Stable per day: a moving range would be a new server scan.
  const range = useMemo<UsageRange>(() => ({ sinceDay, untilDay, timeZone: zone }), [sinceDay, untilDay, zone]);
  const summary = useUsageSummary(weekly ? environmentId : null, weekly ? range : NO_RANGE, ask);
  const provider = meter?.account.driver === "codex" ? "codex" : "claude";
  const hostWeighted = weekly && summary.status === "ready" && summary.summary ? summaryWeighted(summary.summary, { provider, sinceDay }) : null;
  // T3 sends a bounded window: page the older history back to the week's start (QA-002). The
  // start is floored to the hour, so the query isn't new every minute; it is cached 10 minutes,
  // and runs after it arrive live in the window.
  const since = useMemo(() => new Date(Math.floor(week.startMs / 3_600_000) * 3_600_000).toISOString(), [week.startMs]);
  const cursor = thread?.history.hasMore ? thread.history.cursor : null;
  const paged = useAtomValue(t3.usage.historyAtom(environmentId, homeThreadId, cursor, since));
  // A newer cursor (the chat loaded more, or reconnected) starts a new query: until it lands, the
  // last finished one still holds (the window now has what lies between).
  const lastFinished = useRef<{ readonly threadId: string | null; readonly history: ThreadRunHistoryView } | null>(null);
  if (paged.status === "ready" && paged.history) lastFinished.current = { threadId: homeThreadId, history: paged.history };
  const finished = lastFinished.current?.threadId === homeThreadId ? lastFinished.current.history : null;
  const history = paged.status === "ready" ? paged.history : (finished ?? paged.history);
  const historyMap = useMemo(() => (thread && history ? new Map([[thread.threadId as string, history]]) : undefined), [thread, history]);
  // T3 keeps per-turn tokens only in its live window: when the week reaches past it, read the
  // thread's full record (every run and turn, cached 10 minutes) for the older turns' tokens.
  const windowStart = thread?.runs.reduce<number | null>((oldest, run) => {
    const at = run.turnsKnown && run.requestedAt ? Date.parse(run.requestedAt) : Number.NaN;
    return Number.isFinite(at) && (oldest === null || at < oldest) ? at : oldest;
  }, null);
  const needsBackfill = thread?.history.hasMore === true && (windowStart === null || windowStart === undefined || windowStart > week.startMs);
  const remembered = useMemo(() => knownTooLarge(environmentId, homeThreadId), [environmentId, homeThreadId]);
  const full = useAtomValue(t3.usage.backfillAtom(environmentId, homeThreadId, needsBackfill && !remembered));
  useEffect(() => {
    if (full.status === "too-large" && homeThreadId !== null) rememberTooLarge(environmentId, homeThreadId);
  }, [full.status, environmentId, homeThreadId]);
  const lastBackfill = useRef<{ readonly threadId: string | null; readonly backfill: ThreadUsageBackfillView } | null>(null);
  if (full.backfill) lastBackfill.current = { threadId: homeThreadId, backfill: full.backfill };
  const backfill = needsBackfill && lastBackfill.current?.threadId === homeThreadId ? lastBackfill.current.backfill : null;
  const backfillMap = useMemo(() => (thread && backfill ? new Map([[thread.threadId as string, backfill]]) : undefined), [thread, backfill]);
  const usage = useMemo(
    () => botWeekUsage([thread], { week, plan: weekly, hostWeighted, ...(historyMap ? { history: historyMap } : {}), ...(backfillMap ? { backfill: backfillMap } : {}) }),
    [thread, week, weekly, hostWeighted, historyMap, backfillMap],
  );
  return {
    usage,
    meter,
    // Until the home thread loads, nothing is known yet: counting, never "No runs".
    counting: (homeThreadId !== null && thread === null) || (cursor !== null && paged.status === "loading"),
    historyError: cursor !== null && paged.status === "error" ? paged.error : null,
    backfill: !needsBackfill
      ? { status: "idle", error: null }
      : remembered
        ? { status: "too-large", error: null }
        : { status: backfill !== null && full.status === "loading" ? "ready" : full.status, error: full.error },
    estimating: weekly !== null && summary.status === "loading",
    summaryError: weekly !== null && summary.status === "error" ? summary.error : null,
  };
}
