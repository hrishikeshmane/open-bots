import { describe, expect, it } from "vite-plus/test";

import { isClosedCodeFence } from "./MarkdownCodeBlock.logic";

type FenceNode = Parameters<typeof isClosedCodeFence>[0];

/** A `pre` node spanning text[start, end), as the parser positions it. */
const pre = (start: number, end: number) =>
  ({ type: "element", tagName: "pre", properties: {}, children: [], position: { start: { line: 1, column: 1, offset: start }, end: { line: 1, column: 1, offset: end } } }) as unknown as FenceNode;

describe("isClosedCodeFence", () => {
  it("recognizes a closed fence with CR-only line endings (T3 #44072)", () => {
    const text = "```js\rconst a = 1;\r```";
    expect(isClosedCodeFence(pre(0, text.length), text, "const a = 1;")).toBe(true);
  });

  it("does not take the next outer fence for a quoted block's closer (T3 #49271)", () => {
    const quoted = ["> ```mermaid", "> graph TD", ">   A --> B"];
    const code = "graph TD\n  A --> B";
    const open = (text: string) => isClosedCodeFence(pre(2, text.length), text, code);
    expect(open([...quoted, "```"].join("\n"))).toBe(false);
    expect(open([...quoted, "```text"].join("\n"))).toBe(false);
    expect(open([...quoted, "> ```"].join("\n"))).toBe(true);
  });

  it("still calls a fence cut off mid-stream open", () => {
    const text = "```js\nconst a = 1;";
    expect(isClosedCodeFence(pre(0, text.length), text, "const a = 1;")).toBe(false);
  });
});
