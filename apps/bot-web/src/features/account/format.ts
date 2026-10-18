/** Display helpers for plan and usage numbers (account sheet, plan card). */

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
    return `Resets ${new Intl.DateTimeFormat(options.locale, { ...base, weekday: "short", hour: "numeric", minute: "2-digit" }).format(at)}`;
  }
  return `Resets ${new Intl.DateTimeFormat(options.locale, { ...base, month: "short", day: "numeric" }).format(at)}`;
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
