/** Display helpers for plan and usage numbers (account sheet, plan card). */
import type { PlanMeter, UsageForecast } from "@open-bots/bot-kit/usage";
import type { PlanWindowView } from "@open-bots/t3-adapter";


import { appLocale } from "@open-bots/bot-kit/locale";

import { CONNECT_THIS_BROWSER } from "../connection/ui";

/** Usage while this browser isn't connected: what to do to see it (the plan card and the account menu). */
export const NO_SERVER_USAGE = `${CONNECT_THIS_BROWSER} to see plan usage.`;

/** 1234 → "1.2k", 1_234_567 → "1.2M". */
export function formatTokens(count: number): string {
  if (!Number.isFinite(count) || count < 1000) return String(Math.max(0, Math.round(count || 0)));
  const units: ReadonlyArray<[number, string]> = [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "k"],
  ];
  for (const [size, unit] of units) {
    if (count >= size) {
      const value = count / size;
      return `${value >= 100 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")}${unit}`;
    }
  }
  return String(count);
}

/** API-equivalent cost: "$4.10", "<$0.01", "$0". */
export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return "$0";
  if (amount < 0.01) return "<$0.01";
  return `$${amount >= 100 ? Math.round(amount).toLocaleString("en-US") : amount.toFixed(2)}`;
}

/** 38.2 → "38%"; under 1 but above 0 → "<1%". */
export function formatPercent(value: number): string {
  if (value > 0 && value < 1) return "<1%";
  return `${Math.round(Math.min(100, Math.max(0, value)))}%`;
}

/**
 * "Resets Thu 9:00 AM" within the next week, "Resets Oct 30" beyond, "Resets in 2h 5m" within
 * the next day's window when `relative` is set; null without a reset time.
 */
export function formatReset(
  resetsAt: string | null,
  nowMs: number,
  options: { readonly locale?: string; readonly timeZone?: string; readonly relative?: boolean } = {},
): string | null {
  if (!resetsAt) return null;
  const at = Date.parse(resetsAt);
  if (!Number.isFinite(at)) return null;
  const ms = at - nowMs;
  if (ms <= 0) return "Resets now";
  if (options.relative && ms < 24 * 3600_000) {
    const hours = Math.floor(ms / 3600_000);
    const minutes = Math.max(1, Math.round((ms % 3600_000) / 60_000));
    return `Resets in ${hours > 0 ? `${hours}h ` : ""}${minutes}m`;
  }
  const base = { ...(options.timeZone ? { timeZone: options.timeZone } : {}) };
  if (ms < 7 * 24 * 3600_000) {
    return `Resets ${new Intl.DateTimeFormat(options.locale ?? appLocale(), { ...base, weekday: "short", hour: "numeric", minute: "2-digit" }).format(at)}`;
  }
  return `Resets ${new Intl.DateTimeFormat(options.locale ?? appLocale(), { ...base, month: "short", day: "numeric" }).format(at)}`;
}

/** The window's period as the footer reads it: "of this week", "of this session"… */
export function windowPeriod(kind: string, label: string): string {
  switch (kind) {
    case "weekly":
      return "of this week";
    case "session":
      return "of this session";
    case "monthly":
      return "of this month";
    default:
      return `of ${label}`;
  }
}

/** "Sat 3:30 AM" within the next week, "Oct 30" beyond: when a window resets, inside a sentence. */
export function resetMoment(atMs: number, nowMs: number, options: { readonly locale?: string; readonly timeZone?: string } = {}): string {
  const base = { ...(options.timeZone ? { timeZone: options.timeZone } : {}) };
  if (atMs - nowMs < 7 * 24 * 3600_000) return new Intl.DateTimeFormat(options.locale ?? appLocale(), { ...base, weekday: "short", hour: "numeric", minute: "2-digit" }).format(atMs);
  return new Intl.DateTimeFormat(options.locale ?? appLocale(), { ...base, month: "short", day: "numeric" }).format(atMs);
}

/** The forecast's two lines (settings-plus §1.9): a title that answers "does it fit", and the numbers. */
export interface ForecastWords {
  readonly title: string;
  readonly line: string;
}

const routinesCount = (count: number) => (count === 1 ? "1 routine" : `${count} routines`);
const runsCount = (count: number) => (count === 1 ? "1 routine run is" : `${count} routine runs are`);

/**
 * The words for a weekly forecast (bot-kit usage `usageForecast`). Always an estimate, said as
 * one ("going by recent runs", "about"); never a promise. With nothing to go by, it says so.
 */
export function forecastWords(
  forecast: Pick<UsageForecast, "basis" | "planned" | "used" | "left" | "fits" | "atLimit" | "resetsAtMs" | "runs" | "unmeasured">,
  nowMs: number,
  options: { readonly locale?: string; readonly timeZone?: string } = {},
): ForecastWords {
  const when = resetMoment(forecast.resetsAtMs, nowMs, options);
  const left = formatPercent(forecast.left);
  if (forecast.atLimit) {
    return { title: "This week's limit is used up.", line: `Routines stop with a plan-limit notice until it resets ${when}, and so do your own messages.` };
  }
  switch (forecast.basis) {
    case "nothing-due":
      return { title: "No routines are due before the limit resets.", line: `${left} of this week's limit is left. It resets ${when}.` };
    case "no-history":
      return {
        title: "Not enough to tell yet.",
        line: `${runsCount(forecast.runs)} due before ${when}, but no routine has finished one yet that says what it costs. ${left} of the week is left.`,
      };
    case "no-ratio":
      return {
        title: "Not enough to tell yet.",
        line:
          forecast.used <= 0
            ? `None of this week's limit is used yet, so there's no rate to turn a routine's run into a share of it. It resets ${when}.`
            : `This computer hasn't recorded what used the plan this week, so a routine's run can't be turned into a share of it. ${left} is left.`,
      };
    case "estimate": {
      const planned = formatPercent(forecast.planned ?? 0);
      const without = forecast.unmeasured.length > 0 ? ` Not counting ${routinesCount(forecast.unmeasured.length)} with no runs to go by yet.` : "";
      if (forecast.fits) {
        const after = formatPercent(Math.max(0, forecast.left - (forecast.planned ?? 0)));
        return { title: "Scheduled work should fit this week.", line: `Going by recent runs, routines need about ${planned} before ${when}, which leaves about ${after} for you.${without}` };
      }
      return {
        title: "Scheduled work may not fit this week.",
        line: `Going by recent runs, routines need about ${planned} before ${when}, and ${left} is left. At the limit, routines stop with a plan-limit notice.${without}`,
      };
    }
  }
}

/** The weekly window of a meter: its primary when weekly, else the first weekly one. */
export const weeklyWindowOf = (meter: PlanMeter | null): PlanWindowView | null =>
  meter?.window?.kind === "weekly" ? meter.window : (meter?.windows.find((window) => window.kind === "weekly") ?? null);

const RING_TITLES: Readonly<Record<string, string>> = { session: "This session", weekly: "This week", monthly: "This month" };

/** The meter's windows in ring order: session, the weekly window the card plans against, then the rest as reported. */
export function ringWindows(meter: PlanMeter | null): ReadonlyArray<{ readonly window: PlanWindowView; readonly title: string }> {
  if (meter === null) return [];
  const weekly = weeklyWindowOf(meter);
  const order = [...meter.windows.filter((window) => window.kind === "session"), ...(weekly ? [weekly] : []), ...meter.windows.filter((window) => window.kind !== "session" && window.id !== weekly?.id)];
  const firstOfKind = new Set<string>();
  return order.map((window) => {
    const plain = RING_TITLES[window.kind];
    // The first of a kind is "This week"; a second weekly window (a model's own) keeps the provider's name.
    const title = plain !== undefined && !firstOfKind.has(window.kind) ? plain : window.label;
    firstOfKind.add(window.kind);
    return { window, title };
  });
}

