/** ↑/↓ through what you sent (T3's prompt history) and Markdown list continuation in the field. */
import { describe, expect, it } from "vite-plus/test";

import { listContinuationForEnter, listIndentForTab, listOutdentForTab } from "./composerListContinuation";
import { buildComposerPromptHistoryEntries, stepComposerPromptHistory, type ComposerPromptHistoryPosition } from "./composerPromptHistory";

describe("prompt history", () => {
  const entries = buildComposerPromptHistoryEntries(["first", "  ", "second", "second", "> quoted\n\nthird"], (text) => text.replace(/^> .*\n\n/u, ""));
  const walk = (direction: "backward" | "forward", position: ComposerPromptHistoryPosition | null, currentPrompt: string) => stepComposerPromptHistory({ direction, entries, position, currentPrompt });

  it("walks back from the newest message, one older per ↑, without repeats or blanks", () => {
    const newest = walk("backward", null, "");
    expect(newest?.prompt).toBe("third");
    const older = walk("backward", newest!.position, "third");
    expect(older?.prompt).toBe("second");
    const oldest = walk("backward", older!.position, "second");
    expect(oldest?.prompt).toBe("first");
    expect(walk("backward", oldest!.position, "first")).toBeNull();
  });

  it("walks forward with ↓ and empties the field past the newest", () => {
    const at = walk("backward", walk("backward", null, "")!.position, "third")!;
    expect(walk("forward", at.position, "second")?.prompt).toBe("third");
    expect(walk("forward", walk("forward", at.position, "second")!.position, "third")).toEqual({ position: null, prompt: "" });
  });

  it("leaves a draft you typed alone, and an edited recall too", () => {
    expect(walk("backward", null, "my draft")).toBeNull();
    const recalled = walk("backward", null, "")!;
    expect(walk("backward", recalled.position, "third, edited")).toBeNull();
  });
});

describe("list continuation", () => {
  const apply = (value: string, edit: { start: number; end: number; replacement: string } | null) => (edit === null ? null : value.slice(0, edit.start) + edit.replacement + value.slice(edit.end));

  it("starts the next item, counting numbers on and renumbering the ones below", () => {
    expect(apply("- milk", listContinuationForEnter("- milk", 6))).toBe("- milk\n- ");
    expect(apply("1. a\n2. b", listContinuationForEnter("1. a\n2. b", 4))).toBe("1. a\n2. \n3. b");
    expect(apply("- [x] done", listContinuationForEnter("- [x] done", 10))).toBe("- [x] done\n- [ ] ");
  });

  it("ends the list from an empty item, and does nothing outside a list", () => {
    expect(apply("- milk\n- ", listContinuationForEnter("- milk\n- ", 9))).toBe("- milk\n");
    expect(listContinuationForEnter("plain text", 10)).toBeNull();
  });

  it("indents an item under the one above with ⇥ and back with ⇧⇥", () => {
    const value = "- a\n- b";
    const indented = apply(value, listIndentForTab(value, value.length, value.length))!;
    expect(indented).toBe("- a\n  - b");
    expect(apply(indented, listOutdentForTab(indented, indented.length, indented.length))).toBe(value);
  });
});
