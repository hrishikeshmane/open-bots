import type { UsageRange, UsageSummaryView } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import { HOLD_MS, heldState, holdUntil, pricesUnreachable, PROVEN_MS, provenFromCache, rangeKey, recordSummary, type UsageCache } from "./usageCache";

const NOW = Date.parse("2026-10-20T10:00:00.000Z");
const RANGE: UsageRange = { sinceDay: "2026-10-14", untilDay: "2026-10-20", timeZone: "UTC" };
const EMPTY: UsageCache = { summaries: {}, holds: {}, proven: {} };
const DIR = "/home/u/.openbots/claude-bots";

const summary = (pricing: { status: string; fetchedAt: string | null }, models: ReadonlyArray<string> = ["claude-haiku-4-5"]) =>
  ({
    pricing: { ...pricing, source: "litellm" },
    buckets: models.map((model) => ({ model, records: 1, tokens: { output: 10 }, sourcePath: `${DIR}/projects/a.jsonl` })),
  }) as unknown as UsageSummaryView;

const fresh = summary({ status: "fresh", fetchedAt: new Date(NOW - 60_000).toISOString() });
const offline = summary({ status: "unavailable", fetchedAt: null });

describe("usage cache (QA MVP: price fetches only from Usage, never retried on each visit offline)", () => {
  it("reads a failed price fetch from the summary: none at all, or a copy past its day", () => {
    expect(pricesUnreachable(fresh, NOW)).toBe(false);
    expect(pricesUnreachable(offline, NOW)).toBe(true);
    expect(pricesUnreachable(summary({ status: "cached", fetchedAt: new Date(NOW - 2 * HOLD_MS).toISOString() }), NOW)).toBe(true);
    expect(pricesUnreachable(summary({ status: "cached", fetchedAt: new Date(NOW - 3_600_000).toISOString() }), NOW)).toBe(false);
  });

  it("holds a server for a day after prices failed, keeps the answer for its range, and lets go once they work", () => {
    const held = recordSummary(EMPTY, { environmentId: "env", range: RANGE, summary: offline, botsDirs: [DIR], nowMs: NOW });
    expect(holdUntil(held, "env", NOW + 1)).toBe(NOW + HOLD_MS);
    expect(holdUntil(held, "env", NOW + HOLD_MS + 1)).toBeNull();
    expect(holdUntil(held, "other", NOW)).toBeNull();
    expect(heldState(held, "env", RANGE, NOW + HOLD_MS)).toMatchObject({ status: "ready", summary: offline });
    expect(heldState(held, "env", { ...RANGE, untilDay: "2026-10-21" }, NOW + HOLD_MS)).toMatchObject({ status: "error", summary: null });
    const back = recordSummary(held, { environmentId: "env", range: RANGE, summary: fresh, botsDirs: [DIR], nowMs: NOW + 1 });
    expect(holdUntil(back, "env", NOW + 2)).toBeNull();
    expect(back.summaries[rangeKey("env", RANGE)]?.summary).toBe(fresh);
  });

  it("keeps the models Bots ran on for 30 days, unknown until Usage has read once", () => {
    expect(provenFromCache(EMPTY, "env", NOW)).toBeNull();
    const first = recordSummary(EMPTY, { environmentId: "env", range: RANGE, summary: fresh, botsDirs: [DIR], nowMs: NOW });
    expect([...provenFromCache(first, "env", NOW)!]).toEqual(["claude-haiku-4-5"]);
    // Outside the Bots' config dir: not theirs.
    expect([...provenFromCache(recordSummary(EMPTY, { environmentId: "env", range: RANGE, summary: fresh, botsDirs: ["/elsewhere"], nowMs: NOW }), "env", NOW)!]).toEqual([]);
    const later = recordSummary(first, { environmentId: "env", range: { ...RANGE, untilDay: "2026-11-30" }, summary: summary({ status: "fresh", fetchedAt: new Date(NOW + PROVEN_MS).toISOString() }, ["claude-sonnet-4-5"]), botsDirs: [DIR], nowMs: NOW + PROVEN_MS + 1 });
    expect([...provenFromCache(later, "env", NOW + PROVEN_MS + 1)!]).toEqual(["claude-sonnet-4-5"]);
  });

  it("keeps at most six summaries, the newest", () => {
    let cache = EMPTY;
    for (let day = 10; day < 20; day += 1) cache = recordSummary(cache, { environmentId: "env", range: { ...RANGE, untilDay: `2026-10-${day}` }, summary: fresh, botsDirs: [DIR], nowMs: NOW + day });
    expect(Object.keys(cache.summaries)).toHaveLength(6);
    expect(cache.summaries[rangeKey("env", { ...RANGE, untilDay: "2026-10-19" })]).toBeDefined();
    expect(cache.summaries[rangeKey("env", { ...RANGE, untilDay: "2026-10-10" })]).toBeUndefined();
  });
});
