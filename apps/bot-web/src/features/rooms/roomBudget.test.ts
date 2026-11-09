/** Room settings' daily budget in a person's words: what they type, and what today used. */
import { describe, expect, it } from "vite-plus/test";

const { parseBudget, usedToday } = await import("./RoomSettingsPage");

describe("the room budget field", () => {
  it("reads a budget as people write it, to the thousand", () => {
    expect(parseBudget("1M")).toBe(1_000_000);
    expect(parseBudget("1.5m")).toBe(1_500_000);
    expect(parseBudget("250k")).toBe(250_000);
    expect(parseBudget("1,500k")).toBe(1_500_000);
    expect(parseBudget(" 40 000 ")).toBe(40_000);
    expect(parseBudget("12345")).toBe(12_000);
  });

  it("reads nothing from words that aren't a budget", () => {
    for (const text of ["", "lots", "1M tokens", "-5k", "1e6", "2g"]) expect(parseBudget(text)).toBeNull();
  });

  it("says what today used as a share of the budget", () => {
    expect(usedToday(0, 1_000_000)).toBe("Nothing used today");
    expect(usedToday(4_000, 1_000_000)).toBe("Under 1% used today");
    expect(usedToday(160_000, 1_000_000)).toBe("16% used today");
  });
});
