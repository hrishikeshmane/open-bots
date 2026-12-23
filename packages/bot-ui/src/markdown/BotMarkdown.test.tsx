import { shouldPreserveAssistantLineBreaks } from "@open-bots/t3-adapter/shared/assistantInsights";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { BOT_MARKDOWN_REMARK_PLUGINS, BOT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS, BotMarkdown, BotMarkdownDocument } from "./BotMarkdown";

// Through T3's real remark/rehype pipeline: the checklist and code-block
// helpers depend on the tree shape it produces and on sanitizing keeping it.
const render = (text: string, streaming = false, softBreaks = true) =>
  renderToStaticMarkup(<BotMarkdown softBreaks={softBreaks} streaming={streaming} text={text} />);
const breaks = (html: string) => html.match(/<br\/>/g)?.length ?? 0;
/** How Claude writes lines: a count, an address, a poem, a list item that runs on, quoted lines. */
const SOFT_BREAK_SAMPLE =
  "Counting:\n1\n2\n3\n\nSend it to:\nLilet Park\n12 Rua Augusta\nLisbon\n\nRoses are red,\nviolets are blue.\n\n- first item\n  runs on here\n- second\n\n> quoted line\n> another one\n\nAfter **bold**\n`code` and a [link](https://example.com)\nlast";

describe("BotMarkdown pipeline", () => {
  it("turns ✓ items and GFM task items into checklist rows", () => {
    const html = render(
      // A different bullet starts a second list.
      "- ✓ **Calendar** — resolved\n- ✔ **Inbox** — drafted\n\n* [x] shipped\n* [ ] later\n",
    );
    expect(html.match(/data-checklist=""/g)).toHaveLength(2);
    expect(html.match(/data-checklist-item="done"/g)).toHaveLength(3);
    expect(html.match(/data-checklist-item="open"/g)).toHaveLength(1);
    expect(html).not.toMatch(/[✓✔]|<input/);
  });

  it("a table's columns run the way its header row reads, whatever most of its cells are in", () => {
    const table = (head: string) => /<table[^>]*>/.exec(render(`${head}\n| --- | --- |\n| Gmail inbox triage | https://mail.example.com |\n| Slack weekly digest | Sam Park, Lilet Park |\n`))?.[0];
    expect(table("| שם | קישור |")).toContain('dir="rtl"');
    expect(table("| Name | Link |")).toContain('dir="ltr"');
    // An empty header leaves it to the words, as before.
    expect(table("| | |")).toContain('dir="ltr"');
  });

  it("renders fences as code blocks and keeps inline code inline", () => {
    const html = render("Run `npm test`:\n\n```sh\nnpm test\n```\n");
    expect(html.match(/data-testid="code-block"/g)).toHaveLength(1);
    expect(html).toContain('data-language="sh"');
    expect(html).toContain("<code");
  });

  it("parses a streaming fence (incremental plugin) like a finished one", () => {
    const text = "```ts\nconst a = 1;\n```\n\nAfter the block\n\n```py\nprint(1)";
    const streamed = render(text, true);
    expect(streamed).toContain('data-language="ts"');
    expect(streamed).toContain('data-language="py"');
    expect(streamed).toContain("After the block");
  });

  it("keeps a reply's single line breaks, as chat apps do (RC-13), and nothing else changes", () => {
    // Claude's "1\n2\n…", an address, a poem: each line its own.
    expect(breaks(render("1\n2\n3"))).toBe(2);
    expect(breaks(render("Lilet Park\n12 Rua Augusta\nLisbon\n\nThanks!"))).toBe(2);
    expect(breaks(render("Roses are red,\nviolets are blue."))).toBe(1);
    // Lists, tables, code and headings are blocks, not soft breaks.
    expect(breaks(render("- a\n- b\n\n1. one\n2. two"))).toBe(0);
    expect(breaks(render("| a | b |\n| - | - |\n| 1 | 2 |"))).toBe(0);
    expect(breaks(render("```\nline one\nline two\n```"))).toBe(0);
    expect(breaks(render("# Title\nText under it"))).toBe(0);
    // CommonMark when asked: a single newline is a space.
    expect(breaks(render("1\n2\n3", false, false))).toBe(0);
  });
});

describe("BotMarkdown blocks", () => {
  // Rendered block by block (blocks.ts) must be the same document as rendered whole, for every
  // text a stream passes through: each sample and every prefix of it, line by line.
  const SAMPLES = [
    // The fake agent's `/script markdown` reply.
    "## Offsite options\n\nI compared three venues against the budget and the team's calendars.\n\n- **Lisbon**: fits 40, $18.4k, free Nov 12–14\n- **Porto**: fits 35, $15.2k, free Nov 19–21\n- **Remote**: no venue cost, two half-days\n\n| Venue | Capacity | Price | Dates |\n| --- | --- | --- | --- |\n| Lisbon | 40 | $18.4k | Nov 12–14 |\n| Porto | 35 | $15.2k | Nov 19–21 |\n\nThe budget check I ran:\n\n```ts\nconst budget = 20_000;\nconst quotes = { lisbon: 18_400, porto: 15_200 };\nconst fits = Object.entries(quotes).filter(([, price]) => price <= budget);\n```\n\nBoth fit. I'd pick **Lisbon** for the dates; Porto is the backup.",
    "- a\n\n- b\n\n  continued b\n\n  - nested\n\n    deeper\n\n1. one\n2. two\n\n3. three\n\nAfter the lists.\n\n* other bullet\n+ plus bullet\n\nEnd",
    "- ✓ **Calendar** — resolved\n- ✔ **Inbox** — drafted\n\n* [x] shipped\n* [ ] later\n\nDone.",
    "Here is what I found:\n\n- a\n- b\n\nAnd then:\n\n1. x\n2. y\n\n- c\n\n\n- d\n\nText\n- e\n\n# Heading\n\n2. starts at two\n\n- f\n# Interrupted\n\n- g\n\nEnd",
    "Para one\nline two  \nhard break\n\n    indented code\n\n    more\n\nText after\n===\n\nAnother\n---\n\n***\n\n- - -\n\n> quote\n> more\n\n> second quote\n\n> [!NOTE]\n> An alert\n\nLast",
    "```\nunclosed fence\n\nwith blank\n\nlines",
    "Text\n```js\nnot after a blank\n```\nmore\n\n~~~ py\ncode ``` inside\n~~~\n\n```a`b\n\nNext",
    "A\n\nB <b>bold opens\n\nstill bold?\n\nC",
    "Link <https://example.com> and `Array<string>`\n\nnext para",
    "See [docs] and [the guide][guide] and a note[^1].\n\nMiddle\n\n[docs]: https://example.com/docs\n[guide]: https://example.com/guide \"Guide\"\n\n[^1]: The footnote.\n\nAfter",
    "Intro\n\n:::note\n\ninside the directive\n\n:::\n\nAfter",
    "Intro\n\n- item\n  ```\n  code\n\nB\n```\n\nC",
    // Whitespace-only lines at the end of indented code: four columns or more are code lines.
    "Intro\n\n    code a\n    code b\n    \n      \n  \n\nAfter\n\n    tabbed\n\t\n \t \n\nEnd",
    "★ Insight ─────\nline one\nline two\n\nNext paragraph\nwith a break",
    "# H1\n## H2\n\nemphasis *a* and **b** and `code` and ~~strike~~ www.example.com\n\n1) paren list\n2) two\n\nText\n\n\n\nAfter many blanks\n\n\t tab-indented\n\nEnd",
    "![chart](https://example.com/c.png)\n\nThe image above.\n\nA [link](https://example.com) here.",
    // A table (T3's scroll lane and copy menu), a fold, an alert, formulas and a diagram.
    "| a | b |\n| - | - |\n| 1 | 2 |\n\n<details>\n<summary>More</summary>\n\nHidden text\n\n</details>\n\nAfter",
    "> [!WARNING]\n> Mind the gap\n\nInline $$a^2$$ and $5 to $10\n\n$$\nx = 1\n\ny = 2\n$$\n\n```mermaid\ngraph TD\n  A --> B\n```\n\nEnd",
  ];
  // Base UI hoists one stylesheet per render and numbers its ids per render.
  const unstyled = (html: string) => html.replace(/<style[^>]*>[\s\S]*?<\/style>/g, "").replace(/ (?:data-)?id="base-ui-[^"]*"/g, "");
  const inner = (html: string) => /^<div[^>]*>([\s\S]*)<\/div>$/.exec(unstyled(html))?.[1] ?? unstyled(html);
  // Whitespace between top-level elements differs (the whole document puts a newline between blocks).
  const normal = (html: string) => unstyled(html).replace(/>\n+</g, "><").trim();
  const whole = (text: string, softBreaks: boolean) =>
    renderToStaticMarkup(
      <BotMarkdownDocument remarkPlugins={softBreaks || shouldPreserveAssistantLineBreaks(text) ? BOT_MARKDOWN_REMARK_PLUGINS_WITH_BREAKS : BOT_MARKDOWN_REMARK_PLUGINS} text={text} />,
    );

  // Soft breaks (replies, the default) and CommonMark both.
  it.each([true, false])("renders every streamed prefix of every sample like the whole document (soft breaks: %s)", (softBreaks) => {
    let compared = 0;
    for (const sample of [...SAMPLES, SOFT_BREAK_SAMPLE]) {
      const lines = sample.split("\n");
      for (let end = 1; end <= lines.length; end += 1) {
        const prefix = lines.slice(0, end).join("\n");
        expect(normal(inner(render(prefix, false, softBreaks))), prefix).toBe(normal(whole(prefix, softBreaks)));
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(150);
  });
});

describe("BotMarkdown remote images", () => {
  it("never fetches an agent-chosen image until you ask", () => {
    const html = render("Here is the chart:\n\n![chart](https://evil.example/pixel.png?d=secret)\n");
    expect(html).not.toMatch(/<img/);
    expect(html).toContain("Load image from evil.example");
    expect(html).toContain('data-testid="markdown-image-gate"');
  });
});

describe("BotMarkdown links", () => {
  it("opens web and mail links in a new tab, and leaves a path (a Bot's out/ file) as text", () => {
    const html = render("[site](https://example.com) [mail](mailto:a@example.com) [report](out/q3.pdf) [up](../secret) [root](/bots/x) [top](#here)");
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('<a href="mailto:a@example.com" target="_blank"');
    expect(html).toContain('<span class="text-strong underline decoration-border decoration-dotted underline-offset-2" data-local-link="out/q3.pdf" title="out/q3.pdf">report</span>');
    expect(html).not.toMatch(/href="(?:out|\.\.|\/bots)/);
    expect(html).toContain('href="#here"');
  });
});

describe("BotMarkdown tables (T3 #26449)", () => {
  it("fit the lane: full width, word-boundary wrap, cells capped at 24rem; only wider content scrolls", () => {
    const html = render("| Venue | Notes |\n| --- | --- |\n| Palácio Chiado | A long note about the terrace, the capacity for eight people and the November rates |\n");
    const table = /<table[^>]*class="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(table.split(" ")).toEqual(expect.arrayContaining(["w-full", "[overflow-wrap:normal]", "[word-break:normal]"]));
    expect(table).not.toMatch(/\bw-max\b|min-w-full/);
    for (const cell of html.match(/<t[hd][^>]*class="[^"]*"/g) ?? []) expect(cell).toMatch(/max-w-\[24rem\].*\[overflow-wrap:break-word\]/);
    // T3's MarkdownTable: the table scrolls in its own lane, its copy menu sits under it.
    expect(html).toMatch(/<div class="chat-markdown-table-container">[\s\S]*data-slot="scroll-area-viewport"[\s\S]*<table/);
    expect(html).toMatch(/aria-label="Copy table"[^>]*aria-haspopup="menu"|aria-haspopup="menu"[^>]*aria-label="Copy table"/);
  });
});

describe("BotMarkdown direction (T3 #22777)", () => {
  it("gives each block the direction of most of its words, and isolates inline code", () => {
    const html = render("StrictMode: يعيد الـ render مرتين في التطوير\n\nPlain English after it.\n\n- أولا\n- ثانيا\n\nاستخدم `useEffect` هنا\n\n```ts\n// احسب المجموع\n```\n");
    const blocks = [...html.matchAll(/<(p|ul|div)\b([^>]*)>/g)].map((match) => [match[1], /dir="(\w+)"/.exec(match[2]!)?.[1] ?? null]);
    expect(blocks.filter(([tag]) => tag !== "div")).toEqual([["p", "rtl"], ["p", "ltr"], ["ul", "rtl"], ["p", "rtl"]]);
    // Lines inside a list follow it; no element guesses with dir="auto" any more.
    expect(html).not.toContain('dir="auto"');
    expect(html).toMatch(/<code[^>]*dir="ltr"[^>]*>useEffect<\/code>/);
    // A code block keeps its own left-to-right frame (T3's MarkdownCodeBlockFrame).
    expect(html).toMatch(/<div dir="ltr"[^>]*data-testid="code-block"/);
  });

  it("leaves a block without letters to its surroundings", () => {
    expect(render("42 — 7 ✓")).not.toMatch(/<p[^>]*dir=/);
  });
});

describe("BotMarkdown quotes (T3 #24036)", () => {
  it("keep the text's colour with a 35% rule", () => {
    const quote = /<blockquote[^>]*class="([^"]*)"/.exec(render("> Keep receipts by month."))?.[1] ?? "";
    expect(quote).toContain("border-[color-mix(in_srgb,currentColor_35%,transparent)]");
    expect(quote).not.toContain("text-muted-foreground");
  });
});

describe("BotMarkdown link labels (T3 #26449)", () => {
  it("let a long word break after any letter and keep a short one whole", () => {
    const html = render("See https://example.com/booking-link and [#9514](https://example.com/9514).");
    expect(html).toContain("h<wbr/>t<wbr/>t<wbr/>p<wbr/>s");
    expect(html).toContain(">#9514</a>");
  });
});
