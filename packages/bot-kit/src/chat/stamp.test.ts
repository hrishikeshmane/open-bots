import { describe, expect, it } from "vite-plus/test";

import { TIME_GAP_MS, timeCaption } from "./feedRules.ts";

// The chat's time stamp (shell design §3): the day and the time, always; a new run after an hour.
const now = Date.UTC(2026, 11, 11, 15, 38);
const stamp = (epoch: number) => timeCaption(epoch, { now, locale: "en-US", timeZone: "UTC" });

describe("the chat's time stamp", () => {
  it("names the day and the time", () => {
    expect(stamp(now)).toBe("Today 3:38 PM");
    expect(stamp(now - 86_400_000)).toBe("Yesterday 3:38 PM");
    expect(stamp(Date.UTC(2026, 11, 7, 9, 5))).toBe("Monday 9:05 AM");
    expect(stamp(Date.UTC(2026, 9, 12, 8, 5))).toBe("Oct 12 8:05 AM");
    expect(stamp(Date.UTC(2025, 9, 12, 8, 5))).toBe("Oct 12, 2025 8:05 AM");
  });

  it("starts a new run only after more than an hour", () => {
    expect(TIME_GAP_MS).toBe(60 * 60_000);
  });
});
