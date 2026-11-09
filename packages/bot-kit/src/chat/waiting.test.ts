import { describe, expect, it } from "vite-plus/test";

import { sinceText, waitingSince, waitingSinceChangesAt } from "./index.ts";

const at = (iso: string) => Date.parse(iso);

describe("waitingSince", () => {
  const now = at("2026-10-16T15:30:00.000Z");
  it("nothing for a card under a minute old, or without a time", () => {
    expect(waitingSince("2026-10-16T15:29:30.000Z", now, { locale: "en-US", timeZone: "UTC" })).toBeNull();
    expect(waitingSince(null, now)).toBeNull();
    expect(waitingSince("garbage", now)).toBeNull();
  });
  it("today's time, yesterday, a weekday, then a date", () => {
    expect(waitingSince("2026-10-16T09:14:00.000Z", now, { locale: "en-US", timeZone: "UTC" })).toBe("Waiting since 9:14 AM");
    expect(sinceText(at("2026-10-15T21:14:00.000Z"), now, { locale: "en-US", timeZone: "UTC" })).toBe("yesterday, 9:14 PM");
    expect(sinceText(at("2026-10-13T21:14:00.000Z"), now, { locale: "en-US", timeZone: "UTC" })).toBe("Tue, 9:14 PM");
    expect(sinceText(at("2026-10-01T21:14:00.000Z"), now, { locale: "en-US", timeZone: "UTC" })).toBe("Oct 1, 9:14 PM");
  });
  it("follows the time zone", () => {
    expect(sinceText(at("2026-10-16T09:14:00.000Z"), now, { locale: "en-US", timeZone: "America/Los_Angeles" })).toBe("2:14 AM");
  });
});

describe("waitingSinceChangesAt: a waiting card wakes only when its line would read differently", () => {
  const line = (createdAt: string, now: number, timeZone: string) => waitingSince(createdAt, now, { locale: "en-US", timeZone });
  it("first when the line appears, a minute after the card came", () => {
    expect(waitingSinceChangesAt("2026-10-16T15:29:30.000Z", at("2026-10-16T15:30:00.000Z"), { timeZone: "UTC" })).toBe(at("2026-10-16T15:30:30.000Z"));
    expect(waitingSinceChangesAt(null, at("2026-10-16T15:30:00.000Z"))).toBeNull();
  });
  it("then at the zone's next midnight, where today's time turns into yesterday's, and never between", () => {
    const created = "2026-10-16T09:14:00.000Z";
    for (const timeZone of ["UTC", "America/Los_Angeles", "Asia/Kolkata"]) {
      const now = at("2026-10-16T20:00:00.000Z");
      const next = waitingSinceChangesAt(created, now, { timeZone })!;
      expect(next).toBeGreaterThan(now);
      expect(line(created, next - 1, timeZone)).toBe(line(created, now, timeZone));
      expect(line(created, next, timeZone)).not.toBe(line(created, next - 1, timeZone));
    }
  });
  it("lands on midnight across a daylight-saving change", () => {
    // Los Angeles springs forward on Mar 8, 2026 and falls back on Nov 1, 2026.
    for (const now of [at("2026-03-08T09:30:00.000Z"), at("2026-11-01T08:30:00.000Z")]) {
      const next = waitingSinceChangesAt("2026-02-01T09:14:00.000Z", now, { timeZone: "America/Los_Angeles" })!;
      expect(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(next)).toBe("00:00");
    }
  });
});
