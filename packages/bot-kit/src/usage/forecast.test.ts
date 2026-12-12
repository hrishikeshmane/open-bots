/**
 * The weekly forecast (settings-plus §1.9): fits, does not fit, exactly at the limit, no data, a
 * routine with no cost history yet, a window that resets mid-week. The three weeks named A, B and C
 * are the ones worked by hand in the unit's report.
 */
import type { PlanWindowView, UsageSummaryView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { isoAt } from "../chat/format.ts";
import { botsWeighted, roundedShares, usageForecast, usedSplit, weeklyReset, type ForecastInput } from "./index.ts";

// Wednesday Oct 14 2026, 9:00 AM in Los Angeles (PDT, UTC−7).
const NOW = Date.parse("2026-10-14T16:00:00.000Z");
const LA = "America/Los_Angeles";
const HOUR = 3_600_000;
// Saturday 03:30 in Los Angeles.
const SAT = "2026-10-17T10:30:00.000Z";

const week = (usedPercent: number, resetsAt: string | null = SAT, kind = "weekly"): PlanWindowView => ({ id: "seven_day", kind, label: "Week", usedPercent, resetsAt, windowDurationMins: 7 * 24 * 60 });
// Weekdays at 07:30 on the server's clock (Los Angeles): next Thu 07:30.
const morning = { id: "morning", enabled: true, schedule: { type: "daily" as const, timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] }, nextRunAt: "2026-10-15T14:30:00.000Z" };
// Every 6 hours from 10:00 today.
const inbox = { id: "inbox", enabled: true, schedule: { type: "interval" as const, everyMs: 6 * HOUR }, nextRunAt: isoAt(NOW + HOUR) };

const input = (overrides: Partial<ForecastInput> = {}): ForecastInput => ({
  nowMs: NOW,
  window: week(62),
  routines: [morning, inbox],
  costs: { morning: { average: 30_000 }, inbox: { average: 4_000 } },
  hostWeighted: 2_000_000,
  serverZone: LA,
  ...overrides,
});

describe("usageForecast", () => {
  it("week A, fits: 2 + 11 runs before Saturday's reset are about 3% of the plan, and 38% is left", () => {
    const forecast = usageForecast(input())!;
    // morning: Thu, Fri (Sat is no weekday). inbox: Wed 17:00Z, then every 6 h to Sat 05:00Z.
    expect([forecast.runs, forecast.pricedRuns]).toEqual([13, 13]);
    // (2 × 30k + 11 × 4k) weighted × 62% / 2M weighted.
    expect(forecast.planned).toBeCloseTo((104_000 * 62) / 2_000_000, 10);
    expect(forecast).toMatchObject({ basis: "estimate", used: 62, left: 38, fits: true, over: 0, atLimit: false, unmeasured: [], resetsAtMs: Date.parse(SAT) });
  });

  it("week B, does not fit: a costly routine late in the week goes 35 points over", () => {
    const forecast = usageForecast(input({ window: week(90), costs: { morning: { average: 30_000 }, inbox: { average: 40_000 } }, hostWeighted: 1_000_000 }))!;
    // (60k + 440k) × 90 / 1M = 45, against 10 left.
    expect(forecast.planned).toBeCloseTo(45, 10);
    expect(forecast).toMatchObject({ basis: "estimate", left: 10, fits: false, atLimit: false });
    expect(forecast.over).toBeCloseTo(35, 10);
  });

  it("week C, a window that resets mid-week: runs after the reset are next week's, and a new routine isn't priced", () => {
    // Resets tomorrow at noon UTC: morning's Thu 14:30Z run is after it.
    const fresh = { id: "fresh", enabled: true, schedule: { type: "interval" as const, everyMs: 12 * HOUR }, nextRunAt: isoAt(NOW + 4 * HOUR) };
    const forecast = usageForecast(input({ window: week(50, "2026-10-15T12:00:00.000Z"), routines: [morning, inbox, fresh], costs: { morning: { average: 30_000 }, inbox: { average: 5_000 } }, hostWeighted: 500_000 }))!;
    // inbox: Wed 17:00Z, 23:00Z, Thu 05:00Z, 11:00Z. fresh: Wed 20:00Z, Thu 08:00Z (no history). morning: none.
    expect([forecast.runs, forecast.pricedRuns]).toEqual([6, 4]);
    expect(forecast.unmeasured).toEqual(["fresh"]);
    // 4 × 5k × 50 / 500k = 2.
    expect(forecast.planned).toBeCloseTo(2, 10);
    expect(forecast).toMatchObject({ basis: "estimate", left: 50, fits: true });
  });

  it("a run exactly at the reset belongs to the next window", () => {
    const hourly = { id: "hourly", enabled: true, schedule: { type: "interval" as const, everyMs: HOUR }, nextRunAt: isoAt(NOW + HOUR) };
    const forecast = usageForecast(input({ window: week(10, isoAt(NOW + 3 * HOUR)), routines: [hourly], costs: { hourly: { average: 1 } } }))!;
    expect(forecast.runs).toBe(2);
  });

  it("exactly what is left still fits; anything at a full plan does not", () => {
    const hourly = { id: "hourly", enabled: true, schedule: { type: "interval" as const, everyMs: HOUR }, nextRunAt: isoAt(NOW + 30 * 60_000) };
    // 3 runs × 100k × 70 / 700k = 30, and 30 is left.
    const exact = usageForecast(input({ window: week(70, isoAt(NOW + 3 * HOUR)), routines: [hourly], costs: { hourly: { average: 100_000 } }, hostWeighted: 700_000 }))!;
    expect(exact.planned).toBe(30);
    expect(exact).toMatchObject({ left: 30, fits: true, over: 0 });
    const full = usageForecast(input({ window: week(100) }))!;
    expect(full).toMatchObject({ atLimit: true, left: 0, fits: false });
    expect(full.over).toBeGreaterThan(0);
    // At the limit with nothing due, nothing is waiting.
    expect(usageForecast(input({ window: week(100), routines: [] }))).toMatchObject({ basis: "nothing-due", atLimit: true, planned: 0, fits: true });
  });

  it("no data: no window, a session window, a window already reset, or no usage to read is no forecast", () => {
    expect(usageForecast(input({ window: null }))).toBeNull();
    expect(usageForecast(input({ window: week(40, SAT, "session") }))).toBeNull();
    expect(usageForecast(input({ window: week(40, null) }))).toBeNull();
    expect(usageForecast(input({ window: week(40, isoAt(NOW - 1)) }))).toBeNull();
    // A window, but this computer's scan has no tokens for it: nothing to turn tokens into points.
    for (const hostWeighted of [null, 0]) expect(usageForecast(input({ hostWeighted }))).toMatchObject({ basis: "no-ratio", planned: null, fits: null, runs: 13 });
    // Nothing used yet: the ratio is 0 ÷ something, which says nothing about what a run costs.
    expect(usageForecast(input({ window: week(0) }))).toMatchObject({ basis: "no-ratio", planned: null, fits: null });
  });

  it("routines with no cost history yet: not enough to tell, never a 0", () => {
    const forecast = usageForecast(input({ costs: {} }))!;
    expect(forecast).toMatchObject({ basis: "no-history", planned: null, fits: null, runs: 13, pricedRuns: 0, unmeasured: ["morning", "inbox"] });
    // A routine whose runs reported no tokens (an average of null) is the same.
    expect(usageForecast(input({ costs: { morning: { average: null }, inbox: { average: null } } }))?.basis).toBe("no-history");
  });

  it("nothing due before the reset plans nothing; a paused routine plans nothing", () => {
    expect(usageForecast(input({ routines: [{ ...morning, enabled: false }, { ...inbox, enabled: false }] }))).toMatchObject({ basis: "nothing-due", planned: 0, fits: true, runs: 0 });
  });
});

describe("weeklyReset", () => {
  it("only a weekly window that hasn't reset", () => {
    expect(weeklyReset(week(1), NOW)).toBe(Date.parse(SAT));
    expect(weeklyReset(week(1, "not a date"), NOW)).toBeNull();
    expect(weeklyReset(null, NOW)).toBeNull();
  });
});

describe("the used split", () => {
  const tokens = (input: number, output = 0) => ({ uncachedInput: input, cachedInput: 0, cacheCreation: 0, output, reasoning: 0 });
  const bucket = (sourcePath: string | null, provider: string, day: string, t: ReturnType<typeof tokens>) => ({ sourcePath, provider, day, model: "m", tokens: t, records: 1, costUsd: 0, costSource: "unpriced" });
  const summary = {
    buckets: [
      bucket("/home/u/.openbots/claude-bots/projects/a", "claude", "2026-10-12", tokens(1_000, 100)),
      bucket("/home/u/.claude/projects/b", "claude", "2026-10-12", tokens(3_000, 300)),
      bucket("/home/u/.openbots/claude-bots/projects/a", "claude", "2026-10-09", tokens(9_999)),
      bucket("/home/u/.openbots/claude-bots/projects/a", "codex", "2026-10-12", tokens(9_999)),
    ],
    sources: [],
  } as unknown as UsageSummaryView;

  it("the Bots' weighted tokens: their dirs, their provider, from the window's first day", () => {
    expect(botsWeighted(summary, ["/home/u/.openbots/claude-bots"], { provider: "claude", sinceDay: "2026-10-10" })).toBe(1_000 + 100 * 5);
  });

  it("splits the used percent by token share, never past the whole", () => {
    expect(usedSplit({ used: 60, botsWeighted: 1_500, hostWeighted: 6_000 })).toEqual({ bots: 15, other: 45 });
    expect(usedSplit({ used: 60, botsWeighted: 9_000, hostWeighted: 6_000 })).toEqual({ bots: 60, other: 0 });
    expect(usedSplit({ used: 60, botsWeighted: null, hostWeighted: 6_000 })).toBeNull();
    expect(usedSplit({ used: 60, botsWeighted: 1, hostWeighted: 0 })).toBeNull();
  });

  it("rounds a legend that adds up, and a sliver of a plan reads 1, not 0", () => {
    expect(roundedShares({ bots: 20.5, other: 41.4 }, 61.9, 0.3)).toEqual({ used: 62, bots: 21, other: 41, planned: 1 });
    expect(roundedShares(null, 62, null)).toEqual({ used: 62, bots: null, other: null, planned: null });
  });
});
