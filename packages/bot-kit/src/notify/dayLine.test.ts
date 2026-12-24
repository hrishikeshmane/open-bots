import { describe, expect, it } from "vite-plus/test";

import {
  bands,
  clockToMinutes,
  clockWords,
  DAY,
  dayMiddle,
  dragBand,
  dragHandle,
  handlePositions,
  holds,
  labelRoom,
  lineOrigin,
  MAX_SPAN,
  MIN_SPAN,
  minutesToClock,
  NOON,
  position,
  quietPatch,
  roundSpan,
  spanFromQuiet,
  spanOf,
  stepKey,
  ticks,
  timeLabels,
  type QuietSpan,
} from "./dayLine.ts";
import { quietHoursText } from "./config.ts";
import { quietUntil } from "./limits.ts";

const at = (start: string, end: string): QuietSpan => ({ start: clockToMinutes(start)!, end: clockToMinutes(end)! });
const clocks = (q: QuietSpan) => [minutesToClock(q.start), minutesToClock(q.end)];
const ZONE = "Europe/Berlin";

/** What the two time fields write today (PushSettings' quiet-hours row): one end and the zone. */
const fieldPatch = (key: "start" | "end", value: string) => ({ quietHours: { [key]: value, timeZone: ZONE } });

describe("clock and minutes", () => {
  it("reads and writes HH:MM, wrapping and rounding", () => {
    expect(clockToMinutes("22:30")).toBe(1350);
    expect(clockToMinutes("00:00")).toBe(0);
    expect(clockToMinutes("24:00")).toBeNull();
    expect(clockToMinutes("7:00")).toBeNull();
    expect(minutesToClock(1350)).toBe("22:30");
    expect(minutesToClock(-15)).toBe("23:45");
    expect(minutesToClock(DAY + 60)).toBe("01:00");
    expect(minutesToClock(419.6)).toBe("07:00");
  });

  it("agrees with the launcher on which minutes are quiet", () => {
    const q = at("22:00", "07:00");
    expect(holds(q, clockToMinutes("23:00")!)).toBe(true);
    expect(holds(q, clockToMinutes("06:59")!)).toBe(true);
    expect(holds(q, clockToMinutes("07:00")!)).toBe(false);
    expect(holds(q, NOON)).toBe(false);
    // Start equal to end holds nothing, as quietUntil says.
    expect(holds(at("09:00", "09:00"), clockToMinutes("09:00")!)).toBe(false);
    expect(quietUntil(Date.UTC(2026, 0, 1, 9, 0), { enabled: true, start: "09:00", end: "09:00", timeZone: "UTC" })).toBeNull();
  });
});

describe("where the line starts (§1.5)", () => {
  it("starts at noon for a night, so the night is one band in the middle", () => {
    const q = at("22:30", "07:00");
    expect(lineOrigin(q)).toBe(NOON);
    expect(bands(q, NOON)).toEqual([{ left: 630 / DAY, width: 510 / DAY }]);
  });

  it("starts at midnight when the quiet span holds noon (11:30 to 13:30)", () => {
    const q = at("11:30", "13:30");
    expect(lineOrigin(q)).toBe(0);
    expect(bands(q, 0)).toHaveLength(1);
  });

  it("starts in the middle of the day when quiet holds noon and midnight", () => {
    const q = at("20:00", "14:00");
    // The day is 14:00 to 20:00: its middle hour.
    expect(lineOrigin(q)).toBe(clockToMinutes("17:00"));
    expect(bands(q, lineOrigin(q))).toHaveLength(1);
  });

  it("keeps quiet one band for the longest window, a day less 30 minutes", () => {
    // 23.5 hours: the day is 12:45 to 13:15, whose hour (13:00) is in the day.
    const q = at("13:15", "12:45");
    expect(spanOf(q)).toBe(MAX_SPAN);
    const origin = lineOrigin(q);
    expect(holds(q, origin)).toBe(false);
    expect(bands(q, origin)).toHaveLength(1);
    // When the hour itself is quiet (day 12:10 to 12:40 holds no whole hour), the 15-minute step.
    const odd = at("12:40", "12:10");
    expect(holds(odd, lineOrigin(odd))).toBe(false);
    expect(lineOrigin(odd)).toBe(clockToMinutes("12:15"));
  });

  it("draws start equal to end as an empty band at noon's line", () => {
    const q = at("09:00", "09:00");
    expect(lineOrigin(q)).toBe(NOON);
    expect(bands(q, NOON)).toEqual([{ left: 1260 / DAY, width: 0 }]);
  });

  it("puts a band that ends on the line's end at 1, not 0", () => {
    expect(handlePositions(at("20:00", "12:00"), NOON)).toEqual({ start: 480 / DAY, end: 1 });
    expect(position(NOON, NOON)).toBe(0);
  });
});

describe("dragging a handle", () => {
  const night = at("22:30", "07:00");

  it("follows the pointer 1:1, then lands on the 15-minute step", () => {
    const fraction = (clockToMinutes("23:07")! - NOON) / DAY;
    expect(dragHandle(night, "start", fraction, NOON, false).start).toBeCloseTo(clockToMinutes("23:07")!, 6);
    expect(clocks(dragHandle(night, "start", fraction, NOON, true))).toEqual(["23:00", "07:00"]);
  });

  it("never passes the other end, and keeps 30 minutes", () => {
    expect(clocks(dragHandle(night, "start", 0.99, NOON, true))).toEqual(["06:30", "07:00"]);
    expect(clocks(dragHandle(night, "end", 0, NOON, true))).toEqual(["22:30", "23:00"]);
  });

  it("stays on the line: an end can reach the line's end, not beyond", () => {
    expect(clocks(dragHandle(night, "end", 1.4, NOON, true))).toEqual(["22:30", "12:00"]);
    expect(clocks(dragHandle(night, "start", -1, NOON, true))).toEqual(["12:00", "07:00"]);
    // From the line's start to its end is a day, more than the longest window.
    expect(spanOf(dragHandle(dragHandle(night, "start", 0, NOON, true), "end", 1, NOON, true))).toBe(MAX_SPAN);
  });

  it("opens a start-equals-end window from the handle you move", () => {
    const empty = at("09:00", "09:00");
    expect(clocks(dragHandle(empty, "end", (clockToMinutes("11:00")! - NOON + DAY) / DAY, NOON, true))).toEqual(["09:00", "11:00"]);
    expect(clocks(dragHandle(empty, "end", (clockToMinutes("09:05")! - NOON + DAY) / DAY, NOON, true))).toEqual(["09:00", "09:30"]);
  });

  it("writes the same patch as the field for that end", () => {
    const saved = { start: "22:30", end: "07:00" };
    const moved = dragHandle(night, "start", (clockToMinutes("23:00")! - NOON) / DAY, NOON, true);
    expect(quietPatch(saved, moved, ZONE)).toEqual(fieldPatch("start", "23:00"));
    const later = dragHandle(night, "end", (clockToMinutes("08:15")! - NOON + DAY) / DAY, NOON, true);
    expect(quietPatch(saved, later, ZONE)).toEqual(fieldPatch("end", "08:15"));
    // A drag back to where it was writes nothing.
    expect(quietPatch(saved, dragHandle(night, "start", (clockToMinutes("22:30")! - NOON) / DAY, NOON, true), ZONE)).toBeNull();
  });
});

describe("dragging the band", () => {
  const night = at("22:30", "07:00");

  it("moves both ends and keeps the length", () => {
    const moved = dragBand(night, 60 / DAY, true);
    expect(clocks(moved)).toEqual(["23:30", "08:00"]);
    expect(spanOf(moved)).toBe(spanOf(night));
    // 1:1 while dragging, whole steps on release.
    expect(dragBand(night, 7 / DAY, false).start).toBeCloseTo(1357, 6);
    expect(clocks(dragBand(night, 8 / DAY, true))).toEqual(["22:45", "07:15"]);
  });

  it("can cross the line's edge mid-drag, as two pieces, and is one band once the line starts again", () => {
    const moved = dragBand(night, 360 / DAY, true);
    expect(clocks(moved)).toEqual(["04:30", "13:00"]);
    expect(bands(moved, NOON)).toHaveLength(2);
    expect(bands(moved, lineOrigin(moved))).toHaveLength(1);
  });

  it("writes both ends, as the two fields would", () => {
    expect(quietPatch({ start: "22:30", end: "07:00" }, dragBand(night, 30 / DAY, true), ZONE)).toEqual({ quietHours: { start: "23:00", end: "07:30", timeZone: ZONE } });
  });

  it("keeps a window that isn't on the step on its own minutes", () => {
    expect(clocks(dragBand(at("22:07", "06:52"), 15 / DAY, true))).toEqual(["22:22", "07:07"]);
  });
});

describe("keys", () => {
  const night = at("22:30", "07:00");

  it("moves 15 minutes on arrows and an hour on Page Up / Down", () => {
    expect(clocks(stepKey(night, "start", "ArrowRight", NOON)!)).toEqual(["22:45", "07:00"]);
    expect(clocks(stepKey(night, "start", "ArrowLeft", NOON)!)).toEqual(["22:15", "07:00"]);
    expect(clocks(stepKey(night, "end", "ArrowUp", NOON)!)).toEqual(["22:30", "07:15"]);
    expect(clocks(stepKey(night, "end", "ArrowDown", NOON)!)).toEqual(["22:30", "06:45"]);
    expect(clocks(stepKey(night, "start", "PageUp", NOON)!)).toEqual(["23:30", "07:00"]);
    expect(clocks(stepKey(night, "end", "PageDown", NOON)!)).toEqual(["22:30", "06:00"]);
    expect(stepKey(night, "start", "Enter", NOON)).toBeNull();
  });

  it("puts an end at the line's start or end on Home / End", () => {
    expect(clocks(stepKey(night, "start", "Home", NOON)!)).toEqual(["12:00", "07:00"]);
    expect(clocks(stepKey(night, "end", "End", NOON)!)).toEqual(["22:30", "12:00"]);
    // The other way, each stops 30 minutes from its partner.
    expect(clocks(stepKey(night, "start", "End", NOON)!)).toEqual(["06:30", "07:00"]);
    expect(clocks(stepKey(night, "end", "Home", NOON)!)).toEqual(["22:30", "23:00"]);
  });

  it("never jumps through the other end, and keeps the window 30 minutes to a day less 30", () => {
    const short = at("22:00", "22:30");
    expect(clocks(stepKey(short, "start", "PageUp", NOON)!)).toEqual(["22:00", "22:30"]);
    expect(clocks(stepKey(short, "end", "PageDown", NOON)!)).toEqual(["22:00", "22:30"]);
    const long = at("13:15", "12:45");
    expect(clocks(stepKey(long, "start", "PageDown", NOON)!)).toEqual(["13:15", "12:45"]);
    expect(spanOf(stepKey(long, "end", "ArrowRight", NOON)!)).toBe(MAX_SPAN);
  });

  it("goes round the clock past the line's edge (the line starts again after the key)", () => {
    const moved = stepKey(at("22:00", "12:00"), "end", "ArrowRight", NOON)!;
    expect(clocks(moved)).toEqual(["22:00", "12:15"]);
    expect(lineOrigin(moved)).toBe(clockToMinutes("17:00"));
  });

  it("writes the field's patch for each key", () => {
    const saved = { start: "22:30", end: "07:00" };
    for (const [key, start] of [
      ["ArrowRight", "22:45"],
      ["PageUp", "23:30"],
      ["Home", "12:00"],
    ] as const) {
      expect(quietPatch(saved, stepKey(night, "start", key, NOON)!, ZONE)).toEqual(fieldPatch("start", start));
    }
    for (const [key, end] of [
      ["ArrowLeft", "06:45"],
      ["PageDown", "06:00"],
      ["End", "12:00"],
    ] as const) {
      expect(quietPatch(saved, stepKey(night, "end", key, NOON)!, ZONE)).toEqual(fieldPatch("end", end));
    }
  });
});

describe("labels", () => {
  it("draws two strong times under the handles", () => {
    expect(timeLabels(at("22:30", "07:00"), NOON, 600, "en-GB")).toEqual([
      { key: "start", text: "22:30", x: 262.5 },
      { key: "end", text: "7:00", x: 475 },
    ]);
  });

  it("merges two times closer than 56px into one range (11:30 to 13:30 on a phone)", () => {
    const [merged, ...rest] = timeLabels(at("11:30", "13:30"), 0, 320, "en-GB");
    expect(rest).toEqual([]);
    expect(merged).toMatchObject({ key: "both", text: "11:30–13:30" });
    expect(merged!.x).toBeCloseTo((320 * (690 + 810)) / 2 / DAY, 6);
    // The shortest window on a desktop line is merged too.
    expect(timeLabels(at("22:00", "22:30"), NOON, 600, "en-GB")).toHaveLength(1);
  });

  it("keeps a time on the line at its ends", () => {
    const [start] = timeLabels(at("12:00", "20:00"), NOON, 600, "en-GB");
    expect(start!.x).toBe(22);
  });

  it("hides the faint marks where a strong time sits, and keeps the line's two ends", () => {
    const night = at("22:30", "07:00");
    const strong = timeLabels(night, NOON, 600, "en-GB").map((label) => label.x);
    const shown = ticks(NOON, 600, 180, strong, "en-GB").map((tick) => tick.text);
    expect(shown).toEqual(["12:00", "15:00", "18:00", "3:00", "9:00", "12:00"]);
    expect(ticks(NOON, 600, 360, [], "en-GB").map((tick) => tick.text)).toEqual(["12:00", "18:00", "0:00", "6:00", "12:00"]);
    expect(ticks(NOON, 600, 180, [], "en-GB")[0]!.labelX).toBe(18);
    // A merged range near the line's end keeps the last mark clear of it (start equal to end at 09:00).
    const [merged] = timeLabels(at("09:00", "09:00"), NOON, 600, "en-GB");
    const marks = ticks(NOON, 600, 180, [{ x: merged!.x, room: 64 }], "en-GB").map((tick) => tick.text);
    expect(marks.at(-1)).toBe("6:00");
    expect(marks.filter((text) => text === "12:00")).toHaveLength(1);
  });

  it("says its times in the person's own clock, as the rest of the app does; what is saved stays 24-hour", () => {
    expect([clockWords(1350, "en-US"), clockWords(1350, "en-GB")]).toEqual(["10:30 PM", "22:30"]);
    expect(timeLabels(at("22:30", "07:00"), NOON, 600, "en-US").map((label) => label.text)).toEqual(["10:30 PM", "7:00 AM"]);
    expect(ticks(NOON, 600, 360, [], "en-US").map((tick) => tick.text)).toEqual(["12 PM", "6 PM", "12 AM", "6 AM", "12 PM"]);
    expect(quietPatch({ start: "22:00", end: "07:00" }, at("22:30", "07:00"), ZONE)).toEqual(fieldPatch("start", "22:30"));
  });

  it("gives the wider 12-hour words their room: two that would touch share one, and none leaves the line", () => {
    // 60px apart: enough for "22:30" twice, not for "10:30 PM".
    const close = at("20:00", "22:24");
    expect(timeLabels(close, NOON, 600, "en-GB")).toHaveLength(2);
    expect(timeLabels(close, NOON, 600, "en-US").map((label) => label.text)).toEqual(["8:00 PM–10:24 PM"]);
    for (const [locale, width] of [["en-US", 290], ["en-US", 600], ["en-GB", 290]] as const) {
      const { half, halfBoth } = labelRoom(locale);
      for (const span of [at("12:00", "20:00"), at("22:30", "11:45"), at("12:00", "12:30"), at("11:15", "11:45")]) {
        for (const label of timeLabels(span, lineOrigin(span), width, locale)) {
          const need = label.key === "both" ? halfBoth : half;
          expect(label.x, `${locale} ${width} ${label.text}`).toBeGreaterThanOrEqual(need);
          expect(label.x, `${locale} ${width} ${label.text}`).toBeLessThanOrEqual(width - need);
        }
      }
    }
  });

  it("puts the day's marks in its larger piece, away from the ends", () => {
    // A night: the day before it (12:00 to 22:30) is the larger piece.
    expect(dayMiddle(at("22:30", "07:00"), NOON, 600)).toBeCloseTo(630 / 2 / DAY, 6);
    // Quiet at the line's start: the day is after it.
    expect(dayMiddle(at("00:00", "01:00"), 0, 600)).toBeCloseTo((60 + DAY) / 2 / DAY, 6);
    // Off, or nothing held: the middle.
    expect(dayMiddle(null, NOON, 600)).toBe(0.5);
    // Never closer than 44px to an end.
    expect(dayMiddle(at("12:15", "11:45"), lineOrigin(at("12:15", "11:45")), 600)).toBeGreaterThanOrEqual(44 / 600);
  });
});

describe("the saved window", () => {
  it("reads the saved times, and refuses anything else", () => {
    expect(spanFromQuiet({ start: "22:00", end: "07:00" })).toEqual({ start: 1320, end: 420 });
    expect(spanFromQuiet({ start: "22", end: "07:00" })).toBeNull();
  });

  it("rounds a drag's live value to whole minutes", () => {
    expect(roundSpan({ start: 1349.6, end: DAY - 0.2 })).toEqual({ start: 1350, end: 0 });
  });

  it("keeps the 30-minute floor in every move", () => {
    for (const fraction of [0, 0.1, 0.37, 0.5, 0.9, 1]) {
      for (const kind of ["start", "end"] as const) {
        const span = spanOf(dragHandle(at("22:30", "07:00"), kind, fraction, NOON, true));
        expect(span).toBeGreaterThanOrEqual(MIN_SPAN);
        expect(span).toBeLessThanOrEqual(MAX_SPAN);
      }
    }
  });
});

describe("quiet hours in a sentence", () => {
  it("says both ends in the person's own clock", () => {
    const quiet = { enabled: true, start: "22:00", end: "07:00", timeZone: ZONE };
    expect(quietHoursText(quiet, ZONE, "en-US")).toBe("10:00 PM–7:00 AM");
    expect(quietHoursText(quiet, ZONE, "en-GB")).toBe("22:00–7:00");
    expect(quietHoursText(quiet, "UTC", "en-US")).toBe(`10:00 PM–7:00 AM (${ZONE})`);
    expect(quietHoursText({ ...quiet, enabled: false }, ZONE, "en-US")).toBe("Off");
  });
});
