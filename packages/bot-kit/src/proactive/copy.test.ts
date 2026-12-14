/**
 * The proactive loop's words say what the loop does (qa-2 d-09, d-10, d-11, e-07): the brief comes
 * when the day window ends, whether or not quiet hours hold pushes; check-ins come at most
 * MAX_CHECK_INS_PER_DAY times, at least the chosen hours apart, only in the day window; and the two
 * routines are named by when they run, never as event routines.
 */
import { describe, expect, it } from "vite-plus/test";

import { MAX_CHECK_INS_PER_DAY, PROACTIVE_COPY, proactiveWhen, proactiveWhenOf, windowClock } from "./index.ts";

const OFF = { start: "22:00", end: "07:00", quietHoursOn: false } as const;
const ON = { start: "22:00", end: "07:00", quietHoursOn: true } as const;

describe("the brief's words", () => {
  it("never hang the brief off quiet hours that are off", () => {
    for (const text of [PROACTIVE_COPY.briefDetail(OFF), PROACTIVE_COPY.offerDetail(OFF), PROACTIVE_COPY.offerOn(OFF)]) {
      expect(text).not.toMatch(/quiet hours end/i);
      expect(text).toContain("7:00 AM");
    }
    expect(PROACTIVE_COPY.briefDetail(OFF)).toMatch(/^Each morning at 7:00 AM/);
  });

  it("say quiet hours end when they are on", () => {
    expect(PROACTIVE_COPY.briefDetail(ON)).toMatch(/^When quiet hours end \(7:00 AM\)/);
    expect(PROACTIVE_COPY.offerDetail({ ...ON, end: "06:30" })).toContain("When your quiet hours end (6:30 AM)");
    expect(PROACTIVE_COPY.offerOn(ON)).toContain("7:00 AM");
  });
});

describe("the check-ins' words", () => {
  it("take the daily cap and the gap from the loop, and the hours from the window", () => {
    const text = PROACTIVE_COPY.checkInsDetail(OFF, 2);
    expect(text).toContain(`at most ${MAX_CHECK_INS_PER_DAY} a day`);
    expect(text).toContain("at least 2 hours apart");
    expect(text).toContain("only between 7:00 AM and 10:00 PM");
    expect(PROACTIVE_COPY.checkInsDetail(ON, 1)).toContain("at least an hour apart, never in quiet hours");
  });

  it("count the runs against the cap the way the launcher does, saying when the brief is in them", () => {
    expect(PROACTIVE_COPY.runsLine(MAX_CHECK_INS_PER_DAY, false, 48)).toBe(`At most ${MAX_CHECK_INS_PER_DAY} runs a day of its 48.`);
    expect(PROACTIVE_COPY.runsLine(MAX_CHECK_INS_PER_DAY + 1, true, 48)).toBe(`With the brief, at most ${MAX_CHECK_INS_PER_DAY + 1} runs a day of its 48.`);
    expect(PROACTIVE_COPY.runsLine(1, false, 48)).toBe("At most 1 run a day of its 48.");
  });
});

describe("when the two routines run", () => {
  it("says the brief's time and the check-ins' gap", () => {
    expect(proactiveWhen("brief", { end: "07:00", checkInHours: 2 })).toBe("Each morning at 7:00 AM");
    expect(proactiveWhen("check-in", { end: "07:00", checkInHours: 2 })).toBe("Every 2 hours, if needed");
    expect(proactiveWhen("check-in", { end: "07:00", checkInHours: 1 })).toBe("Every hour, if needed");
  });

  it("names a routine by its id in the launcher's view, else null", () => {
    const view = { routines: { brief: { id: "b1" }, checkIns: { id: "c1" } }, settings: { checkInHours: 4 as const }, window: { end: "06:30" } };
    expect(proactiveWhenOf(view, "b1")).toBe("Each morning at 6:30 AM");
    expect(proactiveWhenOf(view, "c1")).toBe("Every 4 hours, if needed");
    expect(proactiveWhenOf(view, "other")).toBeNull();
    expect(proactiveWhenOf(null, "b1")).toBeNull();
  });
});

describe("the brief's time names its zone when the reader is in another one (qa-3 h-06)", () => {
  it("says the zone after the time only when it differs", () => {
    expect(windowClock("07:00", "UTC", "America/Los_Angeles")).toBe("7:00 AM UTC");
    expect(windowClock("07:00", "Asia/Tokyo", "Europe/Paris")).toBe("7:00 AM GMT+9");
    expect(windowClock("07:00", "UTC", "UTC")).toBe("7:00 AM");
    expect(windowClock("07:00", "Etc/UTC", "UTC")).toBe("7:00 AM");
    expect(windowClock("07:00", undefined, "America/Los_Angeles")).toBe("7:00 AM");
    expect(windowClock("07:00", "Not/AZone", "UTC")).toBe("7:00 AM");
  });

  it("the offer, Settings and the Routines panel read it from the window's zone", () => {
    const window = { start: "22:00", end: "07:00", quietHoursOn: false, zone: "Pacific/Kiritimati" };
    const reader = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const named = windowClock("07:00", "Pacific/Kiritimati", reader);
    expect(named).not.toBe("7:00 AM");
    expect(PROACTIVE_COPY.offerDetail(window)).toContain(`Each morning at ${named},`);
    expect(PROACTIVE_COPY.offerOn(window)).toBe(`Done. Your first brief comes at ${named}.`);
    expect(PROACTIVE_COPY.briefDetail(window)).toContain(named);
    expect(proactiveWhenOf({ routines: { brief: { id: "b" }, checkIns: null }, settings: { checkInHours: 2 }, window }, "b")).toBe(`Each morning at ${named}`);
  });
});
