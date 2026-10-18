import { describe, expect, it } from "vite-plus/test";

import { ordinal, runHeadings, runWhen } from "./runWhen";

/** A local time today (the headings read the browser's clock), as ISO. */
const today = (hours: number, minutes: number, seconds = 0, ms = 0) => {
  const at = new Date();
  at.setHours(hours, minutes, seconds, ms);
  return at.toISOString();
};
const now = Date.now();
const minuteOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const secondOf = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" });

describe("a routine group's run headings", () => {
  it("say the minute when every run has its own", () => {
    const ats = [today(9, 30), today(8, 30), today(7, 30, 15)];
    expect(runHeadings(ats, now)).toEqual(ats.map((iso) => `Today ${minuteOf(iso)}`));
    expect(runHeadings(ats, now)).toEqual(ats.map((iso) => runWhen(iso, now)));
  });

  it("show seconds only for runs that share a minute", () => {
    const ats = [today(9, 30, 41), today(9, 30, 5), today(8, 30, 5)];
    const headings = runHeadings(ats, now);
    expect(headings).toEqual([`Today ${secondOf(ats[0]!)}`, `Today ${secondOf(ats[1]!)}`, `Today ${minuteOf(ats[2]!)}`]);
    expect(headings[0]).not.toEqual(headings[1]);
  });

  it("say which run each was, oldest first, when they share the second too", () => {
    // Newest first, as the group lists them.
    const ats = [today(9, 30, 5, 900), today(9, 30, 5, 100), today(9, 30, 4)];
    expect(runHeadings(ats, now)).toEqual([`Today ${secondOf(ats[0]!)} · 2nd run`, `Today ${secondOf(ats[1]!)} · 1st run`, `Today ${secondOf(ats[2]!)}`]);
  });

  it("keep other days' dates, and an unreadable time is just a routine run", () => {
    const yesterday = new Date(now - 86_400_000);
    yesterday.setHours(7, 30, 0, 0);
    const iso = yesterday.toISOString();
    const date = yesterday.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(yesterday.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });
    expect(runHeadings([iso, "not a time", "not a time"], now)).toEqual([`${date} ${minuteOf(iso)}`, "Routine run", "Routine run"]);
  });

  it("count in English", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "101st", "111th"]);
  });
});
