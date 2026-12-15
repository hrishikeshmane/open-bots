/**
 * The "Created routine" chip on the owner's clock, live and after a reload (changelog wave 1): the
 * owner in New York, the server on UTC, Look ahead at 8:30 AM on weekdays (12:30 on T3's row).
 */
import type { RoutineClockEntry } from "@open-bots/bot-kit/routines";
import { routineFeedEvents } from "@open-bots/bot-kit/chat";
import { describe, expect, it } from "vite-plus/test";

import { chipsOnOwnClock, editUnfinished, ownChipSchedule } from "./routineChips";

const OWNER = "America/New_York";
const WEEKDAYS = [1, 2, 3, 4, 5];
const entry: RoutineClockEntry = {
  botId: "chief",
  timeZone: OWNER,
  when: { kind: "daily", time: "08:30", weekdays: WEEKDAYS },
  source: "proposal:primary-look-ahead:chief",
  baseRunCount: 0,
  wrote: { timeOfDay: "12:30", weekdays: WEEKDAYS },
  state: null,
  catchUp: false,
  savedAt: "2026-10-21T12:00:00.000Z",
};
const routine = (schedule: unknown, zone?: string | null) => ({
  id: "task-1",
  title: "Look ahead",
  prompt: "Look ahead at my day.",
  schedule,
  threadId: "thread-1",
  createdAt: "2026-10-21T12:00:00.000Z",
  createdBy: "user",
  ...(zone === undefined ? {} : { zone }),
});
const chip = (routines: ReadonlyArray<ReturnType<typeof routine>>, viewerZone: string) =>
  routineFeedEvents(chipsOnOwnClock(routines, { "task-1": entry }, viewerZone) as never, "thread-1", "en-US", "UTC")[0]?.detail;

describe("the Created routine chip on the owner's clock", () => {
  it("says 8:30 AM after a reload, from T3's row or a snapshot of it on the server's clock", () => {
    // A fresh browser: T3's row as is (12:30, the server's clock).
    expect(chip([routine({ type: "daily", timeOfDay: "12:30", weekdays: WEEKDAYS })], OWNER)).toBe("Weekdays at 8:30 AM");
    // This browser's snapshot of that row, with the server clock's label.
    expect(chip([routine({ type: "daily", timeOfDay: "12:30", weekdays: WEEKDAYS }, "UTC")], OWNER)).toBe("Weekdays at 8:30 AM");
    // Without the fix: the server's time.
    expect(routineFeedEvents([routine({ type: "daily", timeOfDay: "12:30", weekdays: WEEKDAYS }, "UTC")] as never, "thread-1", "en-US", "UTC")[0]?.detail).toBe("Weekdays at 12:30 PM UTC");
  });

  it("says the same as the live chip the routine form recorded", () => {
    const live = ownChipSchedule(entry.when, OWNER, OWNER);
    expect(live).toEqual({ schedule: { type: "daily", timeOfDay: "08:30", weekdays: WEEKDAYS }, zone: null });
    expect(chip([routine(live.schedule, live.zone)], OWNER)).toBe("Weekdays at 8:30 AM");
  });

  it("names the owner's zone to a viewer elsewhere, live and after a reload", () => {
    const live = ownChipSchedule(entry.when, OWNER, "Europe/Berlin");
    expect(chip([routine(live.schedule, live.zone)], "Europe/Berlin")).toBe(`Weekdays at 8:30 AM ${OWNER}`);
    expect(chip([routine({ type: "daily", timeOfDay: "12:30", weekdays: WEEKDAYS }, "UTC")], "Europe/Berlin")).toBe(`Weekdays at 8:30 AM ${OWNER}`);
  });

  it("leaves a chip alone when its routine has no record, or changed since it was recorded", () => {
    const edited = [routine({ type: "daily", timeOfDay: "14:00", weekdays: WEEKDAYS }, "UTC")];
    expect(chipsOnOwnClock(edited, { "task-1": entry }, OWNER)).toBe(edited);
    expect(chipsOnOwnClock(edited, {}, OWNER)).toBe(edited);
    expect(chipsOnOwnClock(edited, null, OWNER)).toBe(edited);
  });

  it("shows a once routine at its own time, not as T3's interval", () => {
    const once: RoutineClockEntry = { ...entry, when: { kind: "once", at: "2026-10-22T08:30" }, wrote: { everyMs: 74_000_000 }, state: "pending" };
    const shown = chipsOnOwnClock([routine({ type: "interval", everyMs: 74_000_000 })], { "task-1": once }, OWNER);
    expect(shown[0]).toMatchObject({ schedule: { type: "once", at: "2026-10-22T08:30" }, zone: null });
  });
});

describe("an edit cut before its record (qa-4 K-3)", () => {
  const daily = (timeOfDay: string, enabled = false) => ({ enabled, schedule: { type: "daily", timeOfDay, weekdays: WEEKDAYS } });

  it("a paused routine whose row is not what the record wrote is unfinished", () => {
    // The edit wrote the row (paused) at 14:15 server time; the stop came before the record took it.
    expect(editUnfinished(daily("14:15"), entry)).toBe(true);
    expect(editUnfinished({ enabled: false, schedule: { type: "daily", timeOfDay: "12:30", weekdays: [1, 2] } }, entry)).toBe(true);
  });

  it("the row the record wrote, a running routine, no record or an old record without `wrote` are not", () => {
    expect(editUnfinished(daily("12:30"), entry)).toBe(false);
    expect(editUnfinished({ enabled: false, schedule: { type: "fixed_time", timeOfDay: "12:30", weekdays: WEEKDAYS } }, entry)).toBe(false);
    expect(editUnfinished(daily("14:15", true), entry), "only a paused one: a running routine's save finished").toBe(false);
    expect(editUnfinished(daily("14:15"), null)).toBe(false);
    expect(editUnfinished(daily("14:15"), { ...entry, wrote: null }), "can't tell: never said").toBe(false);
  });

  it("an interval and a once reminder, by what the record wrote or names", () => {
    const every: RoutineClockEntry = { ...entry, when: { kind: "every", minutes: 30 }, wrote: { everyMs: 1_800_000 } };
    expect(editUnfinished({ enabled: false, schedule: { type: "interval", everyMs: 1_800_000 } }, every)).toBe(false);
    expect(editUnfinished({ enabled: false, schedule: { type: "interval", everyMs: 3_600_000 } }, every)).toBe(true);
    const once: RoutineClockEntry = { ...entry, when: { kind: "once", at: "2026-10-22T08:30" }, wrote: null, state: "pending" };
    expect(editUnfinished({ enabled: false, schedule: { type: "once", runAt: "2026-10-22T12:30:00.000Z" } }, once)).toBe(false);
    expect(editUnfinished({ enabled: false, schedule: { type: "once", runAt: "2026-10-22T13:30:00.000Z" } }, once)).toBe(true);
    expect(editUnfinished({ enabled: false, schedule: { type: "once", runAt: "2026-10-22T13:30:00.000Z" } }, { ...once, state: "done" }), "a reminder that ran is done").toBe(false);
  });
});
