import { describe, expect, it } from "vite-plus/test";

import { markdownBlocks } from "./blocks";

describe("markdownBlocks", () => {
  it("splits at blank lines before a column-0 line, without the blank lines between", () => {
    const text = "# Title\n\nOne paragraph\nstill one.\n\n\n> A quote\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nLast.\n\n";
    expect(markdownBlocks(text)).toEqual(["# Title", "One paragraph\nstill one.", "> A quote", "| a | b |\n| - | - |\n| 1 | 2 |", "Last."]);
  });

  it("keeps every block above the last one as it was when the next paragraph arrives", () => {
    const paragraphs = ["## Plan", "First, the venues.", "- Lisbon\n- Porto", "Then the budget:", "```ts\nconst a = 1;\n\nconst b = 2;\n```", "Done."];
    let previous: ReadonlyArray<string> = [];
    for (let count = 1; count <= paragraphs.length; count += 1) {
      // T3's paragraph streaming: every update ends with the paragraph's blank line.
      const blocks = markdownBlocks(`${paragraphs.slice(0, count).join("\n\n")}\n\n`);
      expect(blocks.slice(0, previous.length)).toEqual(previous);
      previous = blocks;
    }
    expect(previous).toEqual(paragraphs);
  });

  it("keeps a list together across blank lines, with its indented continuations", () => {
    expect(markdownBlocks("- a\n\n- b\n\n  more of b\n\n1. c")).toEqual(["- a\n\n- b\n\n  more of b\n\n1. c"]);
    // A list after a paragraph starts its own block; a list item after a list stays with it.
    expect(markdownBlocks("Found:\n\n- a\n- b\n\nThen:\n\n1. x\n\n2. y")).toEqual(["Found:", "- a\n- b", "Then:", "1. x\n\n2. y"]);
    // A paragraph after a list ends the list.
    expect(markdownBlocks("- a\n- b\n\nAfter")).toEqual(["- a\n- b", "After"]);
    expect(markdownBlocks("Para\n\n    indented code\n\n    more code")).toEqual(["Para\n\n    indented code\n\n    more code"]);
  });

  it("never splits inside a fence, closed or still open", () => {
    expect(markdownBlocks("```ts\na\n\nb\n```\n\nAfter")).toEqual(["```ts\na\n\nb\n```", "After"]);
    expect(markdownBlocks("~~~\na\n\n```\nb\n~~~\n\nAfter")).toEqual(["~~~\na\n\n```\nb\n~~~", "After"]);
    // Still open: the rest of the text is code, blank lines included.
    expect(markdownBlocks("Before\n\n````\na\n\n```\n\nstill code\n\n")).toEqual(["Before", "````\na\n\n```\n\nstill code\n\n"]);
    // A backtick in a backtick fence's info string makes it inline code, not a fence (still fence-like: merged).
    expect(markdownBlocks("A\n\n```a`b\n\nNext")).toEqual(["A", "```a`b\n\nNext"]);
  });

  it("merges from raw HTML, a directive or a nested fence to the end", () => {
    expect(markdownBlocks("A\n\nB <b>bold\n\nC\n\nD\n\n")).toEqual(["A", "B <b>bold\n\nC\n\nD\n\n"]);
    expect(markdownBlocks("A\n\n<https://example.com>\n\nC")).toEqual(["A", "<https://example.com>\n\nC"]);
    expect(markdownBlocks("A\n\n:::note\n\ninside\n\n:::\n\nC")).toEqual(["A", ":::note\n\ninside\n\n:::\n\nC"]);
    expect(markdownBlocks("A\n\n> ```\n> code\n\nB\n\nC")).toEqual(["A", "> ```\n> code\n\nB\n\nC"]);
    expect(markdownBlocks("A\n\n- item\n  ```\n  code\n\nB\n```\n\nC")).toEqual(["A", "- item\n  ```\n  code\n\nB\n```\n\nC"]);
  });

  it("merges from the first possible reference once a definition exists", () => {
    expect(markdownBlocks("A\n\nSee [docs].\n\nB\n\n[docs]: https://example.com")).toEqual(["A", "See [docs].\n\nB\n\n[docs]: https://example.com"]);
    expect(markdownBlocks("A\n\nNote[^1]\n\nB\n\n[^1]: The note.")).toEqual(["A", "Note[^1]\n\nB\n\n[^1]: The note."]);
    // Brackets without a definition split as usual.
    expect(markdownBlocks("A\n\nSee [docs](https://example.com).\n\nB")).toEqual(["A", "See [docs](https://example.com).", "B"]);
  });

  it("keeps CRLF, BOM and blank texts whole", () => {
    expect(markdownBlocks("A\r\n\r\nB")).toEqual(["A\r\n\r\nB"]);
    expect(markdownBlocks("\uFEFFA\n\nB")).toEqual(["\uFEFFA\n\nB"]);
    expect(markdownBlocks("")).toEqual([""]);
    expect(markdownBlocks("\n\n")).toEqual(["\n\n"]);
    expect(markdownBlocks("\n\nA")).toEqual(["\n\nA"]);
  });
});
