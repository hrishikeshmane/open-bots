import {
  decodeT3UpsertSchedule as decodeT3Schedule,
  T3_MIN_SCHEDULED_TASK_INTERVAL_MS as MIN_SCHEDULED_TASK_INTERVAL_MS,
} from "@open-bots/t3-adapter/checks";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  isoToT3Weekday,
  isoToT3Weekdays,
  MIN_SPEC_ROUTINE_INTERVAL_MS,
  RoutineSchedule,
  T3_MIN_INTERVAL_MS,
  t3ToIsoWeekday,
  t3ToIsoWeekdays,
  type IsoWeekday,
  type T3Weekday,
} from "./routines.ts";

const decodeSchedule = Schema.decodeUnknownSync(RoutineSchedule);
const ISO: ReadonlyArray<IsoWeekday> = [1, 2, 3, 4, 5, 6, 7];
const T3: ReadonlyArray<T3Weekday> = [0, 1, 2, 3, 4, 5, 6];

describe("weekday mapper (ISO 1 = Monday … 7 = Sunday ↔ T3 0 = Sunday … 6)", () => {
  it("maps every ISO weekday", () => {
    expect(ISO.map(isoToT3Weekday)).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it("maps every T3 weekday back", () => {
    expect(T3.map(t3ToIsoWeekday)).toEqual([7, 1, 2, 3, 4, 5, 6]);
  });

  it("round-trips both ways", () => {
    for (const day of ISO) expect(t3ToIsoWeekday(isoToT3Weekday(day))).toBe(day);
    for (const day of T3) expect(isoToT3Weekday(t3ToIsoWeekday(day))).toBe(day);
  });

  it("maps lists sorted and deduplicated, and keeps 'every day' omitted", () => {
    expect(isoToT3Weekdays([6, 7])).toEqual([0, 6]);
    expect(isoToT3Weekdays([7, 5, 7, 1])).toEqual([0, 1, 5]);
    expect(isoToT3Weekdays(undefined)).toBeUndefined();
    expect(t3ToIsoWeekdays([0, 1])).toEqual([1, 7]);
    expect(t3ToIsoWeekdays(undefined)).toBeUndefined();
  });

  it("produces weekdays T3's own schedule schema accepts, where the raw ISO Sunday fails", () => {
    const schedule = decodeSchedule({ type: "fixed_time", timeOfDay: "07:30", weekdays: [5, 6, 7] });
    if (schedule.type !== "fixed_time") throw new Error("expected fixed_time");
    expect(decodeT3Schedule({ type: "fixed_time", timeOfDay: schedule.timeOfDay, weekdays: isoToT3Weekdays(schedule.weekdays) })).toEqual({
      type: "fixed_time",
      timeOfDay: "07:30",
      weekdays: [0, 5, 6],
    });
    expect(() => decodeT3Schedule({ type: "fixed_time", timeOfDay: "07:30", weekdays: [7] })).toThrow();
  });
});

describe("routine schedule", () => {
  it("floors shared intervals at 5 minutes, above T3's own 1-minute floor", () => {
    expect(T3_MIN_INTERVAL_MS).toBe(MIN_SCHEDULED_TASK_INTERVAL_MS);
    expect(MIN_SPEC_ROUTINE_INTERVAL_MS).toBe(300_000);
    expect(() => decodeSchedule({ type: "interval", everyMs: 60_000 })).toThrow(/5 minutes/);
    expect(() => decodeSchedule({ type: "interval", everyMs: 299_999 })).toThrow();
    expect(() => decodeSchedule({ type: "interval", everyMs: 300_000.5 })).toThrow();
    expect(decodeSchedule({ type: "interval", everyMs: 300_000 })).toEqual({ type: "interval", everyMs: 300_000 });
  });

  it("validates fixed times, ISO weekdays and the timezone hint", () => {
    expect(decodeSchedule({ type: "fixed_time", timeOfDay: "23:59", timezone: "America/Argentina/Buenos_Aires" })).toMatchObject({
      timezone: "America/Argentina/Buenos_Aires",
    });
    expect(decodeSchedule({ type: "fixed_time", timeOfDay: "00:00", timezone: "UTC" })).toMatchObject({ timezone: "UTC" });
    for (const bad of [
      { timeOfDay: "24:00" },
      { timeOfDay: "7:30" },
      { timeOfDay: "07:30", weekdays: [0] },
      { timeOfDay: "07:30", weekdays: [8] },
      { timeOfDay: "07:30", weekdays: [] },
      { timeOfDay: "07:30", weekdays: [1, 1] },
      { timeOfDay: "07:30", timezone: "../etc/localtime" },
      { timeOfDay: "07:30", timezone: "CET 1" },
    ]) {
      expect(() => decodeSchedule({ type: "fixed_time", ...bad }), JSON.stringify(bad)).toThrow();
    }
  });
});
