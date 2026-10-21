import { useAtomValue } from "@effect/atom-react";
import { USAGE_NOT_REPORTED } from "@open-bots/bot-kit/readiness";
import { botsUsage } from "@open-bots/bot-kit/usage";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import type { ReactNode } from "react";

import { t3 } from "../../connection/client";
import { launcherInfo, useLauncher } from "../connection/launcher";
import { formatPercent, formatReset, formatTokens, formatUsd, windowPeriod } from "./format";
import { usePlan, useRecentUsage } from "./usePlan";

/** The mockup's small bar (account row): 36×4, muted fill. */
export function MiniMeter(props: { readonly percent: number; readonly className?: string }) {
  return (
    <span aria-hidden="true" className={cn("inline-block h-1 w-9 shrink-0 overflow-hidden rounded-xs bg-border", props.className)}>
      <span className="block h-full rounded-xs bg-muted-foreground" style={{ width: `${Math.min(100, Math.max(0, props.percent))}%` }} />
    </span>
  );
}

/** The Bots' model usage over 7 days: T3's summary, only the buckets under the bots CLAUDE_CONFIG_DIR. */
function RecentUsage(props: { readonly environmentId: EnvironmentId }) {
  const usage = useRecentUsage(props.environmentId);
  const info = launcherInfo(useLauncher());
  const bots = useAtomValue(t3.bots.providerStatusAtom(props.environmentId));
  const dirs = [info?.configDir, bots.homePath];
  if (dirs.every((dir) => !dir)) return <span className="text-faint">Bots' usage needs the launcher token (it knows the bots config dir).</span>;
  if (usage.status === "loading") return <span className="text-faint">Reading the last 7 days…</span>;
  if (usage.status === "error" || usage.summary === null) return <span className="text-faint">Usage summary unavailable{usage.error ? `: ${usage.error}` : ""}</span>;
  const share = botsUsage(usage.summary, dirs);
  const { pricing } = usage.summary;
  if (share.tokens === 0) return <span data-bots-usage="none">No Bot model usage in the last 7 days.</span>;
  return (
    <span
      data-bots-usage="some"
      title={`All Bots together (they share one config dir), from the server's transcript scan (${pricing.status} rates from ${pricing.source}). Your own sessions are not counted. API-equivalent cost, not what a plan bills.`}
    >
      Bots, last 7 days: {formatTokens(share.tokens)} tokens · {share.sessions} {share.sessions === 1 ? "session" : "sessions"} · ≈{formatUsd(share.costUsd)} at API rates
      {usage.refreshing ? " · updating…" : ""}
    </span>
  );
}

/**
 * The plan meter card (mockup `.plan`), under its provider in Settings › Providers: plan name and
 * reset time, the bar, "38% of this week". `breakdown` is the footer's right side, where F3 puts the
 * per-Bot shares. The provider row above names the login, so the card never says it again.
 */
export function PlanCard(props: {
  readonly environmentId: EnvironmentId | null;
  readonly breakdown?: ReactNode;
  readonly showRecent?: boolean | undefined;
  readonly className?: string | undefined;
}) {
  const { meter } = usePlan(props.environmentId);
  const now = Date.now();
  const window = meter?.window ?? null;
  return (
    <div
      className={cn("grid min-w-0 gap-2.5 rounded-2xl border border-border px-4 py-3.5", props.className)}
      data-has-meter={window !== null || undefined}
      data-testid="plan-card"
    >
      <div className="flex items-baseline justify-between gap-3">
        <b className="truncate text-[14px] font-semibold text-strong max-md:text-[16px]" data-testid="plan-label">
          {meter?.account.plan ?? "Usage"}
        </b>
        {window?.resetsAt ? <span className="shrink-0 text-[12.5px] text-muted-foreground max-md:text-[13.5px]">{formatReset(window.resetsAt, now)}</span> : null}
      </div>
      {window ? (
        <>
          <div aria-label={`${formatPercent(window.usedPercent)} ${windowPeriod(window.kind, window.label)}`} className="h-1.5 overflow-hidden rounded-[3px] bg-control" role="img">
            <i className="block h-full rounded-[3px] bg-strong" style={{ width: `${window.usedPercent}%` }} />
          </div>
          <div className="flex justify-between gap-3 text-[12.5px] text-muted-foreground max-md:text-[13.5px]">
            <span data-testid="plan-percent">
              {formatPercent(window.usedPercent)} {windowPeriod(window.kind, window.label)}
            </span>
            <span className="text-end">{props.breakdown ?? null}</span>
          </div>
          {meter && meter.windows.length > 1 ? (
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-faint max-md:text-[12.5px]">
              {meter.windows
                .filter((other) => other.id !== window.id)
                .map((other) => (
                  <span key={other.id}>
                    {other.label} {formatPercent(other.usedPercent)}
                    {other.resetsAt ? ` · ${formatReset(other.resetsAt, now, { relative: true })?.replace(/^Resets /, "resets ")}` : ""}
                  </span>
                ))}
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-[12.5px] text-muted-foreground max-md:text-[13.5px]" data-testid="plan-note">
          {props.environmentId === null ? "Connect a server to see plan usage." : (meter?.note ?? `${USAGE_NOT_REPORTED}.`)}
        </p>
      )}
      {props.showRecent && props.environmentId !== null ? (
        <div className="border-t border-border-soft pt-2 text-[11.5px] text-muted-foreground max-md:text-[12.5px]" data-testid="plan-recent">
          <RecentUsage environmentId={props.environmentId} />
        </div>
      ) : null}
    </div>
  );
}
