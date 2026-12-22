import { describe, expect, it } from "vite-plus/test";

import { isScriptJoiner, peerText } from "./envelope.ts";
import { peerDrawnText, peerMarkdown, peerMarkdownCovers, peerTokens } from "./peerMarkdown.ts";

// The safe subset (review round 4): every character is drawn, or is a syntax marker of a construct
// the subset draws. These pin the blocks; bot-ui's PeerMarkdown.test.tsx fuzzes the drawing.
describe("peerMarkdown", () => {
  it("parses the subset: headings, lists keeping their numbers, quotes, fences with their info string, links with their address", () => {
    const blocks = peerMarkdown("# Plan\n\n10. a\n20) b\n\n- x\n  - y\n\n> q\n\n```js meta\ncode\n```\n\n[t](https://a.example)");
    expect(blocks.map((block) => block.kind)).toEqual(["heading", "list", "list", "quote", "code", "paragraph"]);
    expect(blocks[1]).toMatchObject({ ordered: true, items: [{ marker: "10." }, { marker: "20)" }] });
    expect(blocks[4]).toMatchObject({ kind: "code", info: [{ text: "js meta", mark: false }] });
    expect(peerDrawnText(blocks)).toContain("t (https://a.example)");
  });

  it("shows what it doesn't draw as its source: a table, an image, a definition, an entity", () => {
    const text = "| a |\n|---|\n| b | hidden cell |\n\n![i](https://x/p.png)\n\n[n]: https://x \"t\"\n\n&amp;";
    const blocks = peerMarkdown(text);
    expect(blocks.filter((block) => block.kind === "literal").length).toBe(3);
    expect(peerDrawnText(blocks)).toContain("| b | hidden cell |");
    expect(peerDrawnText(blocks)).toContain("&amp;");
  });

  it("keeps marks whole: no syntax inside one", () => {
    const tagged = peerText(`a${Array.from("**bold** [x](y)", (char) => String.fromCodePoint(0xe0000 + char.charCodeAt(0))).join("")}b`).text;
    const blocks = peerMarkdown(tagged);
    expect(blocks).toEqual([{ kind: "paragraph", inlines: [{ kind: "text", text: [{ text: "a", mark: false }, { text: '⟦TAG ×15 "**bold** [x](y)"⟧', mark: true }, { text: "b", mark: false }] }] }]);
  });

  // A group chat's reply is drawn whole, and each of these took time with the square of its length:
  // 1.5 to 6 s at 32,000 characters. At 120,000 that is 20 s or more, and well under one now, so the
  // suite's own limit on a test tells them apart.
  const LONG = 120_000;
  for (const [name, text] of [
    ["bold nothing closes", "**a ".repeat(LONG / 4)],
    ["italics nothing closes", "_a ".repeat(LONG / 3)],
    ["blank lines inside a list item", `- a${"\n".repeat(LONG)}  b`],
    ["a gap in a heading", `# a${" ".repeat(LONG)}b`],
    ["a gap after a <", `a <${" ".repeat(LONG)}b`],
  ] as const) {
    it(`reads a long text in time that grows with its length: ${name}`, () => {
      const clean = peerText(text).text;
      expect(peerMarkdownCovers(clean, peerDrawnText(peerMarkdown(clean)))).toBe(true);
    });
  }

  it("asks whether a joiner is spelling without reading the whole text", () => {
    const text = "\u0645\u06CC\u200C".repeat(LONG / 3);
    let spelling = 0;
    for (let at = 0; at < text.length; at += 1) if (isScriptJoiner(text, at)) spelling += 1;
    expect(spelling).toBe(LONG / 3 - 1);
  });

  it("closes bold and italic at the first closer after each opener", () => {
    const kinds = (text: string) => peerMarkdown(text).flatMap((block) => (block.kind === "paragraph" ? block.inlines.map((node) => node.kind) : [block.kind]));
    expect(kinds("**a** x **b** y **c")).toEqual(["strong", "text", "strong", "text"]);
    expect(kinds("**a _b** c_ d")).toEqual(["strong", "text"]);
    expect(kinds("_a **b_ c** _d_")).toEqual(["em", "text", "em"]);
    expect(kinds("**a\n\nb**")).toEqual(["text", "text"]);
  });

  it("checks order, not just presence", () => {
    expect(peerMarkdownCovers("a b c", "a x b c")).toBe(true);
    expect(peerMarkdownCovers("a b c", "c b a")).toBe(false);
    expect(peerMarkdownCovers("send it", "send")).toBe(false);
    expect(peerTokens("**bold** `x` 10. y")).toEqual(["bold", "x", "10", ".", "y"]);
  });
});
