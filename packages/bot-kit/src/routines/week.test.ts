/**
 * The routine calendar's runs (T3's next run, then its rule), seven days of them on the viewer's
 * clock, and "Catch up on start"'s decision.
 */
import type { RoutineView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { isoAt } from "../chat/format.ts";
import { CATCH_UP_AFTER_MS, catchUpsDue, everyShort, routineWeek, t3NextRun, upcomingRuns, type RoutineClockEntry } from "./index.ts";

// Wednesday Oct 14 2026, 9:00 AM in Los Angeles (PDT, UTC−7).
const NOW = Date.parse("2026-10-14T16:00:00.000Z");
const LA = "America/Los_Angeles";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const routine = (overrides: Partial<RoutineView> = {}): RoutineView => ({
  id: "task-1",
  title: "Morning scan",
  prompt: "Scan my inbox",
  enabled: true,
  schedule: { type: "daily", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
  projectId: "p1" as never,
  threadId: "t1" as never,
  threadMode: "continue",
  model: { instanceId: "claude-bots", model: "opus" },
  runtimeMode: "approval-required",
  nextRunAt: "2026-10-15T14:30:00.000Z",
  lastRunAt: "2026-10-14T14:30:04.000Z",
  lastRunStatus: "succeeded",
  lastRunError: null,
  runCount: 6,
  createdAt: "2026-10-05T15:00:00.000Z",
  updatedAt: "2026-10-14T15:12:00.000Z",
  createdBy: "user",
  creationSource: "web",
  ...overrides,
});
const iso = isoAt;
const daily = (time: string, weekdays: ReadonlyArray<number> | null = null): Pick<RoutineClockEntry, "when" | "timeZone" | "state"> => ({ when: { kind: "daily", time, weekdays }, timeZone: LA, state: null });

describe("upcomingRuns", () => {
  it("starts at T3's next run, then T3's rule on the server's clock", () => {
    const runs = upcomingRuns(routine(), { nowMs: NOW, serverZone: LA });
    // Thu, Fri, then Monday (weekdays only).
    expect(runs.map(iso)).toEqual(["2026-10-15T14:30:00.000Z", "2026-10-16T14:30:00.000Z", "2026-10-19T14:30:00.000Z"]);
  });

  it("lists the launcher's own run first when no server time names it (Berlin 07:30 on a New York computer, Nov 1)", () => {
    // Saturday Oct 31 after its run: the row skips to Monday's 01:30 (T3's next run), the launcher runs Sunday's.
    const berlin = { when: { kind: "daily" as const, time: "07:30", weekdays: null }, timeZone: "Europe/Berlin", state: null };
    const skipped = routine({ schedule: { type: "daily", timeOfDay: "01:30", weekdays: [1] }, nextRunAt: "2026-11-02T06:30:00.000Z" });
    const now = Date.parse("2026-10-31T07:00:00.000Z");
    expect(upcomingRuns(skipped, { nowMs: now, serverZone: "America/New_York", entry: berlin }).map(iso)).toEqual(["2026-11-01T06:30:00.000Z", "2026-11-02T06:30:00.000Z", "2026-11-03T06:30:00.000Z"]);
    // With no server zone known it can't tell: T3's word.
    expect(upcomingRuns(skipped, { nowMs: now, serverZone: null, entry: berlin }).map(iso)[0]).toBe("2026-11-02T06:30:00.000Z");
  });

  it("agrees with T3's own rule chained from each run (t3NextRun), on every schedule", () => {
    for (const schedule of [
      { type: "daily" as const, timeOfDay: "07:30", weekdays: null },
      { type: "daily" as const, timeOfDay: "23:59", weekdays: [0, 6] },
      { type: "daily" as const, timeOfDay: "0:05", weekdays: [3] },
    ]) {
      const first = t3NextRun(schedule, LA, NOW)!;
      const expected = [first, t3NextRun(schedule, LA, first)!, t3NextRun(schedule, LA, t3NextRun(schedule, LA, first)!)!];
      expect(upcomingRuns(routine({ schedule, nextRunAt: iso(first) }), { nowMs: NOW, serverZone: LA })).toEqual(expected);
    }
    const every = routine({ schedule: { type: "interval", everyMs: 2 * HOUR }, nextRunAt: iso(NOW + 30 * 60_000) });
    expect(upcomingRuns(every, { nowMs: NOW, serverZone: LA })).toEqual([NOW + 30 * 60_000, NOW + 150 * 60_000, NOW + 270 * 60_000]);
  });

  it("follows the routine's own clock when the launcher keeps one (the same instants outside DST)", () => {
    const own = upcomingRuns(routine(), { nowMs: NOW, serverZone: "UTC", entry: daily("07:30", [1, 2, 3, 4, 5]) });
    expect(own.map(iso)).toEqual(["2026-10-15T14:30:00.000Z", "2026-10-16T14:30:00.000Z", "2026-10-19T14:30:00.000Z"]);
    // Across the end of DST (Nov 1) the routine keeps 7:30 in LA; the worker re-times T3's row.
    const fall = upcomingRuns(routine({ schedule: { type: "daily", timeOfDay: "14:30", weekdays: null }, nextRunAt: "2026-10-31T14:30:00.000Z" }), { nowMs: Date.parse("2026-10-31T12:00:00Z"), serverZone: "UTC", entry: daily("07:30") });
    expect(fall.map(iso)).toEqual(["2026-10-31T14:30:00.000Z", "2026-11-01T15:30:00.000Z", "2026-11-02T15:30:00.000Z"]);
  });

  it("reads the server's offset from the next run when no launcher says its zone", () => {
    expect(upcomingRuns(routine(), { nowMs: NOW, serverZone: null }).map(iso)).toEqual(["2026-10-15T14:30:00.000Z", "2026-10-16T14:30:00.000Z", "2026-10-19T14:30:00.000Z"]);
  });

  it("has nothing for a paused routine, a webhook, or a once reminder that is over; a once reminder runs once", () => {
    expect(upcomingRuns(routine({ enabled: false }), { nowMs: NOW, serverZone: LA })).toEqual([]);
    expect(upcomingRuns(routine({ schedule: { type: "webhook" }, nextRunAt: null }), { nowMs: NOW, serverZone: LA })).toEqual([]);
    const once = routine({ schedule: { type: "interval", everyMs: 5 * HOUR }, nextRunAt: iso(NOW + 5 * HOUR) });
    const at = { kind: "once" as const, at: "2026-10-14T14:00" };
    expect(upcomingRuns(once, { nowMs: NOW, serverZone: LA, entry: { when: at, timeZone: LA, state: "pending" } })).toEqual([NOW + 5 * HOUR]);
    expect(upcomingRuns(once, { nowMs: NOW, serverZone: LA, entry: { when: at, timeZone: LA, state: "done" } })).toEqual([]);
  });

  it("skips a fixed-time next run T3 will skip (more than 10 minutes past), and keeps one it will still fire", () => {
    const stale = routine({ nextRunAt: "2026-10-14T14:30:00.000Z" });
    expect(upcomingRuns(stale, { nowMs: NOW, serverZone: LA, max: 1 }).map(iso)).toEqual(["2026-10-15T14:30:00.000Z"]);
    const late = routine({ nextRunAt: iso(NOW - 5 * 60_000) });
    expect(upcomingRuns(late, { nowMs: NOW, serverZone: LA, max: 1 })).toEqual([NOW - 5 * 60_000]);
  });
});

describe("routineWeek", () => {
  const twenty = Array.from({ length: 20 }, (_, index) =>
    routine({
      id: `task-${index}`,
      title: `Routine ${index + 1}`,
      schedule: index % 5 === 4 ? { type: "interval", everyMs: (index + 1) * HOUR / 5 } : { type: "daily", timeOfDay: `${String(6 + (index % 12)).padStart(2, "0")}:00`, weekdays: index % 3 === 0 ? [1, 2, 3, 4, 5] : null },
      nextRunAt: null,
    }),
  ).map((entry) => ({ ...entry, nextRunAt: iso(entry.schedule.type === "interval" ? NOW + entry.schedule.everyMs : t3NextRun(entry.schedule as { timeOfDay: string; weekdays: ReadonlyArray<number> | null }, LA, NOW)!) }));

  it("lays seven days out on the viewer's clock, today first, runs in time order", () => {
    const week = routineWeek(twenty, { nowMs: NOW, timeZone: LA, serverZone: LA, locale: "en-US" });
    expect(week.days.map((day) => day.key)).toEqual(["2026-10-14", "2026-10-15", "2026-10-16", "2026-10-17", "2026-10-18", "2026-10-19", "2026-10-20"]);
    expect(week.days.map((day) => day.label)).toEqual(["Today", "Tomorrow", "Fri", "Sat", "Sun", "Mon", "Tue"]);
    expect(week.days[1]!.date).toBe("Oct 15");
    for (const day of week.days) expect(day.runs.map((run) => run.atMs)).toEqual(day.runs.map((run) => run.atMs).toSorted((a, b) => a - b));
    // Today: only what is still to come (9 AM onwards).
    expect(week.days[0]!.runs.every((run) => run.atMs > NOW)).toBe(true);
    expect(week.days[1]!.runs[0]).toMatchObject({ time: "6:00 AM", title: "Routine 1" });
    // Weekday-only routines are off on Saturday.
    expect(week.days[3]!.runs.some((run) => run.routineId === "task-0")).toBe(false);
  });

  it("folds a routine that runs more than three times a day into one line per day", () => {
    const week = routineWeek(twenty, { nowMs: NOW, timeZone: LA, serverZone: LA, locale: "en-US" });
    const tomorrow = week.days[1]!;
    // Routine 5 runs every hour: one line, 24 runs.
    expect(tomorrow.repeats.find((repeat) => repeat.routineId === "task-4")).toMatchObject({ every: "Every hour", everyShort: "Every hour", count: 24 });
    expect(tomorrow.repeats.find((repeat) => repeat.routineId === "task-14")).toMatchObject({ every: "Every 3 hours", everyShort: "Every 3 h" });
    expect(everyShort(45 * 60_000)).toBe("Every 45 min");
    expect(everyShort(36 * HOUR)).toBe("Every 36 hours");
    expect(tomorrow.runs.some((run) => run.routineId === "task-4")).toBe(false);
    // Every 4 hours is 6 a day: folded too; never more than three blocks of one routine in a day.
    for (const day of week.days) {
      const per = new Map<string, number>();
      for (const run of day.runs) per.set(run.routineId, (per.get(run.routineId) ?? 0) + 1);
      expect(Math.max(0, ...per.values())).toBeLessThanOrEqual(3);
    }
  });

  it("lists paused and unscheduled routines apart", () => {
    const week = routineWeek([routine({ id: "a", enabled: false }), routine({ id: "b", title: "Hook", schedule: { type: "webhook" }, nextRunAt: null }), routine({ id: "c" })], { nowMs: NOW, timeZone: LA, serverZone: LA });
    expect(week.paused.map((entry) => entry.routineId)).toEqual(["a"]);
    expect(week.unscheduled.map((entry) => entry.title)).toEqual(["Hook"]);
    expect(week.total).toBe(4);
  });

  it("names DST days right (seven calendar days across the fall-back day)", () => {
    const week = routineWeek([routine()], { nowMs: Date.parse("2026-10-30T19:00:00Z"), timeZone: LA, serverZone: LA });
    expect(week.days.map((day) => day.key)).toEqual(["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"]);
  });
});

describe("catchUpsDue", () => {
  // Thursday 9:00 AM: Thursday's 7:30 was skipped (T3's next run is Friday's); it last ran Wednesday.
  const nowMs = Date.parse("2026-10-15T16:00:00.000Z");
  const missed = routine({ nextRunAt: "2026-10-16T14:30:00.000Z", lastRunAt: "2026-10-14T14:30:04.000Z" });
  const on = { "task-1": { catchUp: true, when: { kind: "daily" as const, time: "07:30", weekdays: [1, 2, 3, 4, 5] } } };
  const base = { nowMs, serverZone: LA, entries: on, armedSince: { "task-1": "2026-10-10T00:00:00.000Z" }, done: new Set<string>(), room: 48 };

  it("runs a missed routine with the switch on, once", () => {
    expect(catchUpsDue([missed], base)).toEqual([{ id: "task-1", dueAt: "2026-10-15T14:30:00.000Z", count: 1 }]);
    expect(catchUpsDue([missed], { ...base, done: new Set(["task-1"]) })).toEqual([]);
  });

  it("never with the switch off, without the launcher's word, paused, running, or for a once or repeating routine", () => {
    expect(catchUpsDue([missed], { ...base, entries: { "task-1": { ...on["task-1"], catchUp: false } } })).toEqual([]);
    expect(catchUpsDue([missed], { ...base, entries: {} })).toEqual([]);
    expect(catchUpsDue([missed], { ...base, armedSince: {} })).toEqual([]);
    expect(catchUpsDue([routine({ ...missed, enabled: false })], base)).toEqual([]);
    expect(catchUpsDue([routine({ ...missed, lastRunStatus: "running" })], base)).toEqual([]);
    expect(catchUpsDue([routine({ ...missed, schedule: { type: "interval", everyMs: DAY } })], base)).toEqual([]);
    expect(catchUpsDue([missed], { ...base, entries: { "task-1": { catchUp: true, when: { kind: "once", at: "2026-10-15T07:30" } } } })).toEqual([]);
  });

  it("only when more than 12 hours behind: a Run now before the slot covers it", () => {
    const ranEarly = routine({ ...missed, lastRunAt: iso(nowMs - 3 * HOUR) });
    expect(catchUpsDue([ranEarly], base)).toEqual([]);
    const justOver = routine({ ...missed, lastRunAt: iso(nowMs - CATCH_UP_AFTER_MS - 60_000) });
    expect(catchUpsDue([justOver], base).map((entry) => entry.id)).toEqual(["task-1"]);
  });

  it("not when its next slot is under 2 hours off (a catch-up then would run it twice in a row)", () => {
    // Friday's 7:30 AM slot (14:30Z) is next: at 5:31 AM it is under 2 hours off, at 5:29 AM it isn't.
    expect(catchUpsDue([missed], { ...base, nowMs: Date.parse("2026-10-16T12:31:00.000Z") })).toEqual([]);
    expect(catchUpsDue([missed], { ...base, nowMs: Date.parse("2026-10-16T12:29:00.000Z") }).map((entry) => entry.id)).toEqual(["task-1"]);
  });

  it("not when the slot was before the launcher saw it armed (a pause over the slot is no miss)", () => {
    expect(catchUpsDue([missed], { ...base, armedSince: { "task-1": "2026-10-15T15:59:00.000Z" } })).toEqual([]);
  });

  it("stays under the cap: no room, none; else the oldest misses first", () => {
    const other = routine({ id: "task-2", schedule: { type: "daily", timeOfDay: "06:00", weekdays: null }, nextRunAt: "2026-10-16T13:00:00.000Z", lastRunAt: "2026-10-14T13:00:00.000Z" });
    const entries = { ...on, "task-2": { catchUp: true, when: { kind: "daily" as const, time: "06:00", weekdays: null } } };
    const armedSince = { "task-1": "2026-10-10T00:00:00.000Z", "task-2": "2026-10-10T00:00:00.000Z" };
    expect(catchUpsDue([missed, other], { ...base, entries, armedSince, room: 0 })).toEqual([]);
    expect(catchUpsDue([missed, other], { ...base, entries, armedSince, room: 1 }).map((entry) => entry.id)).toEqual(["task-2"]);
    expect(catchUpsDue([missed, other], { ...base, entries, armedSince }).map((entry) => entry.id)).toEqual(["task-2", "task-1"]);
  });
});
