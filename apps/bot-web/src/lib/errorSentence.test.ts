import { PlanError } from "@open-bots/bot-kit/bots";
import { describe, expect, it } from "vite-plus/test";

import { errorSentence, failedSentence } from "./errorSentence";

describe("errorSentence", () => {
  it("says a plan's first problem, or its detail, as one sentence", () => {
    expect(errorSentence(new PlanError({ issues: [{ path: ["name"], message: "a name is required" }] }))).toBe("The Bot can't be saved: a name is required.");
    expect(errorSentence(new PlanError({ issues: [], detail: "that folder is taken" }))).toBe("That folder is taken.");
  });

  it("never shows plumbing: stacks, objects, codes and class names give the fallback", () => {
    expect(errorSentence(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe("Something went wrong. Try again.");
    expect(errorSentence('{"_tag":"ParseError","issue":{}}', "Couldn't save that.")).toBe("Couldn't save that.");
    expect(errorSentence(new Error("ECONNRESET while writing"))).toBe("Something went wrong. Try again.");
    expect(errorSentence(42)).toBe("Something went wrong. Try again.");
  });

  it("names a lost connection, and keeps a plain message as it is", () => {
    expect(errorSentence(new TypeError("Failed to fetch"))).toBe("Couldn't reach your computer. Check that OpenBots is running, then try again.");
    expect(errorSentence(new Error("the folder is read-only\n    at write (x.js:1:1)"))).toBe("The folder is read-only.");
  });
});

describe("failedSentence", () => {
  it("says what failed, then a plain reason or Try again (qa-4 words: no raw exception after a colon)", () => {
    expect(failedSentence("Couldn't change Chief of Staff", new TypeError("Cannot read properties of undefined (reading 'slug')"))).toBe("Couldn't change Chief of Staff. Try again.");
    expect(failedSentence("Couldn't mark Scout read", new Error("the folder is read-only"))).toBe("Couldn't mark Scout read. The folder is read-only.");
    expect(failedSentence("Couldn't delete it", new TypeError("Failed to fetch"))).toBe("Couldn't delete it. Couldn't reach your computer. Check that OpenBots is running, then try again.");
  });
});
