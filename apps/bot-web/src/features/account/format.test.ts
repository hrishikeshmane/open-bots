import { describe, expect, it } from "vite-plus/test";

import { forecastWords, formatPercent, formatReset, formatTokens, formatUsd, ringWindows, windowPeriod } from "./format";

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

describe("the forecast's words (honest: an estimate, never a promise)", () => {
  const now = Date.parse("2026-10-14T16:00:00Z");
  const reset = Date.parse("2026-10-17T10:30:00Z");
  const base = { basis: "estimate" as const, planned: 9, used: 62, left: 38, fits: true, atLimit: false, resetsAtMs: reset, runs: 13, unmeasured: [] as ReadonlyArray<string> };
  const words = (overrides: Partial<typeof base> | Record<string, unknown> = {}) => forecastWords({ ...base, ...overrides } as typeof base, now, { locale: "en-US", timeZone: "UTC" });

  it("fits: says what it rests on and never promises", () => {
    expect(words()).toEqual({ title: "Scheduled work should fit this week.", line: "Going by recent runs, routines need about 9% before Sat 10:30 AM, which leaves about 29% for you." });
    expect(words({ unmeasured: ["a", "b"] }).line).toMatch(/Not counting 2 routines with no runs to go by yet\.$/);
  });

  it("may not fit, at the limit, nothing due", () => {
    expect(words({ planned: 14, left: 9, fits: false })).toEqual({
      title: "Scheduled work may not fit this week.",
      line: "Going by recent runs, routines need about 14% before Sat 10:30 AM, and 9% is left. At the limit, routines stop with a plan-limit notice.",
    });
    expect(words({ atLimit: true, left: 0, used: 100, fits: false }).title).toBe("This week's limit is used up.");
    expect(words({ basis: "nothing-due", planned: 0 }).title).toBe("No routines are due before the limit resets.");
  });

  it("with nothing to go by, says there isn't enough to tell, and shows no planned number", () => {
    for (const basis of ["no-history", "no-ratio"] as const) {
      const said = words({ basis, planned: null, fits: null });
      expect(said.title).toBe("Not enough to tell yet.");
      expect(said.line).not.toMatch(/about \d/);
    }
    expect(words({ basis: "no-ratio", planned: null, fits: null, used: 0 }).line).toMatch(/None of this week's limit is used yet/);
  });
});

describe("ringWindows", () => {
  const win = (id: string, kind: string, label: string) => ({ id, kind, label, usedPercent: 10, resetsAt: null, windowDurationMins: null });
  it("session, the week, then a model's own week under the provider's name", () => {
    const meter = { account: {} as never, window: win("seven_day", "weekly", "Week"), windows: [win("five_hour", "session", "5-hour"), win("seven_day", "weekly", "Week"), win("seven_day_opus", "weekly", "Opus week")], label: "Max", note: null };
    expect(ringWindows(meter).map((ring) => ring.title)).toEqual(["This session", "This week", "Opus week"]);
    expect(ringWindows(null)).toEqual([]);
  });
});
