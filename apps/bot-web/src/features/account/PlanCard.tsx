import { useAtomValue } from "@effect/atom-react";
import { USAGE_NOT_REPORTED } from "@open-bots/bot-kit/readiness";
import { botsUsage, instancePlanMeter } from "@open-bots/bot-kit/usage";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import type { ReactNode } from "react";

import { t3 } from "../../connection/client";
import { useCodexBots } from "../../lib/codexBots";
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

/**
 * The Bots' model usage over 7 days: T3's summary, only the buckets under the bots CLAUDE_CONFIG_DIR,
 * or (`provider` codex) under codex-bots' CODEX_HOME, whose sessions T3's Codex reader scans too.
 * Each provider's dirs come from the launcher first (its `configDir`, its codex-bots report's
 * `codexHome`): T3 reports no `homePath` for codex-bots (review R2).
 */
function RecentUsage(props: { readonly environmentId: EnvironmentId; readonly provider: "claude" | "codex" }) {
  return props.provider === "codex" ? <CodexRecentUsage environmentId={props.environmentId} /> : <ClaudeRecentUsage environmentId={props.environmentId} />;
}

function ClaudeRecentUsage(props: { readonly environmentId: EnvironmentId }) {
  const info = launcherInfo(useLauncher());
  const claude = useAtomValue(t3.bots.providerStatusAtom(props.environmentId));
  return <RecentUsageLine dirs={[info?.configDir, claude.homePath]} environmentId={props.environmentId} />;
}

function CodexRecentUsage(props: { readonly environmentId: EnvironmentId }) {
  const report = useCodexBots();
  const codex = useAtomValue(t3.bots.codexProviderStatusAtom(props.environmentId));
  return <RecentUsageLine dirs={[report.state === "ok" ? report.info.codexHome : null, codex.homePath]} environmentId={props.environmentId} />;
}

function RecentUsageLine(props: { readonly environmentId: EnvironmentId; readonly dirs: ReadonlyArray<string | null | undefined> }) {
  const usage = useRecentUsage(props.environmentId);
  const { dirs } = props;
  if (dirs.every((dir) => !dir)) return <span className="text-faint">Connect this browser again from your computer to see the Bots' usage.</span>;
  if (usage.status === "loading") return <span className="text-faint">Reading the last 7 days…</span>;
  if (usage.status === "error" || usage.summary === null) return <span className="text-faint">Usage summary unavailable{usage.error ? `: ${usage.error}` : ""}</span>;
  const share = botsUsage(usage.summary, dirs);
  const { pricing } = usage.summary;
  if (share.tokens === 0) return <span data-bots-usage="none">No Bot model usage in the last 7 days.</span>;
  return (
    <span
      data-bots-usage="some"
      title={`All your Bots together, counted from their chats (${pricing.status} rates from ${pricing.source}). Your own sessions aren't counted. This is the API price, not what your plan bills.`}
    >
      Bots, last 7 days: {formatTokens(share.tokens)} tokens · {share.sessions} {share.sessions === 1 ? "session" : "sessions"}
      {share.priced ? ` · ≈${formatUsd(share.costUsd)} at API rates` : ""}
      {usage.refreshing ? " · updating…" : ""}
    </span>
  );
}

/**
 * The plan meter card (mockup `.plan`), under its provider in Settings › Usage & providers: plan name and
 * reset time, the bar, "38% of this week". `breakdown` is the footer's right side, where F3 puts the
 * per-Bot shares. The provider row above names the login, so the card never says it again.
 */
export function PlanCard(props: {
  readonly environmentId: EnvironmentId | null;
  readonly breakdown?: ReactNode;
  readonly showRecent?: boolean | undefined;
  readonly className?: string | undefined;
  /**
   * Settings › Usage & providers: one card per provider, its own instance's account only (no meter when T3
   * reports none for it) and its own Bots' tokens (CP-08). Absent: the bots instance first, as before.
   */
  readonly provider?: { readonly id: "claude" | "codex"; readonly instanceId: string };
}) {
  const plan = useAtomValue(t3.usage.planAtom(props.environmentId));
  const fallbackMeter = usePlan(props.environmentId).meter;
  const meter = props.provider ? instancePlanMeter(plan, props.provider.instanceId) : fallbackMeter;
  const now = Date.now();
  const window = meter?.window ?? null;
  return (
    <div
      className={cn("grid min-w-0 gap-2.5 rounded-2xl border border-border px-4 py-3.5", props.className)}
      data-has-meter={window !== null || undefined}
      data-testid="plan-card"
    >
      {/* The plan's name and when it resets; with no meter the section's label already says Usage. */}
      {meter ? (
        <div className="flex items-baseline justify-between gap-3">
          <span className="truncate text-[14px] text-foreground max-md:text-[16px]" data-testid="plan-label">
            {meter.label}
          </span>
          {window?.resetsAt ? <span className="shrink-0 text-[12.5px] text-muted-foreground max-md:text-[13.5px]">{formatReset(window.resetsAt, now)}</span> : null}
        </div>
      ) : null}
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
          <RecentUsage environmentId={props.environmentId} provider={props.provider?.id ?? "claude"} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Settings › Usage & providers under a signed-in provider (review S1): its account's plan card when T3
 * reports a meter for that instance, else one muted line with its Bots' tokens over 7 days. No
 * card that only says there is nothing to show.
 */
export function ProviderUsage(props: { readonly environmentId: EnvironmentId; readonly provider: { readonly id: "claude" | "codex"; readonly instanceId: string } }) {
  const plan = useAtomValue(t3.usage.planAtom(props.environmentId));
  const meter = instancePlanMeter(plan, props.provider.instanceId);
  if (meter?.window) return <PlanCard className="rounded-xl" environmentId={props.environmentId} provider={props.provider} showRecent />;
  return (
    // Under the row's name (ProviderRow: a size-5 icon, then gap-3).
    <p className="ps-8 text-[12.5px] text-muted-foreground max-md:text-[13.5px]" data-testid={`provider-${props.provider.id}-usage`}>
      <RecentUsage environmentId={props.environmentId} provider={props.provider.id} />
    </p>
  );
}
