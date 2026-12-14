import { describe, expect, it } from "vite-plus/test";

import { describeSchedule, withScheduleZone } from "../chat/schedule.ts";

import * as clock from "./clock.ts";
import {
  canonicalTimeZone,
  clockActions,
  localAt,
  nextOccurrence,
  nextRuns,
  onceInstant,
  onceSchedule,
  parseClockEntry,
  runsPerDay,
  safeServerSchedule,
  t3NextRun,
  t3ScheduleFor,
  serverScheduleFor,
  wallInZone,
  wallParts,
  whenOfSchedule,
  whenText,
  type ClockRow,
  type RoutineClockEntry,
} from "./clock.ts";

const at = (iso: string) => Date.parse(iso);
const DAY = 86_400_000;
// @effect-diagnostics-next-line globalDate:off
const isoOf = (ms: number): string => new Date(ms).toISOString();
const weekdays = { kind: "daily" as const, time: "07:30", weekdays: [1, 2, 3, 4, 5] };
const everyDay = { kind: "daily" as const, time: "07:30", weekdays: null };

describe("a routine's time in its zone, on the server's clock", () => {
  it("converts a Berlin morning to a UTC server, summer and winter", () => {
    expect(serverScheduleFor(weekdays, "Europe/Berlin", "UTC", at("2026-07-01T12:00:00Z"))).toEqual({ type: "daily", timeOfDay: "05:30", weekdays: [1, 2, 3, 4, 5] });
    expect(serverScheduleFor(weekdays, "Europe/Berlin", "UTC", at("2026-12-01T12:00:00Z"))).toEqual({ type: "daily", timeOfDay: "06:30", weekdays: [1, 2, 3, 4, 5] });
    // The same zone needs no conversion.
    expect(serverScheduleFor(weekdays, "Europe/Berlin", "Europe/Berlin", at("2026-07-01T12:00:00Z"))).toEqual({ type: "daily", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] });
  });

  it("re-times across DST: the run after the change gets the new server time", () => {
    // Saturday Oct 24, 2026, before its 07:30 CEST run: that run is at 05:30 UTC.
    expect(serverScheduleFor(everyDay, "Europe/Berlin", "UTC", at("2026-10-24T04:00:00Z"))?.timeOfDay).toBe("05:30");
    // After it: the next is Sunday 07:30 CET (summer time ended at 01:00 UTC), 06:30 UTC.
    expect(serverScheduleFor(everyDay, "Europe/Berlin", "UTC", at("2026-10-24T06:00:00Z"))?.timeOfDay).toBe("06:30");
    // New York on a Berlin server: 15:00 normally, 14:00 in the week the two DSTs disagree.
    const nine = { kind: "daily" as const, time: "09:00", weekdays: null };
    expect(serverScheduleFor(nine, "America/New_York", "Europe/Berlin", at("2026-10-20T12:00:00Z"))?.timeOfDay).toBe("15:00");
    expect(serverScheduleFor(nine, "America/New_York", "Europe/Berlin", at("2026-10-27T12:00:00Z"))?.timeOfDay).toBe("14:00");
    expect(serverScheduleFor(nine, "America/New_York", "Europe/Berlin", at("2026-11-03T12:00:00Z"))?.timeOfDay).toBe("15:00");
  });

  it("moves the days when the server's date is a day off", () => {
    // 07:30 in Sydney (AEDT, UTC+11) is 20:30 the evening before in UTC.
    expect(serverScheduleFor(weekdays, "Australia/Sydney", "UTC", at("2026-11-10T00:00:00Z"))).toEqual({ type: "daily", timeOfDay: "20:30", weekdays: [0, 1, 2, 3, 4] });
    // 22:00 in Los Angeles (PDT) is 05:00 the next day in UTC.
    expect(serverScheduleFor({ kind: "daily", time: "22:00", weekdays: [5] }, "America/Los_Angeles", "UTC", at("2026-07-01T00:00:00Z"))).toEqual({ type: "daily", timeOfDay: "05:00", weekdays: [6] });
  });

  it("reads a server's schedule back in another zone (older routines)", () => {
    expect(wallInZone({ timeOfDay: "05:30", weekdays: [1, 2, 3, 4, 5] }, "UTC", "Europe/Berlin", at("2026-07-01T12:00:00Z"))).toEqual({ time: "07:30", weekdays: [1, 2, 3, 4, 5] });
    expect(wallInZone({ timeOfDay: "20:30", weekdays: [0, 1, 2, 3, 4] }, "UTC", "Australia/Sydney", at("2026-11-10T00:00:00Z"))).toEqual({ time: "07:30", weekdays: [1, 2, 3, 4, 5] });
    expect(wallInZone({ timeOfDay: "9:00", weekdays: null }, "UTC", "UTC", at("2026-07-01T00:00:00Z"))).toEqual({ time: "09:00", weekdays: null });
  });

  it("finds the next occurrence on the routine's days, DST gaps and overlaps included", () => {
    // Friday Oct 16 after 07:30: next weekday is Monday Oct 19.
    expect(isoOf(nextOccurrence(weekdays, "Europe/Berlin", at("2026-10-16T06:00:00Z"))!)).toBe("2026-10-19T05:30:00.000Z");
    // 02:30 doesn't exist in Berlin on Mar 29 (02:00 → 03:00): it runs just after the gap.
    expect(isoOf(nextOccurrence({ kind: "daily", time: "02:30", weekdays: null }, "Europe/Berlin", at("2026-03-28T23:00:00Z"))!)).toBe("2026-03-29T01:30:00.000Z");
    // 02:30 happens twice on Oct 25: the first one.
    expect(isoOf(nextOccurrence({ kind: "daily", time: "02:30", weekdays: null }, "Europe/Berlin", at("2026-10-24T22:00:00Z"))!)).toBe("2026-10-25T00:30:00.000Z");
  });

  it("puts a wall time in a gap just after it west of Greenwich too, never an hour before (qa-4)", () => {
    const daily = (time: string) => ({ kind: "daily" as const, time, weekdays: null });
    // New York, Mar 8 2026: 02:00 EST → 03:00 EDT. 02:30 runs at 03:30 EDT (07:30 UTC), as T3's own
    // fixed-time rule fires it; before, it read 01:30 EST, an hour before the gap.
    expect(isoOf(nextOccurrence(daily("02:30"), "America/New_York", at("2026-03-08T00:00:00Z"))!)).toBe("2026-03-08T07:30:00.000Z");
    expect(localAt(nextOccurrence(daily("02:30"), "America/New_York", at("2026-03-08T00:00:00Z"))!, "America/New_York")).toBe("2026-03-08T03:30");
    expect(isoOf(onceInstant("2026-03-08T02:30", "America/New_York")!)).toBe("2026-03-08T07:30:00.000Z");
    // Los Angeles and São Paulo-style negative offsets alike; Lord Howe's half-hour change (02:00 → 02:30).
    expect(localAt(onceInstant("2026-03-08T02:15", "America/Los_Angeles")!, "America/Los_Angeles")).toBe("2026-03-08T03:15");
    expect(localAt(onceInstant("2026-10-04T02:15", "Australia/Lord_Howe")!, "Australia/Lord_Howe")).toBe("2026-10-04T02:45");
    // Overlaps keep the earlier reading: New York 01:30 on Nov 1 is EDT (05:30 UTC).
    expect(isoOf(onceInstant("2026-11-01T01:30", "America/New_York")!)).toBe("2026-11-01T05:30:00.000Z");
    // Every other wall time is exact, either side of both changes.
    for (const iso of ["2026-03-08T01:59", "2026-03-08T03:00", "2026-11-01T00:59", "2026-11-01T02:00", "2026-07-01T12:00"]) {
      expect(localAt(onceInstant(iso, "America/New_York")!, "America/New_York")).toBe(iso);
    }
  });
});

describe("once", () => {
  it("is an instant in its zone, and T3's one-time schedule at it", () => {
    expect(isoOf(onceInstant("2026-10-17T09:00", "Europe/Berlin")!)).toBe("2026-10-17T07:00:00.000Z");
    expect(isoOf(onceInstant("2026-12-17T09:00", "Europe/Berlin")!)).toBe("2026-12-17T08:00:00.000Z");
    expect(onceInstant("2026-02-30T09:00", "UTC")).toBeNull();
    expect(onceInstant("2026-10-17 09:00", "UTC")).toBeNull();
    expect(localAt(at("2026-10-17T07:00:00Z"), "Europe/Berlin")).toBe("2026-10-17T09:00");
    expect(onceSchedule(at("2026-10-17T07:00:00Z"), at("2026-10-16T07:00:00Z"))).toEqual({ type: "once", runAt: "2026-10-17T07:00:00.000Z" });
    // Saving takes a moment and T3 refuses a past time: under a minute ahead is too soon.
    expect(onceSchedule(at("2026-10-17T07:00:30Z"), at("2026-10-17T07:00:00Z"))).toBeNull();
    expect(onceSchedule(at("2026-10-16T07:00:00Z"), at("2026-10-17T07:00:00Z"))).toBeNull();
    expect(t3ScheduleFor({ kind: "once", at: "2026-10-17T09:00" }, "Europe/Berlin", "UTC", at("2026-10-16T07:00:00Z"))).toEqual({ type: "once", runAt: "2026-10-17T07:00:00.000Z" });
    expect(whenOfSchedule({ type: "once", runAt: "2026-10-17T07:00:00.000Z" }, { serverZone: "UTC", zone: "Europe/Berlin", nowMs: at("2026-10-16T07:00:00Z") })).toEqual({ kind: "once", at: "2026-10-17T09:00" });
  });
});

describe("the card's numbers", () => {
  it("lists the next runs and the runs a day", () => {
    const now = at("2026-10-16T06:00:00Z");
    expect(nextRuns(weekdays, "Europe/Berlin", now).map(isoOf)).toEqual(["2026-10-19T05:30:00.000Z", "2026-10-20T05:30:00.000Z", "2026-10-21T05:30:00.000Z"]);
    expect(nextRuns({ kind: "every", minutes: 30 }, "UTC", now)).toEqual([now + 1_800_000, now + 3_600_000, now + 5_400_000]);
    expect(nextRuns({ kind: "once", at: "2026-10-17T09:00" }, "Europe/Berlin", now)).toEqual([at("2026-10-17T07:00:00Z")]);
    expect(nextRuns({ kind: "once", at: "2026-10-15T09:00" }, "Europe/Berlin", now)).toEqual([]);
    expect(runsPerDay({ kind: "every", minutes: 30 })).toBe(48);
    expect(runsPerDay({ kind: "every", minutes: 15 })).toBe(96);
    expect(runsPerDay({ kind: "every", minutes: 3 * 24 * 60 })).toBe(1);
    expect(runsPerDay(weekdays)).toBe(1);
  });
});

describe("the launcher's record and its worker", () => {
  const entry = (patch: Partial<RoutineClockEntry> = {}): RoutineClockEntry => ({
    botId: "chief",
    timeZone: "Europe/Berlin",
    when: everyDay,
    source: null,
    baseRunCount: 0,
    wrote: { timeOfDay: "05:30", weekdays: null },
    state: null,
    catchUp: false,
    savedAt: "2026-10-16T00:00:00.000Z",
    ...patch,
  });
  const row = (patch: Partial<ClockRow> = {}): ClockRow => ({ id: "r1", enabled: true, schedule: { type: "daily", timeOfDay: "05:30", weekdays: null }, runCount: 3, lastRunAt: null, nextRunAt: null, ...patch });

  it("validates what it stores", () => {
    expect(parseClockEntry({ botId: "chief", timeZone: "Europe/Berlin", when: { kind: "daily", time: "07:30", weekdays: [5, 1, 1] }, source: "proposal:item-1:0" })).toMatchObject({ when: { weekdays: [1, 5] }, source: "proposal:item-1:0", state: null });
    // A card's source carries T3's item id as it is.
    expect(parseClockEntry({ botId: "chief", timeZone: "UTC", when: everyDay, source: "proposal:assistant_message:thread%3Aabc:run-1:0" })?.source).toBe("proposal:assistant_message:thread%3Aabc:run-1:0");
    expect(parseClockEntry({ botId: "chief", timeZone: "UTC", when: everyDay, source: 'proposal:a"b' })).toBeNull();
    expect(parseClockEntry({ botId: "chief", timeZone: "Europe/Berlin", when: { kind: "once", at: "2026-10-17T09:00" } })).toMatchObject({ state: "pending", baseRunCount: 0 });
    for (const bad of [
      { botId: "Chief", timeZone: "UTC", when: everyDay },
      { botId: "chief", timeZone: "Mars/Olympus", when: everyDay },
      { botId: "chief", timeZone: "UTC", when: { kind: "daily", time: "7:30" } },
      { botId: "chief", timeZone: "UTC", when: { kind: "once", at: "2026-02-30T09:00" } },
      { botId: "chief", timeZone: "UTC", when: everyDay, source: "<script>" },
      { botId: "chief", timeZone: "UTC", when: { kind: "every", minutes: 0 } },
    ]) expect(parseClockEntry(bad), JSON.stringify(bad)).toBeNull();
  });

  it("re-times a daily routine when DST moves it, and lets an edit made elsewhere win", () => {
    // After Saturday's 05:30 UTC run, Sunday's 07:30 is CET (06:30 UTC). Re-timing now would make T3
    // run it again at 06:30 UTC today (it recomputes from now): wait until that has passed.
    expect(clockActions({ r1: entry() }, [row()], { serverZone: "UTC", nowMs: at("2026-10-24T06:00:00Z") })).toEqual([]);
    const now = at("2026-10-24T06:31:00Z");
    expect(clockActions({ r1: entry() }, [row()], { serverZone: "UTC", nowMs: now })).toEqual([{ type: "retime", id: "r1", schedule: { type: "daily", timeOfDay: "06:30" } }]);
    expect(clockActions({ r1: entry() }, [row()], { serverZone: "UTC", nowMs: at("2026-10-24T04:00:00Z") })).toEqual([]);
    expect(clockActions({ r1: entry() }, [row({ schedule: { type: "daily", timeOfDay: "11:00", weekdays: null } })], { serverZone: "UTC", nowMs: now })).toEqual([{ type: "forget", id: "r1" }]);
    expect(clockActions({ r1: entry() }, [], { serverZone: "UTC", nowMs: now })).toEqual([{ type: "forget", id: "r1" }]);
  });

  it("records a once routine's run, or that it was paused past its time; T3 keeps its one-time schedule", () => {
    const once = entry({ when: { kind: "once", at: "2026-10-17T09:00" }, state: "pending", baseRunCount: 0, wrote: null });
    const t3Once = { type: "once", runAt: "2026-10-17T07:00:00.000Z" };
    const due = "2026-10-17T07:00:00.000Z";
    const look = (r1: RoutineClockEntry, rows: ReadonlyArray<ClockRow>, nowIso: string) => clockActions({ r1 }, rows, { serverZone: "UTC", nowMs: at(nowIso) });
    // Ran at its time: done, and nothing to pause (T3 runs a once schedule once).
    expect(look(once, [row({ schedule: t3Once, runCount: 1, lastRunAt: due })], "2026-10-17T07:01:00Z")).toEqual([{ type: "finish", id: "r1", state: "done", disable: false }]);
    // Still to come: nothing to correct, ever (no interval to drift).
    expect(look(once, [row({ schedule: t3Once, runCount: 0, nextRunAt: due })], "2026-10-16T07:00:00Z")).toEqual([]);
    // A Run now before its time is no "done": the reminder still comes.
    expect(look(once, [row({ schedule: t3Once, runCount: 1, lastRunAt: "2026-10-16T09:00:00.000Z", nextRunAt: due })], "2026-10-16T09:00:30Z")).toEqual([]);
    // Paused past its time: missed. Enabled and late (the server was off): T3 still runs it, so nothing yet.
    expect(look(once, [row({ schedule: t3Once, runCount: 0, enabled: false })], "2026-10-17T08:00:00Z")).toEqual([{ type: "finish", id: "r1", state: "missed", disable: false }]);
    expect(look(once, [row({ schedule: t3Once, runCount: 0, nextRunAt: due })], "2026-10-17T08:00:00Z")).toEqual([]);
    // Done stays done; edited elsewhere into a repeating schedule: theirs wins.
    expect(look({ ...once, state: "done" }, [row({ schedule: t3Once, runCount: 1 })], "2026-10-18T00:00:00Z")).toEqual([]);
    expect(look(once, [row({ schedule: { type: "daily", timeOfDay: "09:00", weekdays: null } })], "2026-10-16T00:00:00Z")).toEqual([{ type: "forget", id: "r1" }]);
  });

  it("keeps a once routine the server removed after it ran: done, so its card still says so", () => {
    // Server 0.1.15 deletes a one-time task once its turn completes (T3 #37991). A row gone at or
    // after its time is that; a row gone before its time was deleted by someone: forgotten.
    const once = entry({ when: { kind: "once", at: "2026-10-17T09:00" }, state: "pending", baseRunCount: 0, wrote: null });
    const look = (r1: RoutineClockEntry, nowIso: string) => clockActions({ r1 }, [], { serverZone: "UTC", nowMs: at(nowIso) });
    expect(look(once, "2026-10-17T07:02:00Z")).toEqual([{ type: "finish", id: "r1", state: "done", disable: false }]);
    // T3 may start it up to a minute early (ONCE_DRIFT_MS).
    expect(look(once, "2026-10-17T06:59:30Z")).toEqual([{ type: "finish", id: "r1", state: "done", disable: false }]);
    expect(look(once, "2026-10-17T06:00:00Z")).toEqual([{ type: "forget", id: "r1" }]);
    // Recorded once, the record stays (it is the card's memory); a missed one too.
    expect(look({ ...once, state: "done" }, "2026-10-20T00:00:00Z")).toEqual([]);
    expect(look({ ...once, state: "missed" }, "2026-10-20T00:00:00Z")).toEqual([]);
    // A daily routine whose row is gone is still forgotten.
    expect(clockActions({ r1: entry() }, [], { serverZone: "UTC", nowMs: at("2026-10-20T00:00:00Z") })).toEqual([{ type: "forget", id: "r1" }]);
  });

  it("moves an earlier build's interval once routine to T3's once, and never lets it repeat", () => {
    const legacy = entry({ when: { kind: "once", at: "2026-10-17T09:00" }, state: "pending", baseRunCount: 0, wrote: { everyMs: 86_400_000 } });
    const interval = { type: "interval", everyMs: 86_400_000 };
    const look = (r1: RoutineClockEntry, rows: ReadonlyArray<ClockRow>, nowIso: string) => clockActions({ r1 }, rows, { serverZone: "UTC", nowMs: at(nowIso) });
    expect(look(legacy, [row({ schedule: interval, runCount: 0 })], "2026-10-16T07:00:00Z")).toEqual([{ type: "once", id: "r1", schedule: { type: "once", runAt: "2026-10-17T07:00:00.000Z" } }]);
    // Paused and still ahead: it waits (re-timing a paused row would read as the owner's change).
    expect(look(legacy, [row({ schedule: interval, runCount: 0, enabled: false })], "2026-10-16T07:00:00Z")).toEqual([]);
    expect(look(legacy, [row({ schedule: interval, runCount: 1, lastRunAt: "2026-10-17T07:00:00.000Z" })], "2026-10-17T07:01:00Z")).toEqual([{ type: "finish", id: "r1", state: "done", disable: true }]);
    expect(look(legacy, [row({ schedule: interval, runCount: 0 })], "2026-10-17T08:00:00Z")).toEqual([{ type: "finish", id: "r1", state: "missed", disable: true }]);
    // Resumed after it ran or was missed: paused again (it needs a new time, never a repeat).
    expect(look({ ...legacy, state: "done" }, [row({ schedule: interval, runCount: 1, enabled: true })], "2026-10-18T00:00:00Z")).toEqual([{ type: "finish", id: "r1", state: "done", disable: true }]);
    expect(look({ ...legacy, state: "missed" }, [row({ schedule: interval, runCount: 0, enabled: false })], "2026-10-18T00:00:00Z")).toEqual([]);
  });
});

describe("a routine's time in words", () => {
  it("says it on its own clock, naming the zone only when it isn't yours", () => {
    expect(whenText(weekdays, "Europe/Berlin", { viewerZone: "Europe/Berlin", locale: "en-US" })).toEqual({ line: "Weekdays · 7:30 AM", sentence: "Weekdays at 7:30 AM", zone: null });
    expect(whenText(weekdays, "Europe/Berlin", { viewerZone: "America/New_York", locale: "en-US" }).zone).toBe("Europe/Berlin");
    expect(whenText({ kind: "every", minutes: 120 }, "UTC", { viewerZone: "Europe/Berlin" })).toEqual({ line: "Every 2 hours", sentence: "Every 2 hours", zone: null });
    expect(whenText({ kind: "once", at: "2026-10-17T09:00" }, "Europe/Berlin", { viewerZone: "Europe/Berlin", locale: "en-US" }).line).toBe("Once · Sat, Oct 17, 9:00 AM");
    expect(whenText({ kind: "once", at: "2026-10-17T09:00" }, "Europe/Berlin", { viewerZone: "Europe/Berlin", locale: "en-US", state: "done" }).line).toBe("Ran once · Sat, Oct 17, 9:00 AM");
    expect(whenText({ kind: "once", at: "2026-10-17T09:00" }, "Europe/Berlin", { viewerZone: "Europe/Berlin", locale: "en-US", state: "missed" }).sentence).toBe("Missed, on Sat, Oct 17 at 9:00 AM");
  });

  it("reads an older routine from the server's clock in yours (never 'UTC' for a Berlin owner)", () => {
    const now = at("2026-07-01T12:00:00Z");
    expect(whenOfSchedule({ type: "daily", timeOfDay: "05:30", weekdays: [1, 2, 3, 4, 5] }, { serverZone: "UTC", zone: "Europe/Berlin", nowMs: now })).toEqual({ kind: "daily", time: "07:30", weekdays: [1, 2, 3, 4, 5] });
    expect(whenOfSchedule({ type: "interval", everyMs: 3_600_000 }, { serverZone: null, zone: "Europe/Berlin", nowMs: now })).toEqual({ kind: "every", minutes: 60 });
    expect(whenOfSchedule({ type: "daily", timeOfDay: "05:30" }, { serverZone: null, zone: "Europe/Berlin", nowMs: now })).toBeNull();
    expect(whenOfSchedule({ type: "webhook" }, { serverZone: "UTC", zone: "Europe/Berlin", nowMs: now })).toBeNull();
  });
});

describe("the chat's Created routine chip for a once routine", () => {
  it("says the day and time as the owner meant them", () => {
    expect(describeSchedule({ type: "once", at: "2026-10-17T09:00" }, "en-US")).toBe("Once, on Sat, Oct 17 at 9:00 AM");
    expect(withScheduleZone("Once, on Sat, Oct 17 at 9:00 AM", { type: "once" }, "Europe/Berlin")).toBe("Once, on Sat, Oct 17 at 9:00 AM Europe/Berlin");
    expect(describeSchedule({ type: "once", at: "tomorrow" })).toBeNull();
  });
});

describe("across DST, against T3's own next-run rule (review: never twice on the change day)", () => {
  /**
   * T3 as ScheduledTaskService runs a fixed_time: it fires at nextRunAt, then the next wall-clock
   * match after the fire; any schedule change recomputes the next run from NOW. The launcher's
   * worker looks every `stepMs` and applies `clockActions`.
   */
  function simulate(when: Extract<RoutineClockEntry["when"], { kind: "daily" }>, zone: string, serverZone: string, fromIso: string, toIso: string, stepMs = 5 * 60_000) {
    let now = at(fromIso);
    let schedule = safeServerSchedule(when, zone, serverZone, now)!.schedule;
    let nextRunAt = t3NextRun(schedule, serverZone, now);
    let runCount = 0;
    let lastRunAt: number | null = null;
    let entry: RoutineClockEntry = { botId: "chief", timeZone: zone, when, source: null, baseRunCount: 0, wrote: { timeOfDay: schedule.timeOfDay, weekdays: schedule.weekdays ?? null }, state: null, catchUp: false, savedAt: isoOf(now - 60_000) };
    const fires: Array<number> = [];
    const end = at(toIso);
    while (now < end) {
      // The worker looks every `stepMs`, and wakes at an occurrence it runs itself (service.mjs).
      // `clock.clockRunAt` is read off the module so this harness also runs on a build without it.
      const wake = (clock as { clockRunAt?: typeof clock.clockRunAt }).clockRunAt?.(entry, serverZone, now) ?? null;
      now = Math.min(now + stepMs, wake ?? Number.POSITIVE_INFINITY);
      while (nextRunAt !== null && nextRunAt <= now) {
        fires.push(nextRunAt);
        runCount += 1;
        lastRunAt = nextRunAt;
        nextRunAt = t3NextRun(schedule, serverZone, nextRunAt);
      }
      const row: ClockRow = { id: "r1", enabled: true, schedule: { type: "daily", timeOfDay: schedule.timeOfDay, weekdays: schedule.weekdays ?? null }, runCount, lastRunAt: lastRunAt === null ? null : isoOf(lastRunAt), nextRunAt: nextRunAt === null ? null : isoOf(nextRunAt) };
      for (const action of clockActions({ r1: entry }, [row], { serverZone, nowMs: now })) {
        if (action.type === "retime") {
          schedule = action.schedule;
          nextRunAt = t3NextRun(schedule, serverZone, now);
          entry = { ...entry, wrote: { timeOfDay: schedule.timeOfDay, weekdays: schedule.weekdays ?? null } };
        } else if (action.type === "run") {
          // T3's Run now: it runs now, and counts the fixed time's next run from it.
          fires.push(now);
          runCount += 1;
          lastRunAt = now;
          nextRunAt = t3NextRun(schedule, serverZone, now);
        } else throw new Error(`unexpected ${action.type}`);
      }
    }
    return fires;
  }
  const expected = (when: Extract<RoutineClockEntry["when"], { kind: "daily" }>, zone: string, fromIso: string, toIso: string) =>
    nextRuns(when, zone, at(fromIso), 20).filter((ms) => ms <= at(toIso));

  it("Berlin on a UTC server, Oct 22-28 (summer time ends Oct 25): once a day, at 07:30 Berlin", () => {
    const fires = simulate(everyDay, "Europe/Berlin", "UTC", "2026-10-22T12:00:00Z", "2026-10-28T12:00:00Z");
    expect(fires.map(isoOf)).toEqual(expected(everyDay, "Europe/Berlin", "2026-10-22T12:00:00Z", "2026-10-28T12:00:00Z").map(isoOf));
    expect(fires.map((ms) => localAt(ms, "Europe/Berlin").slice(11))).toEqual(fires.map(() => "07:30"));
    // Saturday Oct 24 has exactly one run.
    expect(fires.filter((ms) => localAt(ms, "UTC").startsWith("2026-10-24"))).toEqual([at("2026-10-24T05:30:00Z")]);
  });

  it("Berlin, Mar 26 - Apr 1 (summer time starts Mar 29): once a day, none missed", () => {
    const fires = simulate(everyDay, "Europe/Berlin", "UTC", "2026-03-26T12:00:00Z", "2026-04-01T12:00:00Z");
    expect(fires.map(isoOf)).toEqual(expected(everyDay, "Europe/Berlin", "2026-03-26T12:00:00Z", "2026-04-01T12:00:00Z").map(isoOf));
    expect(fires).toHaveLength(6);
  });

  it("Sydney weekdays on a UTC server, Apr 1-10 (daylight time ends Apr 5): once each weekday, at 07:30 Sydney", () => {
    const fires = simulate(weekdays, "Australia/Sydney", "UTC", "2026-04-01T00:00:00Z", "2026-04-10T00:00:00Z");
    expect(fires.map(isoOf)).toEqual(expected(weekdays, "Australia/Sydney", "2026-04-01T00:00:00Z", "2026-04-10T00:00:00Z").map(isoOf));
    expect(fires.map((ms) => localAt(ms, "Australia/Sydney").slice(11))).toEqual(fires.map(() => "07:30"));
    expect(fires.map((ms) => wallParts(ms, "Australia/Sydney").weekday).every((day) => day >= 1 && day <= 5)).toBe(true);
  });

  it("saved on the change day between the old and the new server time, it still runs once", () => {
    // Saturday Oct 24, 08:00 Berlin: today's 07:30 has passed; the next is Sunday 07:30 CET (06:30 UTC).
    const saved = safeServerSchedule(everyDay, "Europe/Berlin", "UTC", at("2026-10-24T06:00:00Z"));
    // 06:30 UTC every day would fire in half an hour; only Sunday lands on the routine's run.
    expect(saved).toEqual({ schedule: { type: "daily", timeOfDay: "06:30", weekdays: [0] }, exact: false });
    const fires = simulate(everyDay, "Europe/Berlin", "UTC", "2026-10-24T06:00:00Z", "2026-10-27T12:00:00Z");
    expect(fires.map(isoOf)).toEqual(["2026-10-25T06:30:00.000Z", "2026-10-26T06:30:00.000Z", "2026-10-27T06:30:00.000Z"]);
  });
});

describe("an occurrence no server time can name (qa-4 t-03): the launcher runs it, exactly once", () => {
  const daily = (time: string, days: ReadonlyArray<number> | null = null) => ({ kind: "daily" as const, time, weekdays: days });
  /** T3 as it fires, the worker as it looks (and wakes), from the same harness as the DST cases above. */
  function simulate(when: ReturnType<typeof daily>, zone: string, serverZone: string, fromMs: number, toMs: number, stepMs: number) {
    let now = fromMs;
    let schedule = safeServerSchedule(when, zone, serverZone, now)!.schedule;
    let nextRunAt = t3NextRun(schedule, serverZone, now);
    let runCount = 0;
    let lastRunAt: number | null = null;
    let entry: RoutineClockEntry = { botId: "chief", timeZone: zone, when, source: null, baseRunCount: 0, wrote: { timeOfDay: schedule.timeOfDay, weekdays: schedule.weekdays ?? null }, state: null, catchUp: false, savedAt: isoOf(now - 60_000) };
    const fires: Array<{ readonly at: number; readonly by: "server" | "launcher" }> = [];
    while (now < toMs) {
      const wake = (clock as { clockRunAt?: typeof clock.clockRunAt }).clockRunAt?.(entry, serverZone, now) ?? null;
      now = Math.min(now + stepMs, wake ?? Number.POSITIVE_INFINITY, toMs);
      while (nextRunAt !== null && nextRunAt <= now) {
        fires.push({ at: nextRunAt, by: "server" });
        runCount += 1;
        lastRunAt = nextRunAt;
        nextRunAt = t3NextRun(schedule, serverZone, nextRunAt);
      }
      const row: ClockRow = { id: "r1", enabled: true, schedule: { type: "daily", timeOfDay: schedule.timeOfDay, weekdays: schedule.weekdays ?? null }, runCount, lastRunAt: lastRunAt === null ? null : isoOf(lastRunAt), nextRunAt: nextRunAt === null ? null : isoOf(nextRunAt) };
      for (const action of clockActions({ r1: entry }, [row], { serverZone, nowMs: now })) {
        if (action.type === "retime") {
          schedule = action.schedule;
          nextRunAt = t3NextRun(schedule, serverZone, now);
          entry = { ...entry, wrote: { timeOfDay: schedule.timeOfDay, weekdays: schedule.weekdays ?? null } };
        } else if (action.type === "run") {
          fires.push({ at: now, by: "launcher" });
          runCount += 1;
          lastRunAt = now;
          nextRunAt = t3NextRun(schedule, serverZone, now);
        } else throw new Error(`unexpected ${action.type}`);
      }
    }
    return fires;
  }
  const occurrences = (when: ReturnType<typeof daily>, zone: string, fromMs: number, toMs: number) => nextRuns(when, zone, fromMs, Math.ceil((toMs - fromMs) / DAY) + 2).filter((ms) => ms <= toMs);

  it("Berlin 07:30 on a New York computer runs on Nov 1 at 07:30 Berlin (01:30 EST, the second 01:30), once", { timeout: 60_000 }, () => {
    const when = daily("07:30");
    // Three weeks round both changes (Berlin Oct 25, New York Nov 1) with a 30-minute look, and
    // the worker's real 30-second look from the day before New York's change.
    for (const [from, to, step] of [
      [at("2026-10-18T12:00:00Z"), at("2026-11-08T12:00:00Z"), 30 * 60_000],
      [at("2026-10-31T00:00:00Z"), at("2026-11-02T12:00:00Z"), 30_000],
    ] as const) {
      const fires = simulate(when, "Europe/Berlin", "America/New_York", from, to, step);
      expect(fires.map((fire) => isoOf(fire.at))).toEqual(occurrences(when, "Europe/Berlin", from, to).map(isoOf));
      expect(fires.filter((fire) => localAt(fire.at, "Europe/Berlin").startsWith("2026-11-01"))).toEqual([{ at: at("2026-11-01T06:30:00Z"), by: "launcher" }]);
      // Every other day is the server's own fixed time.
      expect(fires.filter((fire) => fire.by === "launcher")).toHaveLength(1);
    }
    expect(clock.clockRunAt({ when, timeZone: "Europe/Berlin" }, "America/New_York", at("2026-10-31T07:00:00Z"))).toBe(at("2026-11-01T06:30:00Z"));
    expect(clock.clockRunAt({ when, timeZone: "Europe/Berlin" }, "America/New_York", at("2026-10-30T07:00:00Z"))).toBeNull();
  });

  it("gives the row the day after while it waits, and never runs a slot past T3's grace or saved after it", () => {
    const when = daily("07:30");
    // Saturday Oct 31, after its run: Sunday's 07:30 Berlin has no New York time, so the row skips to Monday's 01:30.
    expect(safeServerSchedule(when, "Europe/Berlin", "America/New_York", at("2026-10-31T07:00:00Z"))).toEqual({ schedule: { type: "daily", timeOfDay: "01:30", weekdays: [1] }, exact: false });
    const entry: RoutineClockEntry = { botId: "chief", timeZone: "Europe/Berlin", when, source: null, baseRunCount: 0, wrote: { timeOfDay: "01:30", weekdays: [1] }, state: null, catchUp: false, savedAt: "2026-10-20T00:00:00.000Z" };
    const row = (patch: Partial<ClockRow> = {}): ClockRow => ({ id: "r1", enabled: true, schedule: { type: "daily", timeOfDay: "01:30", weekdays: [1] }, runCount: 9, lastRunAt: "2026-10-31T06:30:00.000Z", nextRunAt: "2026-11-02T06:30:00.000Z", ...patch });
    const look = (nowIso: string, r = row(), e = entry) => clockActions({ r1: e }, [r], { serverZone: "America/New_York", nowMs: at(nowIso) });
    // Waiting: nothing to run yet. Once past the first 01:30, every day's 01:30 lands on Monday too: widened.
    expect(look("2026-11-01T05:00:00Z")).toEqual([]);
    expect(look("2026-11-01T06:00:00Z")).toEqual([{ type: "retime", id: "r1", schedule: { type: "daily", timeOfDay: "01:30" } }]);
    // At the instant: run once (and widened in the same look when it wasn't yet).
    expect(look("2026-11-01T06:30:00Z")).toEqual([{ type: "retime", id: "r1", schedule: { type: "daily", timeOfDay: "01:30" } }, { type: "run", id: "r1", dueAt: "2026-11-01T06:30:00.000Z" }]);
    expect(look("2026-11-01T06:30:00Z", row({ schedule: { type: "daily", timeOfDay: "01:30", weekdays: null } }), { ...entry, wrote: { timeOfDay: "01:30", weekdays: null } })).toEqual([{ type: "run", id: "r1", dueAt: "2026-11-01T06:30:00.000Z" }]);
    expect(look("2026-11-01T06:39:00Z")).toContainEqual({ type: "run", id: "r1", dueAt: "2026-11-01T06:30:00.000Z" });
    // More than 10 minutes late (the computer was asleep): skipped, as T3 skips a fixed time.
    expect(look("2026-11-01T06:41:00Z").filter((action) => action.type === "run")).toEqual([]);
    // It ran (the look after the run, or T3 fired the row early at the first 01:30): never again.
    expect(look("2026-11-01T06:31:00Z", row({ lastRunAt: "2026-11-01T06:30:02.000Z" })).filter((action) => action.type === "run")).toEqual([]);
    expect(look("2026-11-01T06:31:00Z", row({ lastRunAt: "2026-11-01T05:30:00.000Z" })).filter((action) => action.type === "run")).toEqual([]);
    // An occurrence the server's own time names is the server's to run, even before its fire shows.
    const named: RoutineClockEntry = { ...entry, wrote: { timeOfDay: "01:30", weekdays: null } };
    expect(clockActions({ r1: named }, [row({ schedule: { type: "daily", timeOfDay: "01:30", weekdays: null }, lastRunAt: "2026-11-01T06:30:00.000Z" })], { serverZone: "America/New_York", nowMs: at("2026-11-02T06:30:00Z") })).toEqual([]);
    // Paused, saved after the instant, or a row that would still fire that day: not run.
    expect(look("2026-11-01T06:31:00Z", row({ enabled: false })).filter((action) => action.type === "run")).toEqual([]);
    expect(look("2026-11-01T06:31:00Z", row(), { ...entry, savedAt: "2026-11-01T06:30:30.000Z" }).filter((action) => action.type === "run")).toEqual([]);
    const late = { ...entry, wrote: { timeOfDay: "02:30", weekdays: null } };
    expect(clockActions({ r1: late }, [row({ schedule: { type: "daily", timeOfDay: "02:30", weekdays: null } })], { serverZone: "America/New_York", nowMs: at("2026-11-01T06:31:00Z") })).toEqual([
      { type: "retime", id: "r1", schedule: { type: "daily", timeOfDay: "01:30" } },
      { type: "run", id: "r1", dueAt: "2026-11-01T06:30:00.000Z" },
    ]);
  });

  /**
   * Every zone pair this file uses (routine zone, computer zone), with Berlin/New York, UTC and
   * Havana (whose change comes just before New York's) on a New York computer: every half hour of
   * the day, across each DST change of either zone in 2026 (from the day before to two days after),
   * each occurrence exactly once at its instant. The worker looks every four hours here (it wakes
   * for the instants it runs); by hand the same sweep ran with hourly and 5-minute looks.
   */
  const PAIRS: ReadonlyArray<readonly [string, string]> = [
    ["Europe/Berlin", "UTC"],
    ["Europe/Berlin", "Europe/Berlin"],
    ["America/New_York", "Europe/Berlin"],
    ["Europe/Berlin", "America/New_York"],
    ["Australia/Sydney", "UTC"],
    ["America/Los_Angeles", "UTC"],
    ["America/New_York", "America/New_York"],
    ["Australia/Lord_Howe", "UTC"],
    ["UTC", "America/New_York"],
    ["America/Havana", "America/New_York"],
  ];
  const offset = (ms: number, zone: string) => {
    const wall = wallParts(ms, zone);
    return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute) - Math.floor(ms / 60_000) * 60_000;
  };
  /** The instants a zone's offset changes in 2026 (to the hour). */
  const changes = (zone: string): ReadonlyArray<number> => {
    const out: Array<number> = [];
    for (let day = at("2026-01-01T00:00:00Z"); day < at("2027-01-01T00:00:00Z"); day += DAY) {
      if (offset(day, zone) === offset(day + DAY, zone)) continue;
      for (let ms = day; ms < day + DAY; ms += 3_600_000) if (offset(ms, zone) !== offset(ms + 3_600_000, zone)) out.push(ms);
    }
    return out;
  };
  const TIMES = Array.from({ length: 48 }, (_, index) => `${String(Math.floor(index / 2)).padStart(2, "0")}:${index % 2 === 0 ? "00" : "30"}`);

  for (const [zone, serverZone] of PAIRS) {
    it(`${zone} on a ${serverZone} computer: every occurrence once, at its instant, across 2026's DST changes`, () => {
      const windows = [...new Set([...changes(zone), ...changes(serverZone)])].toSorted((a, b) => a - b);
      // Both changes of each zone that has DST.
      expect(windows.length, "DST changes of either zone in 2026").toBe((changes(zone).length > 0 ? 2 : 0) + (serverZone === zone ? 0 : changes(serverZone).length > 0 ? 2 : 0));
      for (const change of windows) {
        for (const time of TIMES) {
          const when = daily(time);
          const from = change - 30 * 3_600_000;
          const to = change + 54 * 3_600_000;
          const fires = simulate(when, zone, serverZone, from, to, 4 * 3_600_000).map((fire) => fire.at);
          expect(fires.map(isoOf), `${time} ${zone} on ${serverZone}, change ${isoOf(change)}`).toEqual(occurrences(when, zone, from, to).map(isoOf));
        }
      }
    }, 60_000);
  }

  it("a routine on some days only runs that day once, and keeps its days", { timeout: 60_000 }, () => {
    // Sundays only: Sunday Nov 1 is the day with no New York time for 07:30 Berlin.
    const when = daily("07:30", [0]);
    const from = at("2026-10-20T00:00:00Z");
    const to = at("2026-11-20T00:00:00Z");
    const fires = simulate(when, "Europe/Berlin", "America/New_York", from, to, 30 * 60_000);
    expect(fires.map((fire) => isoOf(fire.at))).toEqual(occurrences(when, "Europe/Berlin", from, to).map(isoOf));
    expect(fires.filter((fire) => fire.by === "launcher").map((fire) => isoOf(fire.at))).toEqual(["2026-11-01T06:30:00.000Z"]);
  });
});

describe("a typed time zone", () => {
  it("is kept by its canonical name, whatever its case (qa-2 d-05)", () => {
    expect(canonicalTimeZone("europe/paris")).toBe("Europe/Paris");
    expect(canonicalTimeZone("america/new_york")).toBe("America/New_York");
    expect(canonicalTimeZone("utc")).toBe("UTC");
    expect(canonicalTimeZone("Europe/Berlin")).toBe("Europe/Berlin");
    expect(canonicalTimeZone("Mars/Olympus")).toBeNull();
    expect(canonicalTimeZone("")).toBeNull();
    expect(canonicalTimeZone(null)).toBeNull();
  });
});
