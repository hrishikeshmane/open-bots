// Adapted from T3 Code apps/web/src/components/chat/ContextWindowMeter.tsx @ 88d104a35f (SYNC.md),
// with the formatters of lib/contextWindow.ts and ContextWindowMeter.logic.ts merged in. The ring,
// its popover, the progress bar and the compact button keep upstream's markup and classes. Changed:
// the snapshot is our plain ContextWindowView (the adapter's port of T3's math); the title is "Chat
// context"; the button says "Tidy up" (OpenBots' word for compact) with a hint under it; a `lines`
// slot (what loads each turn) sits under the bar and a `footer` slot (Start fresh…) under the button;
// test ids, an optional controlled open state, a className on the button, `meterShowsArc` (when the ring has an arc to draw). Dropped: composerFloatingLayerProps (T3's composer focus scope, not in bot-web).
import type { ContextWindowView } from "@open-bots/t3-adapter/types";
import { Minimize2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../components/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/popover";

function formatPercentage(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) {
    return null;
  }
  if (value < 10) {
    return `${value.toFixed(1).replace(/\.0$/, "")}%`;
  }
  return `${Math.round(value)}%`;
}

/**
 * lib/contextWindow.ts `formatContextWindowTokens`: exact half steps round up in both units
 * (#49207). Upstream's locale argument (#49654) is left out: our words are English only.
 */
export function formatContextWindowTokens(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return "0";
  }
  if (value < 1_000) {
    return `${Math.round(value)}`;
  }
  if (value < 10_000) {
    return `${Math.round(value / 100) / 10}k`;
  }
  if (value < 999_500) {
    return `${Math.round(value / 1_000)}k`;
  }
  return `${Math.round(value / 100_000) / 10}m`;
}

/** ContextWindowMeter.logic.ts, with "summarises" for "compacts" (OpenBots' words). */
function formatContextWindowCompactionMessage(modelDisplayName: string | null | undefined, autoCompactThreshold?: number | null): string {
  if (typeof autoCompactThreshold === "number" && autoCompactThreshold > 0) {
    return `Summarises itself at ${autoCompactThreshold.toLocaleString("en-US")} tokens.`;
  }
  return modelDisplayName ? `${modelDisplayName} summarises the chat by itself when it fills up.` : "It summarises the chat by itself when it fills up.";
}

function formatContextWindowCost(cost: { readonly amount: number; readonly currency: string }): string {
  const fractionDigits = Math.abs(cost.amount) > 0 && Math.abs(cost.amount) < 0.01 ? 4 : 2;
  return `${cost.currency} ${cost.amount.toFixed(fractionDigits)}`;
}

/**
 * The ring alone (OpenBots): the meter's two circles, so Settings' plan rings (bot-web PlanRings)
 * are this drawing and not a second one. `strokeWidth` is in the 24-unit box (3: the meter's);
 * `animate` keeps the meter's dash transition (a plan ring is a number you read: off).
 */
/** The ring's radius for a stroke (in the 24-unit box): the stroke stays 0.75 inside it. */
const ringRadius = (strokeWidth: number) => 12 - strokeWidth / 2 - 0.75;

/**
 * Whether the ring at `percent` draws an arc (OpenBots). Below it the arc is shorter than the ring
 * is thick (about 4.9% at the meter's 3-unit stroke: 2π·9.75·p/100 < 3), so only its round caps
 * show, a dot on the faint track that reads as a loading spinner, not as how full anything is.
 */
export function meterShowsArc(percent: number | null, strokeWidth = 3): boolean {
  if (percent === null || !Number.isFinite(percent)) return false;
  return (2 * Math.PI * ringRadius(strokeWidth) * Math.min(100, percent)) / 100 >= strokeWidth;
}

export function MeterRing(props: {
  readonly percent: number;
  readonly color: string;
  readonly className?: string;
  readonly strokeWidth?: number;
  readonly trackClassName?: string;
  readonly animate?: boolean;
}) {
  const strokeWidth = props.strokeWidth ?? 3;
  // The meter's radius (9.75 at a 3-unit stroke).
  const radius = ringRadius(strokeWidth);
  const circumference = 2 * Math.PI * radius;
  const percent = Math.max(0, Math.min(100, Number.isFinite(props.percent) ? props.percent : 0));
  return (
    <svg viewBox="0 0 24 24" className={`-rotate-90 transform-gpu ${props.className ?? ""}`} aria-hidden="true">
      <circle cx="12" cy="12" r={radius} fill="none" className={props.trackClassName ?? "stroke-muted-foreground/24"} strokeWidth={strokeWidth} />
      <circle
        cx="12"
        cy="12"
        r={radius}
        fill="none"
        stroke={props.color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - percent / 100)}
        // Under the UI's 300 ms, on the token curve (MOTION-REVIEW F15; upstream's was 500 ms).
        className={props.animate === false ? undefined : "transition-[stroke-dashoffset,stroke] duration-(--duration-enter) ease-(--ease-out) motion-reduce:transition-none"}
      />
    </svg>
  );
}

export function ContextWindowMeter(props: {
  usage: ContextWindowView;
  modelDisplayName?: string | null;
  onCompact?: (() => void) | undefined;
  compactDisabled?: boolean | undefined;
  compactDisabledReason?: string | null | undefined;
  /** Under the button ("Uses one turn on Haiku"). */
  compactHint?: string | null | undefined;
  /** Under the bar: what loads each turn, how often it was summarised. */
  lines?: ReactNode;
  /** Under the button: Start fresh… */
  footer?: ReactNode;
  /** Controlled open state (a footer action that opens a dialog closes the popover first). */
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  /** On the ring's button (OpenBots: its entrance). */
  className?: string | undefined;
}) {
  const { usage, modelDisplayName, onCompact, compactDisabled, compactDisabledReason } = props;
  const usedPercentage = formatPercentage(usage.usedPercentage);
  const normalizedPercentage = Math.max(0, Math.min(100, usage.usedPercentage ?? 0));
  const totalProcessedTokens = usage.totalProcessedTokens ?? null;
  const showTotalProcessed = totalProcessedTokens !== null && totalProcessedTokens > 0;
  const isOverloaded = normalizedPercentage > 90;
  const usageColor = isOverloaded
    ? "var(--color-error)"
    : "color-mix(in oklab, var(--color-muted-foreground) 72%, transparent)";
  const label =
    usage.maxTokens !== null && usedPercentage
      ? `${usedPercentage} · ${formatContextWindowTokens(usage.usedTokens)}/${formatContextWindowTokens(usage.maxTokens)}`
      : formatContextWindowTokens(usage.usedTokens);

  return (
    <Popover {...(props.open === undefined ? {} : { open: props.open })} {...(props.onOpenChange ? { onOpenChange: (open: boolean) => props.onOpenChange?.(open) } : {})}>
      <PopoverTrigger
        openOnHover
        delay={150}
        closeDelay={onCompact || props.footer ? 150 : 0}
        render={
          <Button
            size="icon-sm"
            variant="ghost-muted"
            className={props.className ? `size-7 ${props.className}` : "size-7"}
            data-testid="context-ring"
            data-percent={usage.usedPercentage === null ? undefined : Math.round(normalizedPercentage)}
            aria-label={
              usage.maxTokens !== null && usedPercentage
                ? `Chat context ${usedPercentage} used`
                : `Chat context ${formatContextWindowTokens(usage.usedTokens)} tokens used`
            }
          >
            <span className="relative flex size-5 items-center justify-center">
              <MeterRing className="absolute inset-0 size-full mx-0!" color={usageColor} percent={normalizedPercentage} />
            </span>
          </Button>
        }
      />
      <PopoverPopup
        tooltipStyle
        side="top"
        align="end"
        padding="none"
        width="sm"
        className="text-left whitespace-normal"
        data-testid="context-popover"
      >
        <div className="flex flex-col gap-2 p-(--floating-content-inset)">
          <div className="flex items-center justify-between gap-3">
            <div className="font-medium text-muted-foreground text-xs">Chat context</div>
            <div className="text-secondary-label text-2xs tabular-nums" data-testid="context-label">
              {label}
            </div>
          </div>
          {usage.maxTokens !== null ? (
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-muted/60"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(normalizedPercentage)}
              aria-label="Chat context used"
            >
              <div
                // Data, not a moment: the bar just shows the new amount (a width tween re-laid it out for 500 ms).
                className="h-full rounded-full"
                style={{ width: `${normalizedPercentage}%`, backgroundColor: usageColor }}
              />
            </div>
          ) : null}
          {props.lines}
          {showTotalProcessed ? (
            <div className="flex items-center justify-between gap-3 text-2xs leading-4">
              <span className="text-secondary-label">Total processed</span>
              <span className="font-medium tabular-nums text-secondary-label">
                {formatContextWindowTokens(totalProcessedTokens)}
              </span>
            </div>
          ) : null}
          {usage.cost != null ? (
            <div className="flex items-center justify-between gap-3 text-2xs leading-4">
              <span className="text-secondary-label">Cost</span>
              <span className="font-medium tabular-nums text-secondary-label">
                {formatContextWindowCost(usage.cost)}
              </span>
            </div>
          ) : null}
          {usage.compactsAutomatically ? (
            <div className="mt-1 text-pretty text-secondary-label text-2xs font-medium">
              {formatContextWindowCompactionMessage(modelDisplayName, usage.autoCompactThreshold)}
            </div>
          ) : null}
          {onCompact ? (
            <>
              <Button
                size="xs"
                variant="outline"
                className="mt-1 w-full justify-center"
                data-testid="context-tidy-up"
                disabled={compactDisabled}
                onClick={onCompact}
              >
                <Minimize2Icon aria-hidden="true" />
                Tidy up
              </Button>
              {compactDisabled && compactDisabledReason ? (
                <div className="text-pretty text-secondary-label text-2xs">
                  {compactDisabledReason}
                </div>
              ) : props.compactHint ? (
                <div className="text-pretty text-secondary-label text-2xs">{props.compactHint}</div>
              ) : null}
            </>
          ) : null}
          {props.footer}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function ContextWindowMeterPlaceholder() {
  return <span aria-hidden="true" className="size-7 shrink-0" />;
}
