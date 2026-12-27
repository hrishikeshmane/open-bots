/**
 * The routine calendar's next runs (bot-kit routines/week.ts `upcomingRuns`) against T3's own rule:
 * the server's Schedule.ts `nextScheduledRunAt`, chained from each run as ScheduledTaskService does,
 * in the server's zone. The calendar starts from T3's `nextRunAt` and must then land where T3 will.
 */
// bot-kit depends on the adapter, not the other way: its pure files by path (types only from here).
import { t3NextRun } from "../../bot-kit/src/routines/clock.ts";
import { upcomingRuns } from "../../bot-kit/src/routines/week.ts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { ScheduledTaskSchedule } from "@t3tools/contracts/scheduledTask";

type T3Schedule = ScheduledTaskSchedule;
// T3's server source, by its real path (the test runs from packages/t3-adapter; the typecheck sees the
// overlay mount under vendor/, where this relative path differs, so the module is loaded by name).
const SCHEDULE_TS = "../../../vendor/t3code/apps/server/src/scheduledTasks/Schedule.ts";
const { nextScheduledRunAt } = (await import(/* @vite-ignore */ SCHEDULE_TS)) as {
  readonly nextScheduledRunAt: (schedule: T3Schedule, from: DateTime.DateTime) => DateTime.DateTime | null;
};

/** T3's next `count` runs from `fromMs`, its scheduler's way (a zoned "now", then each run). */
function t3Runs(schedule: T3Schedule, zone: string, fromMs: number, count: number): Array<number> {
  const runs: Array<number> = [];
  let from = DateTime.makeZonedUnsafe(fromMs, { timeZone: zone });
  while (runs.length < count) {
    const next = nextScheduledRunAt(schedule, from);
    if (next === null) break;
    runs.push(DateTime.toEpochMillis(next));
    from = DateTime.makeZonedUnsafe(DateTime.toEpochMillis(next), { timeZone: zone });
  }
  return runs;
}

const routine = (schedule: { readonly type: "daily"; readonly timeOfDay: string; readonly weekdays: ReadonlyArray<number> | null } | { readonly type: "interval"; readonly everyMs: number }, nextRunAt: number) => ({
  enabled: true,
  schedule,
  nextRunAt: new Date(nextRunAt).toISOString(),
});

describe("the calendar's next three runs are T3's", () => {
  const zones = ["America/Los_Angeles", "Europe/Berlin", "Asia/Kolkata", "Pacific/Auckland", "UTC"];
  const starts = ["2026-10-14T16:00:00Z", "2026-10-24T12:00:00Z", "2026-10-31T12:00:00Z", "2027-03-13T20:00:00Z", "2026-10-17T23:59:00Z", "2026-12-31T22:30:00Z", "2027-02-26T05:00:00Z"].map(Date.parse);
  const fixed: ReadonlyArray<{ readonly timeOfDay: string; readonly weekdays?: ReadonlyArray<number> }> = [
    { timeOfDay: "07:30" },
    { timeOfDay: "7:05", weekdays: [1, 2, 3, 4, 5] },
    { timeOfDay: "23:59", weekdays: [0, 6] },
    { timeOfDay: "00:00", weekdays: [3] },
    { timeOfDay: "12:15", weekdays: [1, 4] },
  ];

  it("fixed times, in every zone, from T3's next run", () => {
    for (const zone of zones) {
      for (const start of starts) {
        for (const shape of fixed) {
          const t3 = t3Runs({ type: "fixed_time", ...shape } as T3Schedule, zone, start, 3);
          const ours = upcomingRuns(routine({ type: "daily", timeOfDay: shape.timeOfDay, weekdays: shape.weekdays ?? null }, t3[0]!), { nowMs: start, serverZone: zone });
          expect(ours, `${zone} ${new Date(start).toISOString()} ${JSON.stringify(shape)}`).toEqual(t3);
          // bot-kit's mirror of T3's rule agrees run by run.
          expect(t3NextRun(shape, zone, start)).toBe(t3[0]);
        }
      }
    }
  });

  it("intervals, from T3's next run", () => {
    for (const everyMs of [15 * 60_000, 2 * 3_600_000, 26 * 3_600_000, 30_000]) {
      const start = starts[0]!;
      const t3 = t3Runs({ type: "interval", everyMs } as T3Schedule, "UTC", start, 3);
      expect(upcomingRuns(routine({ type: "interval", everyMs }, t3[0]!), { nowMs: start, serverZone: "UTC" })).toEqual(t3);
    }
  });
});
