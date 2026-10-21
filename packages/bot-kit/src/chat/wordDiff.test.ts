import { describe, expect, it } from "vite-plus/test";

import { changesWords, diffTokens, MAX_CELLS, wordDiff, type DiffPart } from "./wordDiff.ts";

const after = (parts: ReadonlyArray<DiffPart>) => parts.filter((part) => part.kind !== "removed").map((part) => part.text).join("");
const before = (parts: ReadonlyArray<DiffPart>) => parts.filter((part) => part.kind !== "added").map((part) => part.text).join("");
const shape = (parts: ReadonlyArray<DiffPart>) => parts.map((part) => `${part.kind === "same" ? "" : part.kind === "added" ? "+" : "-"}${part.text}`);

describe("wordDiff", () => {
  it("one word swapped: struck, then tinted, the rest as it was", () => {
    const parts = wordDiff("We can sign this week.", "We can sign today.");
    expect(shape(parts)).toEqual(["We can sign ", "-this week.", "+today."]);
  });

  it("words added and removed in the middle, by words, never by letters", () => {
    expect(shape(wordDiff("Hi Lilet, thanks for the quote.", "Hi Lilet, many thanks for the revised quote."))).toEqual(["Hi Lilet, ", "+many ", "thanks for the ", "+revised ", "quote."]);
    expect(shape(wordDiff("Happy to sign this week if credits carry over.", "Happy to sign if credits carry over."))).toEqual(["Happy to sign ", "-this week ", "if credits carry over."]);
  });

  it("a change of several words is one struck run, then one tinted run (never interleaved)", () => {
    expect(shape(wordDiff("We can sign this week if the credits carry over.", "We can sign on Friday if the credits carry over."))).toEqual(["We can sign ", "-this week", "+on Friday", " if the credits carry over."]);
  });

  it("joined, its parts give back both texts exactly (newlines and spacing kept)", () => {
    const cases: Array<[string, string]> = [
      ["Hi Lilet —\n\nthanks for the revised quote.\n\nBest,\nAlex", "Hi Lilet,\n\nthanks for the quote. We sign Friday.\n\nBest,\nAlex"],
      ["", "Brand new text"],
      ["All of it goes", ""],
      ["same", "same"],
      ["a  b   c", "a b c d"],
      ["one two three four", "four three two one"],
    ];
    for (const [a, b] of cases) {
      const parts = wordDiff(a, b);
      expect(before(parts)).toBe(a);
      expect(after(parts)).toBe(b);
    }
  });

  it("unchanged is one same part; empty to text is one added part", () => {
    expect(wordDiff("Nothing changed.", "Nothing changed.")).toEqual([{ kind: "same", text: "Nothing changed." }]);
    expect(wordDiff("", "New")).toEqual([{ kind: "added", text: "New" }]);
    expect(wordDiff("", "")).toEqual([]);
  });

  it("a rewrite too large to diff word by word is one removed run and one added run", () => {
    const a = Array.from({ length: 800 }, (_, index) => `a${index}`).join(" ");
    const b = Array.from({ length: 800 }, (_, index) => `b${index}`).join(" ");
    expect(diffTokens(a).length * diffTokens(b).length).toBeGreaterThan(MAX_CELLS);
    const parts = wordDiff(a, b);
    expect(parts.map((part) => part.kind)).toEqual(["removed", "added"]);
    expect(before(parts)).toBe(a);
    expect(after(parts)).toBe(b);
  });

  it("whitespace alone is no change of words", () => {
    expect(changesWords("Hi Lilet", "Hi  Lilet")).toBe(false);
    expect(changesWords("Hi Lilet", "Hi Lilet!")).toBe(true);
  });
});
