import { describe, expect, it } from "vite-plus/test";

import { fuzzyScore, normalizeForSearch, wordScore } from "./index.ts";

const rank = (query: string, titles: ReadonlyArray<string>) =>
  titles
    .map((title) => ({ title, score: fuzzyScore(query, [title]) }))
    .filter((entry) => entry.score !== null)
    .toSorted((a, b) => b.score! - a.score!)
    .map((entry) => entry.title);

describe("fuzzy search", () => {
  it("normalizes case, accents and whitespace", () => {
    expect(normalizeForSearch("  Café   Planner ")).toBe("cafe planner");
  });

  it("finds subsequences and initials", () => {
    expect(fuzzyScore("cos", ["Chief of Staff"])).not.toBeNull();
    expect(fuzzyScore("inbtri", ["Inbox Triage"])).not.toBeNull();
    expect(fuzzyScore("xyz", ["Inbox Triage"])).toBeNull();
    // A late word start must not hide an earlier match.
    expect(wordScore("ab", "za bq a")).not.toBeNull();
  });

  it("does not match letters scattered at random, nor scattered letters outside the title", () => {
    expect(wordScore("cos", "actions")).toBeNull();
    expect(wordScore("tal", "stop all running bots")).toBeNull();
    expect(wordScore("tal", "talent scout")).not.toBeNull();
    expect(fuzzyScore("cos", ["Stop all running Bots", "", "Actions"])).toBeNull();
    expect(fuzzyScore("act", ["Stop all running Bots", "", "Actions"])).not.toBeNull();
  });

  it("ranks exact > prefix > word start > substring > scattered letters", () => {
    expect(rank("plan", ["Meal Planner", "Explanation", "Plan", "Planner", "p l a n"])).toEqual(["Plan", "Planner", "Meal Planner", "Explanation", "p l a n"]);
  });

  it("ranks a whole word over a prefix and a word start, and those over mid-word (T3 #24032)", () => {
    expect(rank("auth", ["OAuth apps", "Authors", "Sign in auth", "Auth codes"])).toEqual(["Auth codes", "Sign in auth", "Authors", "OAuth apps"]);
    expect(wordScore("auth", "use auth now")!).toBeGreaterThan(wordScore("auth", "authority")!);
    expect(wordScore("auth", "authority")!).toBeGreaterThan(wordScore("auth", "re-authorise")!);
    expect(wordScore("auth", "re-authorise")!).toBeGreaterThan(wordScore("auth", "oauth")!);
    // A whole word later in the field still counts as one ("auth" twice: the whole one wins).
    expect(wordScore("auth", "oauth and auth")).toBe(wordScore("auth", "use auth"));
  });

  it("needs every word to match some field and prefers the title", () => {
    expect(fuzzyScore("stop all", ["Stop all running Bots", "interrupt"])).not.toBeNull();
    expect(fuzzyScore("stop nothing", ["Stop all running Bots"])).toBeNull();
    expect(fuzzyScore("interrupt", ["Stop all", "interrupt"])!).toBeLessThan(fuzzyScore("interrupt", ["interrupt"])!);
  });

  it("matches everything for an empty query", () => {
    expect(fuzzyScore("   ", ["anything"])).toBe(0);
  });
});
