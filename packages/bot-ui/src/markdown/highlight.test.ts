import { toHtml } from "hast-util-to-html";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import type { DiffsHighlighter } from "@pierre/diffs";

import { HighlightedCode, MarkdownCodeBlock } from "./MarkdownCodeBlock";
import {
  createIncrementalHighlightedDocument,
  getSyntaxHighlighterPromise,
  highlightCodeToHast,
  resolveDiffThemeName,
} from "./highlight";

const SNIPPET = [
  "/* a multi",
  "   line comment */",
  "interface Bot { readonly name: string; count: number }",
  "const greeting = `hello ${1 + 2}`;",
  "export function greet(bot: Bot): string {",
  '  return bot.name + " says " + greeting;',
  "}",
  "",
].join("\n");

const THEMES = [resolveDiffThemeName("light"), resolveDiffThemeName("dark")] as const;

const TOKEN_COLOR = /<span[^>]*style="[^"]*color:(#[0-9a-f]{6,8})/gi;
const tokenColors = (html: string) =>
  new Set([...html.matchAll(TOKEN_COLOR)].map((match) => match[1]!.toLowerCase()));

type Root = ReturnType<typeof highlightCodeToHast>;
const codeLines = (root: Root) => {
  const pre = root.children[0];
  const code = pre?.type === "element" ? pre.children[0] : undefined;
  return code?.type === "element" ? code.children.filter((node) => node.type === "element") : [];
};

describe("syntax highlighting", () => {
  let highlighter: DiffsHighlighter;
  beforeAll(async () => {
    highlighter = await getSyntaxHighlighterPromise("typescript");
    // A fence asks for its language as written.
    await getSyntaxHighlighterPromise("ts");
  });

  it("colors a TypeScript snippet with distinct light and dark palettes", () => {
    const [light, dark] = THEMES.map((theme) =>
      toHtml(highlightCodeToHast(highlighter, SNIPPET, "typescript", theme)),
    );
    for (const html of [light!, dark!]) {
      expect(html).toMatch(/^<pre class="diffs"/);
      expect(html).toContain("interface");
      // Keywords, strings, comments and identifiers get colors of their own.
      expect(tokenColors(html).size).toBeGreaterThanOrEqual(4);
    }
    expect(light).not.toBe(dark);
  });

  it("highlights a block growing line by line the same as a one-shot highlight", () => {
    const lines = SNIPPET.split("\n");
    for (const theme of THEMES) {
      const highlight = createIncrementalHighlightedDocument(highlighter, "typescript", theme);
      for (let count = 1; count <= lines.length; count++) {
        // Each line arrives in two chunks: a partial line, then the rest and its newline.
        const line = `${lines.slice(0, count).join("\n")}${count < lines.length ? "\n" : ""}`;
        const partial = line.slice(0, line.length - Math.ceil((lines[count - 1]!.length + 1) / 2));
        for (const text of [partial, line]) {
          const oneShot = highlighter.codeToHtml(text, { lang: "typescript", theme });
          const root = highlight(text);
          expect(toHtml(root), `${theme}: ${JSON.stringify(text)}`).toBe(oneShot);
          expect(oneShot).toBe(toHtml(highlightCodeToHast(highlighter, text, "typescript", theme)));
        }
      }
      // Completed lines keep their node identity as more arrives, so their DOM stays mounted.
      const before = codeLines(highlight(SNIPPET));
      const after = codeLines(highlight(`${SNIPPET}const more = 1;\n`));
      expect(after[0]).toBe(before[0]);
      expect(after[4]).toBe(before[4]);
      expect(tokenColors(toHtml(highlight(SNIPPET))).size).toBeGreaterThanOrEqual(4);
      highlight.dispose();
    }
  });

  it("renders a streaming code block colored once the highlighter is loaded", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownCodeBlock, {
        code: SNIPPET,
        language: "ts",
        fenceTitle: null,
        theme: "dark",
        isStreaming: true,
        children: createElement(HighlightedCode, { code: SNIPPET, language: "ts", themeName: resolveDiffThemeName("dark"), streaming: true }),
      }),
    );
    expect(html).toContain('data-language="ts"');
    expect(html).toContain('class="diffs"');
    expect(tokenColors(html).size).toBeGreaterThanOrEqual(4);
  });
});
