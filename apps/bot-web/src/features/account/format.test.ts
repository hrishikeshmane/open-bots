import { describe, expect, it } from "vite-plus/test";

import { formatPercent, formatReset, formatTokens, formatUsd, windowPeriod } from "./format";

describe("account formatting", () => {
  it("abbreviates token counts", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(1234)).toBe("1.2k");
    expect(formatTokens(20_000)).toBe("20k");
    expect(formatTokens(1_250_000)).toBe("1.3M");
    expect(formatTokens(412_000_000)).toBe("412M");
  });

  it("formats API-equivalent cost honestly", () => {
    expect(formatUsd(0)).toBe("$0");
    expect(formatUsd(0.004)).toBe("<$0.01");
    expect(formatUsd(4.1)).toBe("$4.10");
    expect(formatUsd(1234.5)).toBe("$1,235");
  });

  it("rounds and clamps percentages", () => {
    expect(formatPercent(38.2)).toBe("38%");
    expect(formatPercent(0.3)).toBe("<1%");
    expect(formatPercent(0)).toBe("0%");
    expect(formatPercent(140)).toBe("100%");
  });

  it("says when a window resets", () => {
    const now = Date.UTC(2026, 9, 14, 10, 0); // Wed 2026-10-14 10:00 UTC
    const options = { locale: "en-US", timeZone: "UTC" };
    expect(formatReset("2026-10-15T09:00:00.000Z", now, options)).toBe("Resets Thu 9:00 AM");
    expect(formatReset("2026-10-14T12:05:00.000Z", now, { ...options, relative: true })).toBe("Resets in 2h 5m");
    expect(formatReset("2026-10-30T09:00:00.000Z", now, options)).toBe("Resets Oct 30");
    expect(formatReset("2026-10-14T09:00:00.000Z", now, options)).toBe("Resets now");
    expect(formatReset(null, now)).toBeNull();
    expect(formatReset("garbage", now)).toBeNull();
  });

  it("names the window's period", () => {
    expect(windowPeriod("weekly", "Week")).toBe("of this week");
    expect(windowPeriod("other", "Opus week")).toBe("of Opus week");
  });
});
