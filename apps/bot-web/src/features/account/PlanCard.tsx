import { useAtomValue } from "@effect/atom-react";
import { USAGE_NOT_REPORTED } from "@open-bots/bot-kit/readiness";
import { botsUsage, instancePlanMeter, roundedShares, type PlanMeter, type UsedSplit } from "@open-bots/bot-kit/usage";
import { MeterRing } from "@open-bots/bot-ui/chat/ContextWindowMeter";
import { lastInputWasPointer } from "@open-bots/bot-ui/lib/inputModality";
import { prefersReducedMotion } from "@open-bots/bot-ui/lib/reducedMotion";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId, PlanWindowView } from "@open-bots/t3-adapter";
import { useEffect, useState, type ReactNode } from "react";

import { t3 } from "../../connection/client";
import { useCodexBots } from "../../lib/codexBots";
import { launcherInfo, useLauncher } from "../connection/launcher";
import { Row, Section } from "../settings/rows";
import { forecastWords, formatPercent, formatReset, formatTokens, formatUsd, ringWindows, windowPeriod } from "./format";
import { usePlan, useRecentUsage, useUsageForecast, type UsageForecastState } from "./usePlan";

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
 * The plan meter card (mockup `.plan`), under its provider in Settings › Models and usage: plan name and
 * reset time, the bar, "38% of this week". `breakdown` is the footer's right side, where F3 puts the
 * per-Bot shares. The provider row above names the login, so the card never says it again.
 */
export function PlanCard(props: {
  readonly environmentId: EnvironmentId | null;
  readonly breakdown?: ReactNode;
  readonly showRecent?: boolean | undefined;
  readonly className?: string | undefined;
  /**
   * Settings › Models and usage: one card per provider, its own instance's account only (no meter when T3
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
 * Settings › Models and usage under a signed-in provider (review S1): its account's plan card when T3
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

// ---------------------------------------------------------------- Settings › Models and usage (SP4)

/** Now, to the minute: the sentence's times and the forecast move once a minute, not every render. */
function useMinute(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 60_000) * 60_000);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 60_000) * 60_000), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/**
 * The bar's reveal: it draws in from the left once, when the card opens from a pointer (settings-plus
 * §3 with the unit brief: once on open, never on a poll). Reduced motion, or a keyboard open, shows
 * it whole at once. Only `clip-path` transitions, so a later poll's new widths just appear.
 */
function useRevealOnce(): boolean {
  const [revealed, setRevealed] = useState(() => prefersReducedMotion() || !lastInputWasPointer());
  useEffect(() => {
    if (revealed) return;
    const frame = window.requestAnimationFrame(() => setRevealed(true));
    return () => window.cancelAnimationFrame(frame);
  }, [revealed]);
  return revealed;
}

const HATCH = "repeating-linear-gradient(135deg, var(--strong) 0 2px, transparent 2px 5px)";
const OTHER = "color-mix(in srgb, var(--muted-text) 42%, var(--control))";

function LegendItem(props: { readonly swatch: string; readonly value: string; readonly label: string; readonly testId: string; readonly hatched?: boolean }) {
  return (
    <span className="flex min-w-0 items-start gap-2" data-testid={props.testId}>
      <i aria-hidden className="mt-[5px] size-2 shrink-0 rounded-full" style={props.hatched ? { backgroundImage: props.swatch } : { background: props.swatch }} />
      <span className="min-w-0">
        <b className="me-1.5 text-[14px] font-semibold text-strong tabular-nums">{props.value}</b>
        {props.label}
      </span>
    </span>
  );
}

/** One 10px bar of the weekly window: your Bots, everything else on the plan, and the planned share hatched after them, clipped at 100%. */
function WeekBar(props: { readonly used: number; readonly split: UsedSplit | null; readonly planned: number | null; readonly over: number }) {
  const revealed = useRevealOnce();
  const shares = roundedShares(props.split, props.used, props.planned);
  const left = Math.max(0, 100 - props.used);
  const planSeg = props.planned === null ? 0 : Math.min(props.planned, left);
  const label = [
    props.split === null ? `This week: ${shares.used}% used` : `This week: ${shares.bots}% your Bots, ${shares.other}% everything else`,
    shares.planned === null ? null : `about ${shares.planned}% planned before the reset`,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <>
      <div
        aria-label={label}
        className="mt-3.5 mb-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-strong/10 transition-[clip-path] duration-(--duration-sheet) ease-(--ease-out) motion-reduce:transition-none"
        data-revealed={revealed || undefined}
        data-testid="usage-bar"
        role="img"
        style={{ clipPath: revealed ? "inset(0 0 0 0)" : "inset(0 100% 0 0)" }}
      >
        {props.split === null ? (
          <i className="block h-full bg-strong" data-part="used" style={{ width: `${props.used}%` }} />
        ) : (
          <>
            {props.split.bots > 0 ? <i className="block h-full bg-strong" data-part="bots" style={{ width: `${props.split.bots}%` }} /> : null}
            {props.split.other > 0 ? <i className="block h-full" data-part="other" style={{ width: `${props.split.other}%`, background: OTHER }} /> : null}
          </>
        )}
        {planSeg > 0 ? <i className="block h-full opacity-55" data-part="planned" style={{ width: `${planSeg}%`, backgroundImage: HATCH }} /> : null}
      </div>
      <div className="flex flex-wrap gap-x-5.5 gap-y-1.5 text-[13px] text-muted-foreground max-md:text-[13.5px]">
        {props.split === null || shares.bots === null || shares.other === null ? (
          <LegendItem label="Used" swatch="var(--strong)" testId="usage-legend-used" value={`${shares.used}%`} />
        ) : (
          <>
            <LegendItem label="Your Bots" swatch="var(--strong)" testId="usage-legend-bots" value={`${shares.bots}%`} />
            <LegendItem label="Everything else on this plan" swatch={OTHER} testId="usage-legend-other" value={`${shares.other}%`} />
          </>
        )}
        {shares.planned === null ? null : (
          <LegendItem
            hatched
            label={`Planned before reset${props.over >= 0.5 ? ` (${Math.round(props.over)}% over)` : ""}`}
            swatch={HATCH}
            testId="usage-legend-planned"
            value={`${props.planned !== null && props.planned > 0 && props.planned < 1 ? "<1" : shares.planned}%`}
          />
        )}
      </div>
    </>
  );
}

function SummaryText(props: { readonly title: string; readonly line?: ReactNode; readonly faint?: boolean }) {
  return (
    <>
      <h3 className={cn("text-[15px] leading-[22px] font-semibold text-strong", props.faint && "font-normal text-muted-foreground")} data-testid="usage-title">
        {props.title}
      </h3>
      {props.line ? (
        <p className="mt-0.5 text-[13px] text-muted-foreground max-md:text-[13.5px]" data-testid="usage-line">
          {props.line}
        </p>
      ) : null}
    </>
  );
}

/**
 * Usage (settings-plus §1.9), first on Models and usage: one sentence that answers "will what my
 * Bots have planned this week fit in my plan?", its numbers, and the week's split bar. The card
 * goes inside the page's "Usage" section.
 */
export function UsageSummary(props: { readonly environmentId: EnvironmentId | null }) {
  const nowMs = useMinute();
  const state = useUsageForecast(props.environmentId, nowMs);
  const provider = state.meter?.account.driver === "codex" ? "codex" : "claude";
  return (
    <UsageSummaryCard
      environmentId={props.environmentId}
      nowMs={nowMs}
      recent={props.environmentId === null ? null : <RecentUsage environmentId={props.environmentId} provider={provider} />}
      state={state}
    />
  );
}

/** The card itself, from its state (`useUsageForecast`); `recent` is the 7-day token line shown with no plan data. */
export function UsageSummaryCard(props: { readonly environmentId: EnvironmentId | null; readonly state: UsageForecastState; readonly nowMs: number; readonly recent: ReactNode }) {
  const { nowMs, state } = props;
  const { meter, weekly, forecast, split } = state;
  let body: ReactNode;
  let kind: string;
  if (props.environmentId === null) {
    kind = "no-server";
    body = <SummaryText title="Connect a server to see plan usage." />;
  } else if (meter === null || meter.windows.length === 0) {
    kind = "no-plan";
    body = (
      <>
        <SummaryText line={meter?.note ?? `${USAGE_NOT_REPORTED}.`} title="No plan limits to show." />
        <p className="mt-2 text-[12.5px] text-muted-foreground max-md:text-[13.5px]" data-testid="plan-recent">
          {props.recent}
        </p>
      </>
    );
  } else if (weekly === null) {
    kind = "no-week";
    body = <SummaryText line="OpenBots plans routines against a weekly limit, and this plan reports only the limits below." title="No weekly limit reported." />;
  } else if (forecast === null) {
    kind = state.pending ?? "loading";
    const used = `${formatPercent(weekly.usedPercent)} of this week's limit used.`;
    body = (
      <>
        {state.pending === "no-costs" ? (
          <SummaryText line="What each routine costs is read from your computer, so this browser can't tell whether scheduled work fits." title={used} />
        ) : (
          <SummaryText faint title="Reading this week's usage…" />
        )}
        <WeekBar over={0} planned={null} split={split} used={weekly.usedPercent} />
      </>
    );
  } else {
    kind = forecast.atLimit ? "full" : forecast.basis === "estimate" ? (forecast.fits ? "fits" : "over") : forecast.basis;
    const words = forecastWords(forecast, nowMs);
    body = (
      <>
        <SummaryText line={words.line} title={words.title} />
        <WeekBar over={forecast.over} planned={forecast.basis === "estimate" ? forecast.planned : null} split={split} used={forecast.used} />
        <p className="mt-3 text-[12px] text-faint max-md:text-[12.5px]" data-testid="usage-note">
          Estimates from this computer's records. The plan reports one number; OpenBots splits it by the tokens each part used here.
        </p>
      </>
    );
  }
  // With no limits to show, Limits (PlanRingsView) draws nothing, so its row (sections.ts
  // `plan-limits`: Settings' search, a link) lands on this card, which says why there are none.
  const limitsHere = ringWindows(meter).length === 0;
  return (
    <div
      className="min-w-0 px-4 pt-3.5 pb-3.5 outline-none"
      data-testid="plan-card"
      data-usage-state={kind}
      id={limitsHere ? "plan-limits" : undefined}
      tabIndex={limitsHere ? -1 : undefined}
    >
      {body}
    </div>
  );
}

const ringColour = (percent: number) => (percent >= 100 ? "var(--error-foreground)" : percent >= 90 ? "var(--warning)" : "var(--strong)");
const ringLevel = (percent: number) => (percent >= 100 ? "full" : percent >= 90 ? "high" : "ok");

function PlanRing(props: { readonly title: string; readonly window: PlanWindowView; readonly nowMs: number }) {
  const { window } = props;
  const reset = formatReset(window.resetsAt, props.nowMs, { relative: window.kind === "session" });
  return (
    <div className="flex min-w-0 flex-col items-center gap-2 text-center" data-level={ringLevel(window.usedPercent)} data-testid="plan-ring">
      <span className="relative size-[88px] max-md:size-[72px]">
        {/* bot-ui's ContextWindowMeter ring: 7px of 88 is 1.9 of its 24 units. Numbers you read: no motion. */}
        <MeterRing animate={false} className="size-full" color={ringColour(window.usedPercent)} percent={window.usedPercent} strokeWidth={1.9} trackClassName="stroke-strong/10" />
        <b className="absolute inset-0 grid place-items-center text-[17px] font-semibold text-strong tabular-nums max-md:text-[15px]">{formatPercent(window.usedPercent)}</b>
      </span>
      <span className="max-w-full truncate text-[13px] font-medium text-strong" title={props.title}>
        {props.title}
      </span>
      {reset ? <span className="-mt-1.5 max-w-full truncate text-[12px] text-faint tabular-nums" title={reset}>{reset}</span> : null}
    </div>
  );
}

/**
 * Limits (settings-plus §1.9): up to three rings (this session, this week, a model's own week when
 * reported), each with its reset time; more windows become rows under them. Absent with no windows:
 * then the Usage card above says why, and the Limits row's links land there (UsageSummaryCard).
 */
export function PlanRings(props: { readonly environmentId: EnvironmentId | null }) {
  const nowMs = useMinute();
  const { meter } = usePlan(props.environmentId);
  return props.environmentId === null ? null : <PlanRingsView meter={meter} nowMs={nowMs} />;
}

export function PlanRingsView(props: { readonly meter: PlanMeter | null; readonly nowMs: number }) {
  const { nowMs } = props;
  const windows = ringWindows(props.meter);
  if (windows.length === 0) return null;
  const rings = windows.slice(0, 3);
  const rest = windows.slice(3);
  return (
    <Section id="plan-limits" title="Limits">
      <div className={cn("grid gap-2 px-2 pt-4 pb-3", rings.length === 1 ? "grid-cols-1" : rings.length === 2 ? "grid-cols-2" : "grid-cols-3")} data-testid="plan-rings">
        {rings.map((entry) => (
          <PlanRing key={entry.window.id} nowMs={nowMs} title={entry.title} window={entry.window} />
        ))}
      </div>
      {rest.map((entry) => (
        <Row
          control={<span className="text-[13px] text-muted-foreground tabular-nums">{formatPercent(entry.window.usedPercent)}</span>}
          description={formatReset(entry.window.resetsAt, nowMs) ?? undefined}
          key={entry.window.id}
          testId="plan-limit-row"
          title={entry.title}
        />
      ))}
    </Section>
  );
}
