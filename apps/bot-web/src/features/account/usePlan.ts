import { useAtomValue } from "@effect/atom-react";
import { describeLogin } from "@open-bots/bot-kit/readiness";
import { lastDaysRange, provenModels, selectPlanMeter, type PlanMeter } from "@open-bots/bot-kit/usage";
import { BOTS_PROVIDER_INSTANCE_ID, type EnvironmentId, type UsageSummaryState } from "@open-bots/t3-adapter";
import { useMemo, useState } from "react";

import { t3 } from "../../connection/client";
import { launcherInfo, useLauncher } from "../connection/launcher";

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
  const fallback = bots.configured ? (bots.authenticated ? describeLogin(bots) : bots.authStatus === "unauthenticated" ? "Bots not logged in" : null) : null;
  return { meter, fallback };
}

/**
 * T3's usage summary for the last `days` days in the browser's time zone. Mount only where it
 * is shown: a cold summary makes the server scan transcripts (seconds; cached for a minute).
 */
export function useRecentUsage(environmentId: EnvironmentId | null, days = 7): UsageSummaryState {
  // Fixed for the component's life: a range that moves each render would be a new query.
  const [range] = useState(() => lastDaysRange(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", days));
  return useAtomValue(t3.usage.summaryAtom(environmentId, range));
}

/** How far back a model that completed a turn counts as one that runs here. */
const PROVEN_DAYS = 30;

/**
 * The models Bots completed a turn on in the last 30 days on this server, from T3's usage summary
 * under the bots config dir (bot-kit usage `provenModels`; no model call), or null while that is
 * unknown (loading, unavailable, no launcher to name the dir). Pass a null `environmentId` where
 * nothing shows it: the summary is a transcript scan.
 */
export function useProvenModels(environmentId: EnvironmentId | null): ReadonlySet<string> | null {
  const usage = useRecentUsage(environmentId, PROVEN_DAYS);
  const configDir = launcherInfo(useLauncher())?.configDir ?? null;
  const homePath = useAtomValue(t3.bots.providerStatusAtom(environmentId)).homePath ?? null;
  const summary = usage.status === "ready" ? usage.summary : null;
  return useMemo(() => (environmentId === null || summary === null || (configDir === null && homePath === null) ? null : provenModels(summary, [configDir, homePath])), [environmentId, summary, configDir, homePath]);
}
