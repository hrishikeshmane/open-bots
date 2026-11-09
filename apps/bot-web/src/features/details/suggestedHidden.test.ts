// @vitest-environment jsdom
/** Suggested's Hide: per Bot, kept in this browser across page loads. */
import { describe, expect, it, vi } from "vite-plus/test";

describe("Suggested's Hide", () => {
  it("hides one Bot's card only, and a fresh page load still has it hidden", async () => {
    window.localStorage.clear();
    const first = await import("./suggestedHidden");
    first.hideSuggestions("scout");
    expect(JSON.parse(window.localStorage.getItem("openbots:suggested-hidden") ?? "[]")).toEqual(["scout"]);
    vi.resetModules();
    const reloaded = await import("./suggestedHidden");
    reloaded.hideSuggestions("inbox");
    expect(new Set(JSON.parse(window.localStorage.getItem("openbots:suggested-hidden") ?? "[]"))).toEqual(new Set(["scout", "inbox"]));
  });
});
