import { describe, expect, it } from "vite-plus/test";

import { peerText } from "./envelope.ts";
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

  it("checks order, not just presence", () => {
    expect(peerMarkdownCovers("a b c", "a x b c")).toBe(true);
    expect(peerMarkdownCovers("a b c", "c b a")).toBe(false);
    expect(peerMarkdownCovers("send it", "send")).toBe(false);
    expect(peerTokens("**bold** `x` 10. y")).toEqual(["bold", "x", "10", ".", "y"]);
  });
});
