import { describe, expect, it } from "vite-plus/test";

import { dayCounts, EMPTY_BOT_LEDGER, HANDOFF_ROUTINE_ID, observeBot, withHandoffRuns } from "./index.ts";

const NOW = Date.parse("2026-10-16T15:00:00.000Z");

describe("handoff runs as automatic work (docs/hld/handoffs-rooms.md §2.9)", () => {
  it("counts each handoff and result run once, today, as automatic", () => {
    const runs = [
      { key: "handoff:ho_1", runId: "run-1", at: "2026-10-16T14:00:00.000Z" },
      { key: "answer:ho_1", runId: "run-2", at: "2026-10-16T14:10:00.000Z" },
    ];
    const once = withHandoffRuns(EMPTY_BOT_LEDGER, runs, NOW);
    expect(once.runs.map((run) => [run.key, run.routineId, run.trigger])).toEqual([
      ["handoff:ho_1", HANDOFF_ROUTINE_ID, "unknown"],
      ["answer:ho_1", HANDOFF_ROUTINE_ID, "unknown"],
    ]);
    expect(withHandoffRuns(once, runs, NOW)).toBe(once);
    expect(dayCounts(once, { nowMs: NOW, timeZone: "UTC" }).automaticRuns).toBe(2);
    // A routine look after keeps them.
    const looked = observeBot(once, { routines: [], runs: [], nowMs: NOW, timeZone: "UTC" });
    expect(dayCounts(looked, { nowMs: NOW, timeZone: "UTC" }).automaticRuns).toBe(2);
    // Older than the ledger keeps runs: not added.
    expect(withHandoffRuns(EMPTY_BOT_LEDGER, [{ key: "handoff:old", runId: "r", at: "2026-10-01T00:00:00.000Z" }], NOW)).toBe(EMPTY_BOT_LEDGER);
  });
});
