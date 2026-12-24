import { scheduleClock } from "@open-bots/bot-kit/chat";
import { describe, expect, it } from "vite-plus/test";

import { APP_VERSION } from "../../app/version";
import { pageSubtitle } from "./pageSubtitle";

describe("a Settings page's one line", () => {
  it("General says what the page holds, not the theme alone", () => {
    expect(pageSubtitle("general", {})).toBe("You, how the app looks, and how new Bots start.");
  });

  it("Updates says the version once: in its row's title, never again in the page's line", () => {
    const line = pageSubtitle("updates", {});
    expect(line).not.toContain(APP_VERSION);
    expect(line).not.toMatch(/\d+\.\d+/);
    expect(line).not.toMatch(/\bbuilds?\b/);
  });

  it("pages with a state to read say it, else what they are for", () => {
    expect(pageSubtitle("notifications", { quiet: { enabled: true, start: "22:00", end: "07:00" } })).toBe(`Quiet from ${scheduleClock("22:00")} to ${scheduleClock("07:00")}.`);
    expect(pageSubtitle("notifications", { quiet: { enabled: false, start: "22:00", end: "07:00" } })).toBe("Quiet hours are off. Pushes arrive any time.");
    expect(pageSubtitle("notifications", {})).toBe("What reaches you, and when.");
    expect(pageSubtitle("usage", { usage: "38% of this week's limit used." })).toBe("38% of this week's limit used.");
    expect(pageSubtitle("usage", { usage: null })).toBe("Where your Bots' models come from, and how much they use.");
  });
});
