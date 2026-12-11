// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vite-plus/test";

import { dismissFirstRunBringIn, firstRunBringInAnswered, firstRunImportSummary, keepFirstRunImport, summaryFromMarkdown } from "./firstRunImport";

afterEach(() => window.localStorage.clear());

describe("the first run's bring-in seam", () => {
  it("turns the import's message into a bubble: its sentence, then its list, without the closing line", () => {
    expect(summaryFromMarkdown("Here's what came over from Claude Code and Codex:\n\n- 2 new Bots: Reviewer and Planner\n- 4 memories about you, in my memory\n\nAsk me about any of it.")).toEqual({
      title: "Here's what came over from Claude Code and Codex:",
      bullets: ["2 new Bots: Reviewer and Planner", "4 memories about you, in my memory"],
    });
    expect(summaryFromMarkdown("I looked in Codex and found nothing new to bring in.")).toEqual({ title: "I looked in Codex and found nothing new to bring in.", bullets: [] });
    expect(summaryFromMarkdown("Here's what came over from Codex:\n\n- 1 skill, listed only\n\nSome of it didn't come over: A note couldn't be written.\n\nAsk me about any of it.").bullets).toEqual(["1 skill, listed only", "Some of it didn't come over: A note couldn't be written."]);
  });

  it("keeps the answer per Bot in this browser: Not now, or what came over (shown again after a reload)", async () => {
    expect(firstRunBringInAnswered("openbot")).toBe(false);
    expect(await firstRunImportSummary({ botSlug: "openbot" })).toBeNull();
    dismissFirstRunBringIn("openbot");
    expect(firstRunBringInAnswered("openbot")).toBe(true);
    expect(firstRunBringInAnswered("other")).toBe(false);
    const kept = keepFirstRunImport("other", "Here's what came over from Codex:\n\n- 1 new Bot: Planner\n\nAsk me about any of it.");
    expect(await firstRunImportSummary({ botSlug: "other" })).toEqual(kept);
    expect(firstRunBringInAnswered("other")).toBe(true);
    expect(await firstRunImportSummary({ botSlug: "openbot" })).toBeNull();
  });

  it("reads damaged storage as nothing kept", async () => {
    window.localStorage.setItem("openbots:first-run-bring-in:v1", "{not json");
    expect(firstRunBringInAnswered("openbot")).toBe(false);
    window.localStorage.setItem("openbots:first-run-bring-in:v1", JSON.stringify({ openbot: { summary: { title: 3 } } }));
    expect(await firstRunImportSummary({ botSlug: "openbot" })).toBeNull();
  });
});
