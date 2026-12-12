import { useAtomValue } from "@effect/atom-react";
import { describeLogin } from "@open-bots/bot-kit/readiness";
import type { RoutineCost } from "@open-bots/bot-kit/limits";
import {
  botsWeighted,
  dayInTimeZone,
  lastDaysRange,
  selectPlanMeter,
  summaryWeighted,
  usageForecast,
  usageWeek,
  usedSplit,
  type PlanMeter,
  type UsageForecast,
  type UsedSplit,
} from "@open-bots/bot-kit/usage";
import { BOTS_PROVIDER_INSTANCE_ID, type EnvironmentId, type PlanWindowView, type UsageRange, type UsageSummaryState } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useState } from "react";

import { t3 } from "../../connection/client";
import { launcherControlClient, useLauncherControl } from "../../connection/control";
import { useBotDirectory } from "../../lib/bots";
import { useCodexBots } from "../../lib/codexBots";
import { useRoutineClock } from "../../lib/routineClock";
import { launcherInfo, useLauncher } from "../connection/launcher";
import { weeklyWindowOf } from "./format";
import { heldState, holdUntil, provenFromCache, rangeKey, readUsageCache, recordSummary, writeUsageCache } from "./usageCache";

export interface PlanState {
  /** The meter (bots instance first), or null when the server reports no plan usage at all. */
  readonly meter: PlanMeter | null;
  /** What to show without a meter: how the bots instance logs in ("Inherited Amazon Bedrock"…). */
  readonly fallback: string | null;
}

/** Plan windows for the account row and sheet (live from the server config). */
export function usePlan(environmentId: EnvironmentId | null): PlanState {
  const plan = useAtomValue(t3.usage.planAtom(environmentId));
  const bots = useAtomValue(t3.bots.providerStatusAtom(environmentId));
  const meter = selectPlanMeter(plan, { preferInstanceIds: [BOTS_PROVIDER_INSTANCE_ID] });
  const fallback = bots.configured ? (bots.authenticated ? describeLogin(bots) : bots.authStatus === "unauthenticated" ? "Claude Code isn't signed in" : null) : null;
  return { meter, fallback };
}

/**
 * The server's usage summary for a day range, through this browser's cache (`usageCache.ts`): asked
 * for only while `ask` (where Usage is open; a cold summary makes the server scan transcripts and
 * refresh its price list), never while the server's prices couldn't be fetched in the last day.
 * Otherwise the last answer for the range, or loading.
 */
export function useUsageSummary(environmentId: EnvironmentId | null, range: UsageRange, ask: boolean): UsageSummaryState {
  // Read once per mount: a hold that starts while Usage is open doesn't take its answer away.
  const [cache] = useState(readUsageCache);
  const [mountedAt] = useState(() => Date.now());
  const until = environmentId === null ? null : holdUntil(cache, environmentId, mountedAt);
  const asking = ask && until === null ? environmentId : null;
  const state = useAtomValue(t3.usage.summaryAtom(asking, range));
  const configDir = launcherInfo(useLauncher())?.configDir ?? null;
  const homePath = useAtomValue(t3.bots.providerStatusAtom(environmentId)).homePath ?? null;
  const answered = asking !== null && state.status === "ready" ? state.summary : null;
  useEffect(() => {
    if (asking === null || answered === null || (configDir === null && homePath === null)) return;
    writeUsageCache(recordSummary(readUsageCache(), { environmentId: asking, range, summary: answered, botsDirs: [configDir, homePath], nowMs: Date.now() }));
  }, [asking, answered, range, configDir, homePath]);
  if (environmentId === null || asking !== null) return state;
  if (until !== null) return heldState(cache, environmentId, range, until);
  const kept = cache.summaries[rangeKey(environmentId, range)];
  return kept ? { status: "ready", refreshing: false, error: null, summary: kept.summary } : state;
}

/**
 * The Bots' usage for the last `days` days in the browser's time zone, for Usage (the account
 * menu's plan card): asked for while it is mounted.
 */
export function useRecentUsage(environmentId: EnvironmentId | null, days = 7): UsageSummaryState {
  // Fixed for the component's life: a range that moves each render would be a new query.
  const [range] = useState(() => lastDaysRange(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", days));
  return useUsageSummary(environmentId, range, true);
}

/**
 * The models Bots completed a turn on in the last 30 days on this server, as far as Usage has read
 * them (`usageCache.ts` proven; no scan, no model call), or null while unknown (Usage never read
 * here). Pass a null `environmentId` where nothing shows it.
 */
export function useProvenModels(environmentId: EnvironmentId | null): ReadonlySet<string> | null {
  return useMemo(() => (environmentId === null ? null : provenFromCache(readUsageCache(), environmentId, Date.now())), [environmentId]);
}

// ---------------------------------------------------------------- the weekly forecast (SP4)

/** The launcher's routine costs for every Bot (`GET /v1/limits`): flat by routine id. */
export type RoutineCostsState =
  | { readonly status: "loading" | "unavailable" }
  | { readonly status: "ready"; readonly costs: Readonly<Record<string, RoutineCost>> };

const COSTS_EVERY_MS = 60_000;

/**
 * Every Bot's routine costs from the launcher's limits overview, read on mount and once a minute
 * while shown (not a stream topic: one read covers every Bot). A browser without the computer's
 * controls, or an older launcher, reads "unavailable": the forecast then says it can't tell.
 */
export function useRoutineCosts(enabled: boolean): RoutineCostsState {
  const control = useLauncherControl();
  const [state, setState] = useState<RoutineCostsState>({ status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    const client = launcherControlClient(control);
    if (client === null) {
      setState({ status: "unavailable" });
      return;
    }
    let live = true;
    const read = async () => {
      const result = await client.limits().catch(() => null);
      if (!live) return;
      if (result === null || !result.ok) {
        // Keep the last good read through a failed poll.
        setState((previous) => (previous.status === "ready" ? previous : { status: "unavailable" }));
        return;
      }
      const costs: Record<string, RoutineCost> = {};
      for (const bot of result.value.bots) Object.assign(costs, bot.routineCosts ?? {});
      setState({ status: "ready", costs });
    };
    void read();
    const timer = window.setInterval(() => void read(), COSTS_EVERY_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [enabled, control]);
  return state;
}

export { weeklyWindowOf };

export interface UsageForecastState {
  /** The weekly window the card is about, or null (no plan data, or no weekly limit reported). */
  readonly weekly: PlanWindowView | null;
  readonly meter: PlanMeter | null;
  /** The forecast; null while its inputs load, when there is no weekly window, or the costs can't be read. */
  readonly forecast: UsageForecast | null;
  /** Why there is no forecast with a weekly window: still reading, or the computer's costs can't be read here. */
  readonly pending: "loading" | "no-costs" | null;
  /** The used percent split by token share, when this computer's scan can split it. */
  readonly split: UsedSplit | null;
}

/**
 * Settings › Models and usage's "does it fit" card (settings-plus §1.9): the Bots' routines due
 * before the weekly reset (T3's scheduled tasks on Bot projects that run on the plan's instance),
 * priced at each routine's 7-day average (the launcher's ledger), turned into plan points by the
 * host ratio (T3's usage scan since the window began). bot-kit usage `usageForecast`.
 */
export function useUsageForecast(environmentId: EnvironmentId | null, nowMs: number): UsageForecastState {
  const { meter } = usePlan(environmentId);
  const weekly = weeklyWindowOf(meter);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const sinceDay = weekly ? dayInTimeZone(usageWeek(weekly, nowMs).startMs, zone) : null;
  const untilDay = dayInTimeZone(nowMs, zone);
  const range = useMemo<UsageRange>(() => ({ sinceDay: sinceDay ?? untilDay, untilDay, timeZone: zone }), [sinceDay, untilDay, zone]);
  const summary = useUsageSummary(weekly ? environmentId : null, range, weekly !== null);
  const provider = meter?.account.driver === "codex" ? "codex" : "claude";
  const configDir = launcherInfo(useLauncher())?.configDir ?? null;
  const claudeHome = useAtomValue(t3.bots.providerStatusAtom(environmentId)).homePath ?? null;
  const codexReport = useCodexBots();
  const codexHome = useAtomValue(t3.bots.codexProviderStatusAtom(environmentId)).homePath ?? null;
  const dirs = provider === "codex" ? [codexReport.state === "ok" ? codexReport.info.codexHome : null, codexHome] : [configDir, claudeHome];
  const read = weekly !== null && summary.status === "ready" && summary.summary !== null ? summary.summary : null;
  const hostWeighted = read === null || sinceDay === null ? null : summaryWeighted(read, { provider, sinceDay });
  const bots = read === null || sinceDay === null ? null : botsWeighted(read, dirs, { provider, sinceDay });
  const list = useAtomValue(t3.routines.listAtom(environmentId));
  const directory = useBotDirectory();
  const clock = useRoutineClock();
  const costs = useRoutineCosts(weekly !== null);
  const projects = useMemo(() => new Set(directory.records.flatMap((record) => (record.project ? [record.project.id as string] : []))), [directory.records]);
  const instanceId = meter?.account.instanceId ?? null;
  const routines = useMemo(
    () => list.routines.filter((routine) => projects.has(routine.projectId as string) && (instanceId === null || routine.model.instanceId === instanceId)),
    [list.routines, projects, instanceId],
  );
  const clockInfo = clock.status === "ready" || clock.status === "loading" || clock.status === "error" ? clock.value : null;
  const forecast = useMemo(() => {
    if (weekly === null || costs.status !== "ready" || summary.status === "loading") return null;
    return usageForecast({ nowMs, window: weekly, routines, costs: costs.costs, hostWeighted, serverZone: clockInfo?.serverTimeZone ?? null, entries: clockInfo?.routines ?? {} });
  }, [weekly, costs, summary.status, nowMs, routines, hostWeighted, clockInfo]);
  const pending = weekly === null || forecast !== null ? null : costs.status === "unavailable" ? "no-costs" : "loading";
  return { weekly, meter, forecast, pending, split: weekly ? usedSplit({ used: weekly.usedPercent, botsWeighted: bots, hostWeighted }) : null };
}
