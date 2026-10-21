import { describe, expect, it } from "vite-plus/test";

import { costLine, costShort, costTitle, daysBefore, routineCosts, shortTokens, weekLine, weekTotals } from "./costs.ts";
import { botLimitsStatus, EMPTY_LIMITS_CONFIG, HANDOFF_ROUTINE_ID, observeBot, type BotLedger, type LedgerRun } from "./index.ts";

const run = (routineId: string, at: string | null, weighted: number | null, extra: Partial<LedgerRun> = {}): LedgerRun => ({
  key: `${routineId}:${at}`,
  routineId,
  runId: `run:${at}`,
  at,
  trigger: "scheduled",
  weighted,
  settled: true,
  ...extra,
});
const ledger = (runs: ReadonlyArray<LedgerRun>): BotLedger => ({ runs, seen: {}, pause: null, events: [] });

describe("routineCosts", () => {
  const NOW = Date.parse("2026-10-21T12:00:00Z");

  it("the last settled run's tokens and the 7-day average of settled runs that reported tokens", () => {
    const costs = routineCosts(
      ledger([
        run("brief", "2026-10-13T08:00:00Z", 99_000), // 8 days back: outside the week
        run("brief", "2026-10-15T08:00:00Z", 8_000),
        run("brief", "2026-10-18T08:00:00Z", null), // not reported: never a 0
        run("brief", "2026-10-20T08:00:00Z", 9_000),
        run("brief", "2026-10-21T08:00:00Z", 12_400),
        run("brief", "2026-10-21T11:30:00Z", null, { settled: false, trigger: "manual" }), // still running (your Run now counts too)
        run("sweep", "2026-10-21T09:00:00Z", null),
        run(HANDOFF_ROUTINE_ID, "2026-10-21T09:00:00Z", 5_000),
      ]),
      { nowMs: NOW, timeZone: "UTC" },
    );
    expect(costs.brief).toEqual({ lastRunAt: "2026-10-21T11:30:00Z", last: 12_400, average: 9_800, runs: 5, measured: 3 });
    expect(costs.sweep).toEqual({ lastRunAt: "2026-10-21T09:00:00Z", last: null, average: null, runs: 1, measured: 0 });
    expect(costs[HANDOFF_ROUTINE_ID]).toBeUndefined();
    expect(costLine(costs.brief)).toBe("12.4k tokens · avg 9.8k");
    expect(costShort(costs.brief)).toBe("12.4k · avg 9.8k");
    expect(costShort(costs.sweep)).toBe("no tokens");
    expect(costLine(costs.sweep)).toBe("Tokens not reported");
    expect(costLine(undefined)).toBeNull();
    expect(costTitle(costs.brief)).toBe("Last run: 12,400 weighted tokens. 7-day average: 9,800 over 3 runs.");
  });

  it("an honest — when the newest settled run reported none, or nothing in the week did", () => {
    const costs = routineCosts(ledger([run("a", "2026-10-20T08:00:00Z", 3_000), run("a", "2026-10-21T08:00:00Z", null)]), { nowMs: NOW, timeZone: "UTC" });
    expect(costLine(costs.a)).toBe("— · avg 3k");
    const old = routineCosts(ledger([run("b", "2026-10-10T08:00:00Z", 3_000)]), { nowMs: NOW, timeZone: "UTC" });
    expect(costLine(old.b)).toBe("3k tokens · avg —");
    expect(old.b!.runs).toBe(0);
  });
});

describe("weekTotals", () => {
  it("the last seven local days on the owner's calendar, handoffs left out", () => {
    const NOW = Date.parse("2026-10-21T12:00:00Z");
    const week = weekTotals(
      ledger([run("a", "2026-10-14T23:59:00Z", 1_000), run("a", "2026-10-15T00:00:00Z", 2_000), run("a", "2026-10-21T08:00:00Z", null), run(HANDOFF_ROUTINE_ID, "2026-10-21T08:00:00Z", 5_000), run("a", null, 7_000)]),
      { nowMs: NOW, timeZone: "UTC" },
    );
    expect(week).toEqual({ from: "2026-10-15", to: "2026-10-21", timeZone: "UTC", runs: 2, weightedTokens: 2_000, runsWithoutTokens: 1 });
    expect(weekLine(week)).toBe("This week: 2 runs · 2k tokens");
    expect(weekLine({ ...week, runs: 1, runsWithoutTokens: 1, weightedTokens: 0 })).toBe("This week: 1 run · tokens not reported");
    expect(weekLine({ ...week, runs: 0 })).toBeNull();
  });

  it("is seven calendar days across a DST change (a 25-hour day in London)", () => {
    // British Summer Time ends on Sunday 2026-10-25 (01:00 UTC): that day has 25 hours.
    const zone = "Europe/London";
    const NOW = Date.parse("2026-10-28T00:30:00Z"); // 00:30 GMT on Wednesday the 28th
    const runs = [
      run("a", "2026-10-21T22:30:00Z", 1), // 23:30 BST on the 21st: the day before the window
      run("a", "2026-10-21T23:30:00Z", 10), // 00:30 BST on the 22nd: the window's first day
      run("a", "2026-10-25T00:30:00Z", 100), // 01:30 BST, the hour that repeats
      run("a", "2026-10-25T01:30:00Z", 1_000), // 01:30 GMT, the same wall time again
      run("a", "2026-10-28T00:10:00Z", 10_000), // today
    ];
    const week = weekTotals(ledger(runs), { nowMs: NOW, timeZone: zone });
    expect(week.from).toBe("2026-10-22");
    expect(week.to).toBe("2026-10-28");
    expect(week.weightedTokens).toBe(11_110);
    // 24-hour steps back from 00:30 would have lost a day here; calendar days don't.
    expect(daysBefore("2026-10-28", 6)).toBe("2026-10-22");
    expect(daysBefore("2026-03-01", 1)).toBe("2026-02-28");
    // And spring forward (2026-03-29 has 23 hours).
    const spring = weekTotals(ledger([run("a", "2026-03-23T00:30:00Z", 5), run("a", "2026-03-29T23:30:00Z", 7)]), { nowMs: Date.parse("2026-03-29T23:45:00Z"), timeZone: zone });
    expect([spring.from, spring.to, spring.weightedTokens]).toEqual(["2026-03-24", "2026-03-30", 7]);
  });
});

describe("the ledger keeps eight days for the costs", () => {
  it("keeps runs a week old, drops older ones", () => {
    const NOW = Date.parse("2026-10-21T12:00:00Z");
    const kept = observeBot(ledger([run("a", "2026-10-14T08:00:00Z", 1), run("a", "2026-10-12T08:00:00Z", 1)]), { routines: [], runs: [], nowMs: NOW, timeZone: "UTC" });
    expect(kept.runs.map((entry) => entry.at)).toEqual(["2026-10-14T08:00:00Z"]);
  });

  it("botLimitsStatus serves the costs and the week on the owner's calendar", () => {
    const NOW = Date.parse("2026-10-21T23:30:00Z"); // already the 22nd in Auckland
    const status = botLimitsStatus("ada", EMPTY_LIMITS_CONFIG, ledger([run("a", "2026-10-21T20:00:00Z", 4_000)]), { nowMs: NOW, timeZone: "UTC", weekTimeZone: "Pacific/Auckland" });
    expect(status.week).toMatchObject({ to: "2026-10-22", timeZone: "Pacific/Auckland", runs: 1, weightedTokens: 4_000 });
    expect(status.routineCosts?.a?.last).toBe(4_000);
    expect(status.today.day).toBe("2026-10-21");
  });
});

describe("shortTokens", () => {
  it("reads short", () => {
    expect([980, 1_000, 12_400, 99_960, 184_200, 1_250_000, 12_000_000].map(shortTokens)).toEqual(["980", "1k", "12.4k", "100k", "184k", "1.3M", "12M"]);
  });
});
