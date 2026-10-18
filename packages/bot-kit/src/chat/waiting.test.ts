import { describe, expect, it } from "vite-plus/test";

import { sinceText, waitingSince } from "./index.ts";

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
