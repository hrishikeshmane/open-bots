import { useAtomValue } from "@effect/atom-react";
import { describeLogin } from "@open-bots/bot-kit/readiness";
import { lastDaysRange, selectPlanMeter, type PlanMeter } from "@open-bots/bot-kit/usage";
import { BOTS_PROVIDER_INSTANCE_ID, type EnvironmentId, type UsageRange, type UsageSummaryState } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useState } from "react";

import { t3 } from "../../connection/client";
import { launcherInfo, useLauncher } from "../connection/launcher";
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
