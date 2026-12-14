/** Room settings' daily budget in a person's words: what they type, and what today used. */
import { describe, expect, it } from "vite-plus/test";

const { budgetSave, lowerBudgetNote, parseBudget, usedLine, usedToday } = await import("./RoomSettingsPage");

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

  it("Save with the budget it already has saves nothing and says nothing (no \"Budget saved\")", () => {
    expect(budgetSave("1M", { limit: 1_000_000, paused: false })).toBeNull();
    expect(budgetSave("1,000k", { limit: 1_000_000, paused: false })).toBeNull();
    expect(budgetSave("2M", { limit: 1_000_000, paused: false })).toEqual({ tokens: 2_000_000 });
    // Paused at its budget, Save resumes it: it always goes through.
    expect(budgetSave("1M", { limit: 1_000_000, paused: true })).toEqual({ tokens: 1_000_000 });
    expect(budgetSave("lots", { limit: 1_000_000, paused: false })).toEqual({ error: expect.stringMatching(/tokens a day\.$/) });
  });

  it("says what today used as a share of the budget", () => {
    expect(usedToday(0, 1_000_000)).toBe("Nothing used today");
    expect(usedToday(4_000, 1_000_000)).toBe("Under 1% used today");
    expect(usedToday(160_000, 1_000_000)).toBe("16% used today");
  });

  it("at or past the budget says so in words, never \"640% used today\"; under it never reads 100% (QA c-13)", () => {
    expect(usedToday(320_000, 50_000)).toBe("Over today's budget");
    expect(usedToday(50_000, 50_000)).toBe("All of today's budget used");
    expect(usedToday(998_000, 1_000_000)).toBe("99% used today");
  });

  it("says before Save that a budget under today's use pauses the group chat at its next message (QA c-13)", () => {
    const budget = { spent: 320_000, limit: 1_000_000 };
    expect(lowerBudgetNote("50k", budget)).toBe("It used 320k today, so the next message pauses it until tomorrow or until you raise it.");
    expect(lowerBudgetNote("320k", budget)).toMatch(/pauses it/);
    expect(lowerBudgetNote("500k", budget)).toBeNull();
    expect(lowerBudgetNote("1M", budget)).toBeNull();
    expect(lowerBudgetNote("lots", budget)).toBeNull();
    expect(lowerBudgetNote("5k", budget)).toBeNull();
  });

  it("says when what it used is counted at a guess, so Usage agrees with a usage pause (QA automation-08)", () => {
    expect(usedLine({ spent: 60_000, limit: 1_000_000, estimated: 0 })).toBe("60k of 1M tokens. Every member's turn here counts.");
    expect(usedLine({ spent: 60_000, limit: 1_000_000, estimated: 3 })).toBe("60k of 1M tokens. Every member's turn here counts. 3 replies are counted at a guess: what they used couldn't be read.");
    expect(usedLine({ spent: 20_000, limit: 1_000_000, estimated: 1 })).toMatch(/1 reply is counted at a guess: what it used/);
  });
});
