import type { RoutineView, ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import {
  botRoutines,
  checkDraft,
  clockMismatch,
  draftFromRoutine,
  formatUtcOffset,
  capWarning,
  intervalHint,
  routineRunsPerDay,
  lastRunLine,
  localTimeOf,
  NEW_ROUTINE_DRAFT,
  nextRunLine,
  relativeAt,
  routineClock,
  routineDigest,
  routineInput,
  routineMarker,
  routineRunOutcomes,
  routineOfRun,
  routineWaits,
  routineZoneLabel,
  routineZones,
  scheduleText,
  serverOffsetAt,
  waitLine,
  zoneOffsetMinutes,
  AWAY_REDIRECT_TEXT,
  awayDeclines,
  awayMessageId,
  type RoutineClockEntry,
} from "./index.ts";

// Wednesday Oct 14 2026, 9:00 AM in Los Angeles (PDT, UTC−7).
const NOW = Date.parse("2026-10-14T16:00:00.000Z");
const LA = { nowMs: NOW, timeZone: "America/Los_Angeles", locale: "en-US" } as const;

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
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
  createdAt: "2026-10-14T15:00:00.000Z",
  updatedAt: "2026-10-14T15:00:00.000Z",
  createdBy: "user",
  creationSource: "web",
  ...overrides,
});

describe("schedule in words", () => {
  it("reads like the mockup's rows and the chat chip", () => {
    expect(scheduleText({ type: "daily", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] }, "en-US")).toEqual({
      when: "Weekdays",
      time: "7:30 AM",
      line: "Weekdays · 7:30 AM",
      sentence: "Weekdays at 7:30 AM",
    });
    expect(scheduleText({ type: "daily", timeOfDay: "17:00", weekdays: [5] }, "en-US").line).toBe("Fridays · 5:00 PM");
    expect(scheduleText({ type: "daily", timeOfDay: "9:00", weekdays: null }, "en-US").line).toBe("Every day · 9:00 AM");
    expect(scheduleText({ type: "daily", timeOfDay: "08:00", weekdays: [0, 6] }, "en-US").line).toBe("Weekends · 8:00 AM");
    expect(scheduleText({ type: "daily", timeOfDay: "08:00", weekdays: [1, 3, 5] }, "en-US").line).toBe("Mon, Wed, Fri · 8:00 AM");
    expect(scheduleText({ type: "interval", everyMs: 7_200_000 }).line).toBe("Every 2 hours");
    expect(scheduleText({ type: "interval", everyMs: 90 * 60_000 }).line).toBe("Every 90 minutes");
    expect(scheduleText({ type: "interval", everyMs: 15 * 60_000 }).line).toBe("Every 15 minutes");
    expect(scheduleText({ type: "webhook" }).line).toBe("When something happens");
    expect(scheduleText({ type: "unknown", raw: "{}" }).line).toBe("Custom schedule");
  });
});

describe("time zones (T3 runs fixed-time routines on the server's clock)", () => {
  it("knows a zone's offset at an instant, across DST", () => {
    expect(zoneOffsetMinutes(NOW, "America/Los_Angeles")).toBe(-420);
    expect(zoneOffsetMinutes(Date.parse("2026-01-14T16:00:00Z"), "America/Los_Angeles")).toBe(-480);
    expect(zoneOffsetMinutes(NOW, "Asia/Kolkata")).toBe(330);
    expect(zoneOffsetMinutes(NOW, "UTC")).toBe(0);
  });

  it("formats offsets with a real minus sign", () => {
    expect(formatUtcOffset(0)).toBe("UTC");
    expect(formatUtcOffset(-420)).toBe("UTC−7");
    expect(formatUtcOffset(330)).toBe("UTC+5:30");
    expect(formatUtcOffset(60)).toBe("UTC+1");
  });

  it("reads the server's offset from a routine's wall time and next run", () => {
    expect(serverOffsetAt(routine())).toEqual({ offsetMinutes: -420, atMs: Date.parse("2026-10-15T14:30:00.000Z"), alternative: null });
    // 23:30 wall time, 06:30 UTC the next day: UTC−7, not UTC+17.
    expect(serverOffsetAt(routine({ schedule: { type: "daily", timeOfDay: "23:30", weekdays: null }, nextRunAt: "2026-10-15T06:30:00.000Z" }))?.offsetMinutes).toBe(-420);
    expect(serverOffsetAt(routine({ schedule: { type: "daily", timeOfDay: "09:00", weekdays: null }, nextRunAt: "2026-10-15T03:30:00.000Z" }))?.offsetMinutes).toBe(330);
    expect(serverOffsetAt(routine({ schedule: { type: "interval", everyMs: 3_600_000 } }))).toBeNull();
    expect(serverOffsetAt(routine({ nextRunAt: null }))).toBeNull();
  });

  it("settles the readings a day apart (UTC+13 or UTC−11) by the weekday, else by your offset", () => {
    // 07:30 wall time at 18:30 UTC: UTC−11 that same day, or UTC+13 the next.
    const every = routine({ schedule: { type: "daily", timeOfDay: "07:30", weekdays: null }, nextRunAt: "2026-10-14T18:30:00.000Z" });
    expect(serverOffsetAt(every, { timeZone: "Pacific/Tongatapu" })).toMatchObject({ offsetMinutes: 780, alternative: null });
    expect(serverOffsetAt(every, { timeZone: "America/Los_Angeles" })).toMatchObject({ offsetMinutes: -660, alternative: 780 });
    // Wednesdays only: T3 checked the day on the server's date, and Oct 14 is the Wednesday.
    const wednesdays = routine({ schedule: { type: "daily", timeOfDay: "07:30", weekdays: [3] }, nextRunAt: "2026-10-14T18:30:00.000Z" });
    expect(serverOffsetAt(wednesdays, { timeZone: "Pacific/Tongatapu" })).toMatchObject({ offsetMinutes: -660, alternative: null });
    const thursdays = routine({ schedule: { type: "daily", timeOfDay: "07:30", weekdays: [4] }, nextRunAt: "2026-10-14T18:30:00.000Z" });
    expect(serverOffsetAt(thursdays, { timeZone: "America/Los_Angeles" })).toMatchObject({ offsetMinutes: 780, alternative: null });
    expect(routineClock([every], LA).note).toBe("Times are on the server's clock (UTC−11; UTC+13 reads the same), 4h behind yours.");
  });

  it("names each routine's zone for the chat's snapshots: the server's label, null on the same clock, nothing while unknown (QA-017)", () => {
    const utc = routine({ nextRunAt: "2026-10-15T07:30:00.000Z" });
    const interval = routine({ id: "task-2", schedule: { type: "interval", everyMs: 3_600_000 }, nextRunAt: null });
    const server = routineZones([utc, interval], LA);
    expect(server.serverZone).toBe("UTC");
    expect([...server.zones]).toEqual([["task-1", "UTC"], ["task-2", "UTC"]]);
    expect(routineZones([routine()], LA)).toEqual({ serverZone: null, zones: new Map([["task-1", null]]) });
    expect(routineZones([interval], LA)).toEqual({ serverZone: undefined, zones: new Map() });
  });

  it("says whose clock routine times are on", () => {
    expect(routineClock([routine()], LA)).toMatchObject({ basis: "local", offsetMinutes: -420, label: "PDT" });
    const utcServer = routineClock([routine({ nextRunAt: "2026-10-15T07:30:00.000Z" })], LA);
    expect(utcServer).toMatchObject({ basis: "server", offsetMinutes: 0, label: "UTC" });
    expect(utcServer.note).toBe("Times are on the server's clock (UTC), 7h ahead of yours.");
    const assumed = routineClock([routine({ schedule: { type: "interval", everyMs: 3_600_000 } })], LA);
    expect(assumed).toMatchObject({ basis: "assumed", offsetMinutes: -420, label: "PDT" });
    expect(assumed.note).toBe("Runs on the server's clock. Until a daily routine is saved, this assumes the server shares your time zone (PDT).");
    expect(routineClock([], LA).note).toBe("Runs on the server's clock. Until a daily routine is saved, this assumes the server shares your time zone (PDT).");
    // A saved daily routine that is paused has no next run to read the server's clock from (RC-18).
    const paused = routineClock([routine({ enabled: false, nextRunAt: null })], LA);
    expect(paused).toMatchObject({ basis: "assumed", label: "PDT" });
    expect(paused.note).toBe("Runs on the server's clock. While every daily routine is paused, this assumes the server shares your time zone (PDT).");
    // Enabled but no next run yet (T3 hasn't scheduled it): not "paused".
    const unscheduled = routineClock([routine({ enabled: true, nextRunAt: null }), routine({ id: "task-2", enabled: false, nextRunAt: null })], LA);
    expect(unscheduled.note).toBe("Runs on the server's clock. While no daily routine has a next run, this assumes the server shares your time zone (PDT).");
    // A UTC browser on a UTC server: no "UTC (UTC)".
    expect(routineClock([routine({ nextRunAt: "2026-10-15T07:30:00.000Z" })], { ...LA, timeZone: "UTC" }).note).toBe("Times are UTC, the same clock as the server's.");
    expect(routineClock([routine()], LA).note).toBe("Times are America/Los_Angeles (PDT), the same clock as the server's.");
  });

  it("converts a server wall time to the browser's clock at its next occurrence", () => {
    expect(localTimeOf("07:30", { offsetMinutes: 0 }, LA)).toBe("12:30 AM");
    expect(localTimeOf("07:30", { offsetMinutes: -420 }, LA)).toBe("7:30 AM");
    expect(localTimeOf("nope", { offsetMinutes: 0 }, LA)).toBeNull();
    // Saturday Oct 31, 1 PM PDT: the next 10:00 UTC is Nov 1, after LA falls back to PST.
    expect(localTimeOf("10:00", { offsetMinutes: 0 }, { ...LA, nowMs: Date.parse("2026-10-31T20:00:00.000Z") })).toBe("2:00 AM");
  });

  it("labels each routine with the server's offset at its own next run", () => {
    // A London server in BST (07:30 at 06:30 UTC)…
    const clock = routineClock([routine({ nextRunAt: "2026-10-15T06:30:00.000Z" })], LA);
    expect(clock).toMatchObject({ basis: "server", label: "UTC+1" });
    // …and its routine that next runs after London falls back.
    expect(routineZoneLabel(routine({ nextRunAt: "2026-11-02T07:30:00.000Z" }), clock, LA)).toBe("UTC");
    expect(routineZoneLabel(routine({ nextRunAt: null }), clock, LA)).toBe("UTC+1");
  });

  it("after a save, offers the schedule that runs at the time you meant when the server's clock differs", () => {
    // You meant 7:30 AM in LA; a UTC server runs it at 7:30 UTC, 12:30 AM for you.
    const utc = clockMismatch(routine({ nextRunAt: "2026-10-15T07:30:00.000Z" }), LA);
    expect(utc).toEqual({
      serverLabel: "UTC",
      meant: "7:30 AM",
      runs: "12:30 AM",
      shifted: { type: "daily", timeOfDay: "14:30", weekdays: [1, 2, 3, 4, 5] },
      shiftedServerTime: "2:30 PM",
      yourClockChanges: "Nov 1",
      alternativeLabel: null,
    });
    // Friday 8 PM in LA is Saturday 3 AM in UTC: the day moves too.
    const evening = clockMismatch(routine({ schedule: { type: "daily", timeOfDay: "20:00", weekdays: [5] }, nextRunAt: "2026-10-16T20:00:00.000Z" }), LA);
    expect(evening?.shifted).toEqual({ type: "daily", timeOfDay: "03:00", weekdays: [6] });
    // Tokyo (no DST) on a UTC server: back across midnight, every day.
    const tokyo = clockMismatch(routine({ schedule: { type: "daily", timeOfDay: "07:30", weekdays: null }, nextRunAt: "2026-10-15T07:30:00.000Z" }), { ...LA, timeZone: "Asia/Tokyo" });
    expect(tokyo).toMatchObject({ shifted: { type: "daily", timeOfDay: "22:30" }, yourClockChanges: null });
    // Same clock, a paused routine (no next run), or an interval: nothing to offer.
    expect(clockMismatch(routine(), LA)).toBeNull();
    expect(clockMismatch(routine({ enabled: false, nextRunAt: null }), LA)).toBeNull();
    expect(clockMismatch(routine({ schedule: { type: "interval", everyMs: 3_600_000 } }), LA)).toBeNull();
  });
});

describe("markers (mockup: ✓ Today, New)", () => {
  it("marks today's run, a new routine and older runs", () => {
    expect(routineMarker(routine({ lastRunAt: "2026-10-14T14:30:00.000Z", lastRunStatus: "succeeded", runCount: 3 }), LA)).toMatchObject({ kind: "today", label: "Today", tone: "ok", title: "Ran today at 7:30 AM" });
    expect(routineMarker(routine(), LA)).toMatchObject({ kind: "new", label: "New", title: "Hasn't run yet · first run tomorrow at 7:30 AM" });
    expect(routineMarker(routine({ lastRunAt: "2026-10-13T14:30:00.000Z", lastRunStatus: "succeeded", runCount: 2 }), LA)).toMatchObject({ kind: "last", label: "Yesterday" });
    expect(routineMarker(routine({ lastRunAt: "2026-10-12T14:30:00.000Z", lastRunStatus: "succeeded", runCount: 2 }), LA)).toMatchObject({ kind: "last", label: "Mon" });
    expect(routineMarker(routine({ lastRunAt: "2026-09-01T14:30:00.000Z", lastRunStatus: "succeeded", runCount: 2 }), LA)).toMatchObject({ label: "Sep 1" });
  });

  it("puts waiting, paused, running and failed first", () => {
    const ran = routine({ lastRunAt: "2026-10-14T14:30:00.000Z", lastRunStatus: "succeeded", runCount: 3 });
    expect(routineMarker(ran, { ...LA, waitingSince: "2026-10-14T14:42:00.000Z" })).toMatchObject({ kind: "needs-you", label: "Needs you", tone: "warn", title: "Its run is waiting on you since 7:42 AM" });
    expect(routineMarker({ ...ran, enabled: false }, LA)).toMatchObject({ kind: "paused", label: "Paused" });
    // A once reminder the launcher paused after it ran is done, not "Paused"; one whose time passed says so.
    expect(routineMarker({ ...ran, enabled: false }, { ...LA, once: "done" })).toMatchObject({ kind: "done", label: "Done", title: "Ran once, today at 7:30 AM" });
    expect(routineMarker({ ...ran, enabled: false }, { ...LA, once: "missed" })).toMatchObject({ kind: "missed", label: "Missed" });
    expect(routineMarker({ ...ran, enabled: false }, { ...LA, once: "pending" })).toMatchObject({ kind: "paused" });
    // An edit cut before its record (qa-4 K-3): the row says the edit didn't keep, not a plain "Paused".
    expect(routineMarker({ ...ran, enabled: false }, { ...LA, editUnfinished: true })).toMatchObject({ kind: "paused", label: "Unsaved", tone: "warn", title: expect.stringContaining("save it again to resume it") });
    expect(routineMarker(ran, { ...LA, editUnfinished: true }), "only while paused").toMatchObject({ kind: "today" });
    expect(routineMarker({ ...ran, enabled: false }, { ...LA, once: "done", editUnfinished: true })).toMatchObject({ kind: "done" });
    expect(routineMarker({ ...ran, lastRunStatus: "running" }, LA)).toMatchObject({ kind: "running" });
    expect(routineMarker({ ...ran, lastRunStatus: "failed", lastRunError: "thread gone" }, LA)).toMatchObject({ kind: "failed", tone: "fail", title: "Failed last time: thread gone" });
  });

  it("says when it runs next and how often it ran", () => {
    expect(nextRunLine(routine(), LA)).toBe("Next run tomorrow at 7:30 AM");
    expect(nextRunLine(routine({ nextRunAt: "2026-10-16T14:30:00.000Z" }), LA)).toBe("Next run Fri at 7:30 AM");
    expect(nextRunLine(routine({ enabled: false }), LA)).toBe("Paused: no next run");
    expect(lastRunLine(routine(), LA)).toBe("Never ran");
    expect(lastRunLine(routine({ runCount: 4, lastRunAt: "2026-10-14T14:30:00.000Z", lastRunStatus: "succeeded" }), LA)).toBe("Ran 4 times · last today at 7:30 AM");
    expect(relativeAt("2026-10-30T16:00:00.000Z", LA)).toBe("Oct 30 at 9:00 AM");
  });

  it("names yesterday and tomorrow by the calendar across a DST change, never 24 hours away (qa-4)", () => {
    // Saturday Mar 7, 11:30 PM in New York; Sunday is 23 hours long (2 AM → 3 AM).
    const sat = { nowMs: Date.parse("2026-03-08T04:30:00.000Z"), timeZone: "America/New_York", locale: "en-US" } as const;
    expect(relativeAt("2026-03-08T11:30:00.000Z", sat)).toBe("tomorrow at 7:30 AM");
    // Monday 12:15 AM is two days on, though under 24 hours away.
    expect(relativeAt("2026-03-09T04:15:00.000Z", sat)).toBe("Mon at 12:15 AM");
    // Monday Nov 2, 12:30 AM, after a 25-hour Sunday: Saturday 10 PM is two days back, Sunday 1 AM yesterday.
    const mon = { nowMs: Date.parse("2026-11-02T05:30:00.000Z"), timeZone: "America/New_York", locale: "en-US" } as const;
    expect(relativeAt("2026-11-01T05:00:00.000Z", mon)).toBe("yesterday at 1:00 AM");
    expect(relativeAt("2026-11-01T02:00:00.000Z", mon)).toBe("Sat at 10:00 PM");
  });
});

const chat = (overrides: Partial<ThreadChatView>): Pick<ThreadChatView, "runs" | "pending" | "queue" | "items"> => ({
  runs: [],
  items: [],
  pending: { approvals: [], questions: [] },
  queue: { messages: [], held: false, canPromoteToSteer: false },
  ...overrides,
});
const run = (id: string, scheduledTaskId: string | null, userMessageId = `m-${id}`) =>
  ({ id, ordinal: 1, status: "waiting", userMessageId, requestedAt: null, startedAt: null, completedAt: null, workStartedAt: null, queueHeld: false, scheduledTaskId }) as const;
const approval = (requestId: string, runId: string, createdAt: string, live = true) =>
  ({ requestId, requestKind: "command", createdAt, prompt: null, appName: null, options: null, nativeId: null, providerTurnId: null, runId, live }) as const;

describe("routine runs waiting on you (Connectors v1: they stall, they don't act)", () => {
  it("links pending approvals and questions to the routine whose run asked", () => {
    const view = chat({
      runs: [run("r1", "task-1"), run("r2", null), run("r3", null, "m-from-item")],
      items: [{ kind: "user", messageId: "m-from-item", scheduledTaskId: "task-2" } as never],
      pending: {
        approvals: [approval("a1", "r1", "2026-10-14T14:42:00.000Z"), approval("a2", "r2", "2026-10-14T14:50:00.000Z"), approval("a3", "r1", "2026-10-14T14:40:00.000Z")],
        questions: [{ requestId: "q1", createdAt: "2026-10-14T15:00:00.000Z", questions: [], dismissible: true, nativeId: null, runId: "r3", live: false }],
      },
      queue: { messages: [{ runId: "r9", messageId: "x", text: "Scan", scheduledTaskId: "task-1" }], held: false, canPromoteToSteer: false },
    });
    expect(routineOfRun(view, "r3")).toBe("task-2");
    expect(routineOfRun(view, "r2")).toBeNull();
    const waits = routineWaits(view);
    expect([...waits.keys()]).toEqual(["task-1", "task-2"]);
    expect(waits.get("task-1")).toMatchObject({ since: "2026-10-14T14:40:00.000Z", answerable: true, queuedRuns: 1 });
    expect(waits.get("task-1")!.requests.map((request) => request.requestId)).toEqual(["a3", "a1"]);
    expect(waits.get("task-2")).toMatchObject({ answerable: false, queuedRuns: 0 });
    expect(waitLine(waits.get("task-1")!, LA)).toEqual({
      text: "Waiting on you since 7:40 AM",
      note: "Nothing it asks for happens until you answer; later runs and your messages wait their turn. One more run is queued behind it.",
    });
    expect(waitLine(waits.get("task-2")!, LA).note).toContain("Run it again.");
  });

  it("digests every waiting run into one line with a jump to the oldest answerable card", () => {
    const titles = new Map([
      ["task-1", "Morning scan"],
      ["task-2", "Recap"],
    ]);
    const one = routineWaits(chat({ runs: [run("r1", "task-1")], pending: { approvals: [approval("a1", "r1", "2026-10-14T14:42:00.000Z")], questions: [] } }));
    expect(routineDigest(one, titles, LA)).toMatchObject({ routines: 1, requests: 1, expired: 0, firstRequestId: "a1", text: "Morning scan is waiting on you since 7:42 AM" });
    const two = routineWaits(
      chat({
        runs: [run("r1", "task-1"), run("r2", "task-2")],
        pending: { approvals: [approval("a1", "r1", "2026-10-14T14:42:00.000Z", false), approval("a2", "r2", "2026-10-14T14:50:00.000Z")], questions: [] },
      }),
    );
    expect(routineDigest(two, titles, LA)).toMatchObject({ routines: 2, expired: 1, firstRequestId: "a2", text: "2 routines are waiting on you · oldest since 7:42 AM" });
    expect(routineDigest(new Map(), titles, LA)).toBeNull();
    // Its routine was deleted, but the run still waits in the chat.
    expect(routineDigest(one, new Map(), LA)?.text).toBe("A deleted routine's run is waiting on you since 7:42 AM");
    expect(routineWaits(null).size).toBe(0);
  });
});

describe("the routine form", () => {
  it("round-trips a routine into a draft", () => {
    expect(draftFromRoutine(routine())).toMatchObject({ cadence: "daily", time: "07:30", weekdays: [1, 2, 3, 4, 5], title: "Morning scan" });
    expect(draftFromRoutine(routine({ schedule: { type: "daily", timeOfDay: "9:05", weekdays: [0, 1, 2, 3, 4, 5, 6] } }))).toMatchObject({ time: "09:05", weekdays: [] });
    expect(draftFromRoutine(routine({ schedule: { type: "interval", everyMs: 7_200_000 } }))).toMatchObject({ cadence: "interval", every: 2, everyUnit: "hours" });
    expect(draftFromRoutine(routine({ schedule: { type: "interval", everyMs: 45 * 60_000 } }))).toMatchObject({ every: 45, everyUnit: "minutes" });
    expect(draftFromRoutine(routine({ schedule: { type: "webhook" } }))).toBeNull();
  });

  it("checks fields and builds T3's schedule (every day omits weekdays)", () => {
    expect(checkDraft(NEW_ROUTINE_DRAFT)).toEqual({ ok: false, errors: { title: "Give it a name.", prompt: "Say what it should do each time." } });
    const ok = { ...NEW_ROUTINE_DRAFT, title: " Recap ", prompt: "Summarize the week" };
    expect(checkDraft({ ...ok, weekdays: [5], time: "17:00" })).toEqual({ ok: true, schedule: { type: "daily", timeOfDay: "17:00", weekdays: [5] }, when: { kind: "daily", time: "17:00", weekdays: [5] } });
    expect(checkDraft({ ...ok, weekdays: [], time: "7:05" })).toEqual({ ok: true, schedule: { type: "daily", timeOfDay: "07:05" }, when: { kind: "daily", time: "07:05", weekdays: null } });
    expect(checkDraft({ ...ok, time: "25:00" })).toMatchObject({ ok: false, errors: { time: "Use a 24-hour time like 07:30." } });
    expect(checkDraft({ ...ok, cadence: "interval", every: 30, everyUnit: "minutes" })).toEqual({ ok: true, schedule: { type: "interval", everyMs: 1_800_000 }, when: { kind: "every", minutes: 30 } });
    // Once: a wall time in the routine's zone, at least a minute ahead and within a year; T3 gets its instant.
    const zone = { timeZone: "Europe/Berlin", nowMs: Date.parse("2026-10-16T08:00:00Z") };
    expect(checkDraft({ ...ok, cadence: "once", at: "2026-10-17T09:00" }, zone)).toEqual({ ok: true, schedule: { type: "once", runAt: "2026-10-17T07:00:00.000Z" }, when: { kind: "once", at: "2026-10-17T09:00" } });
    expect(checkDraft({ ...ok, cadence: "once", at: "" }, zone)).toMatchObject({ ok: false, errors: { at: "Pick a day and a time." } });
    expect(checkDraft({ ...ok, cadence: "once", at: "2026-10-16T10:00" }, zone)).toMatchObject({ ok: false, errors: { at: "Pick a time at least a minute from now." } });
    expect(checkDraft({ ...ok, cadence: "once", at: "2027-12-01T10:00" }, zone)).toMatchObject({ ok: false, errors: { at: "Pick a time within a year." } });
    for (const every of [0, -3]) {
      for (const everyUnit of ["minutes", "hours"] as const) {
        expect(checkDraft({ ...ok, cadence: "interval", every, everyUnit }), `${every} ${everyUnit}`).toMatchObject({ ok: false, errors: { every: "Use at least 15 minutes: every run is a full turn." } });
      }
    }
    expect(checkDraft({ ...ok, cadence: "interval", every: Number.NaN, everyUnit: "minutes" })).toMatchObject({ ok: false, errors: { every: "Use a whole number." } });
    expect(checkDraft({ ...ok, cadence: "interval", every: 2.5, everyUnit: "minutes" })).toMatchObject({ ok: false, errors: { every: "Use a whole number." } });
    expect(checkDraft({ ...ok, cadence: "interval", every: 10, everyUnit: "minutes" })).toMatchObject({ ok: false, errors: { every: "Use at least 15 minutes: every run is a full turn." } });
    expect(checkDraft({ ...ok, cadence: "interval", every: 15, everyUnit: "minutes" })).toMatchObject({ ok: true });
    // An existing 5-minute routine keeps its interval while you rename it, but can't go lower.
    expect(checkDraft({ ...ok, cadence: "interval", every: 5, everyUnit: "minutes" }, { keepEveryMs: 300_000 })).toMatchObject({ ok: true });
    expect(checkDraft({ ...ok, cadence: "interval", every: 4, everyUnit: "minutes" }, { keepEveryMs: 300_000 })).toMatchObject({ ok: false });
    expect(checkDraft({ ...ok, cadence: "interval", every: 1.5, everyUnit: "hours" })).toMatchObject({ ok: false });
    expect(intervalHint({ ...ok, cadence: "interval", every: 30, everyUnit: "minutes" })).toBe("48 runs a day, each one a turn on the Bot's model");
    expect(intervalHint(ok)).toBeNull();
  });

  it("warns, in the proposal cards' words, when a routine's runs go past the Bot's cap (qa-2 d-01)", () => {
    const every = (count: number, everyUnit: "minutes" | "hours") => ({ ...NEW_ROUTINE_DRAFT, cadence: "interval" as const, every: count, everyUnit });
    expect(intervalHint(every(15, "minutes"), { cap: 48, others: 0 })).toBe("96 runs a day, each one a turn on the Bot's model. That's past this Bot's cap: the cap pauses its routines at 48.");
    expect(intervalHint(every(1, "hours"), { cap: 48, others: 30 })).toBe("24 runs a day, each one a turn on the Bot's model. With its other routines that's 54 runs a day: the cap pauses them at 48.");
    expect(intervalHint(every(1, "hours"), { cap: 48, others: 24 })).toBe("24 runs a day, each one a turn on the Bot's model");
    expect(capWarning(1, 48, 48)).toBe("With its other routines that's 49 runs a day: the cap pauses them at 48.");
    expect(capWarning(48, 0, 48)).toBeNull();
  });

  it("counts a routine's runs a day for the cap: paused none, a daily one, an interval's, a once reminder until it ran", () => {
    const view = (schedule: unknown, enabled = true) => ({ enabled, schedule }) as unknown as RoutineView;
    expect(routineRunsPerDay(view({ type: "interval", everyMs: 15 * 60_000 }), null)).toBe(96);
    expect(routineRunsPerDay(view({ type: "interval", everyMs: 15 * 60_000 }, false), null)).toBe(0);
    expect(routineRunsPerDay(view({ type: "daily", timeOfDay: "09:00" }), null)).toBe(1);
    expect(routineRunsPerDay(view({ type: "webhook" }), null)).toBe(0);
    const once = { when: { kind: "once", at: "2026-10-20T09:00" }, state: "pending" } as unknown as RoutineClockEntry;
    expect(routineRunsPerDay(view({ type: "interval", everyMs: 60_000 }), once)).toBe(1);
    expect(routineRunsPerDay(view({ type: "interval", everyMs: 60_000 }), { ...once, state: "done" } as RoutineClockEntry)).toBe(0);
  });

  it("targets the home thread on the Bot's model", () => {
    const check = checkDraft({ ...NEW_ROUTINE_DRAFT, title: " Recap ", prompt: " Summarize " });
    if (!check.ok) throw new Error("draft should pass");
    const target = { environmentId: "env" as never, projectId: "p1" as never, homeThreadId: "t1" as never, model: { instanceId: "claude-bots", model: "opus" } };
    expect(routineInput({ ...NEW_ROUTINE_DRAFT, title: " Recap ", prompt: " Summarize " }, check.schedule, target)).toEqual({
      environmentId: "env",
      title: "Recap",
      prompt: "Summarize",
      enabled: true,
      schedule: { type: "daily", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] },
      projectId: "p1",
      threadId: "t1",
      model: { instanceId: "claude-bots", model: "opus" },
    });
    expect(routineInput(NEW_ROUTINE_DRAFT, check.schedule, target, "task-1")).toMatchObject({ id: "task-1" });
  });

  it("lists a Bot's routines soonest first, paused last", () => {
    const list = botRoutines(
      [
        routine({ id: "a", title: "Later", nextRunAt: "2026-10-20T00:00:00.000Z" }),
        routine({ id: "b", title: "Paused", enabled: false, nextRunAt: null }),
        routine({ id: "c", title: "Soon", nextRunAt: "2026-10-14T18:00:00.000Z" }),
        routine({ id: "d", title: "Other Bot", projectId: "p2" as never }),
      ],
      "p1",
    );
    expect(list.map((item) => item.id)).toEqual(["c", "a", "b"]);
  });
});

describe("declined while you were away (away.ts)", () => {
  // A routine's run whose command card the launcher declined, and its note in the chat.
  const chatWith = ({ note = true, decision = "decline" }: { readonly note?: boolean; readonly decision?: string } = {}) =>
    ({
      runs: [{ id: "run-1", ordinal: 1, status: "completed", userMessageId: "m1", requestedAt: "2026-10-14T14:30:00.000Z", startedAt: "2026-10-14T14:30:00.000Z", completedAt: "2026-10-14T14:45:00.000Z", workStartedAt: null, queueHeld: false, scheduledTaskId: "task-1" }],
      items: [
        { kind: "user", id: "u-1", messageId: "m1", runId: "run-1", text: "Scan", createdBy: "user", creationSource: "server", scheduledTaskId: "task-1", senderThreadId: null },
        { kind: "command", id: "c-1", nativeId: "call-1", runId: "run-1", status: "declined", command: "rm -rf build", program: "rm", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false },
        { kind: "approval", id: "a-1", nativeId: "call-1", runId: "run-1", status: "completed", requestId: "req-1", requestKind: "command", prompt: null, appName: null, options: null },
        ...(note ? [{ kind: "user", id: "u-2", messageId: awayMessageId("req-1"), runId: "run-1", text: AWAY_REDIRECT_TEXT, createdBy: "user", creationSource: "server", scheduledTaskId: null, senderThreadId: null }] : []),
        { kind: "assistant", id: "r-1", runId: "run-1", text: "Skipped the clean-up; the rest is done.", streaming: false, completedAt: "2026-10-14T14:45:00.000Z", updatedAt: null, startedAt: null },
      ],
      requests: [{ id: "req-1", kind: "command", status: "resolved", nativeId: "call-1", decision }],
    }) as unknown as ThreadChatView;

  it("the routine's outcome and its marker name the card the launcher declined, from the chat alone", () => {
    const outcome = routineRunOutcomes(chatWith()).get("task-1")!;
    expect(outcome.declinedAway).toBe("Declined while you were away: run `rm -rf build` (command)");
    expect(routineMarker(routine({ lastRunAt: "2026-10-14T14:30:00.000Z", lastRunStatus: "succeeded", runCount: 3 }), { ...LA, outcome }).title).toBe(
      "Ran today at 7:30 AM · Declined while you were away: run `rm -rf build` (command)",
    );
  });

  it("a card the owner declined (no note), or one allowed, is not named", () => {
    expect(routineRunOutcomes(chatWith({ note: false })).get("task-1")!.declinedAway).toBeNull();
    expect(routineRunOutcomes(chatWith({ decision: "accept" })).get("task-1")!.declinedAway).toBeNull();
    expect(awayDeclines(chatWith({ note: false }), "run-1", [{ requestId: "req-1", kind: "command", what: "rm -rf build", delivered: false }])).toEqual([{ requestId: "req-1", kind: "command", what: "rm -rf build", delivered: false }]);
  });
});
