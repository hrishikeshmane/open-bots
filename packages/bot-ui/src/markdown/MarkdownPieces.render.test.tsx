// @vitest-environment jsdom
/** A Bot's reply in a document: T3's markdown pieces as the owner uses them (tables, folds, alerts, formulas, diagrams, code). */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { BotMarkdown } from "./BotMarkdown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let host: HTMLElement | null = null;
const copied: Array<string> = [];
beforeEach(() => {
  copied.length = 0;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => void copied.push(text) },
  });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});
const mount = (text: string, streaming = false) => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<BotMarkdown streaming={streaming} text={text} />));
  return host;
};
// Awaited: React retries a render that suspends (Pele's lazy load) only from an awaited act.
const rerender = (text: string, streaming: boolean) => act(async () => root!.render(<BotMarkdown streaming={streaming} text={text} />));
const button = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find((element) => element.getAttribute("aria-label") === name || element.textContent?.trim() === name);
const press = async (element: HTMLElement | undefined) => {
  expect(element).toBeDefined();
  await act(async () => {
    element!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    element!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    element!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    element!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    element!.click();
  });
};
const settle = () => act(async () => vi.waitFor(() => undefined));
/** Lets React retry what suspended (KaTeX, Pele load lazily) until `check` passes. */
async function until(check: () => void, timeout = 8000) {
  const start = Date.now();
  for (;;) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    try {
      return check();
    } catch (error) {
      if (Date.now() - start > timeout) throw error;
    }
  }
}

describe("a table", () => {
  const TABLE = "| Venue | Price |\n| --- | --- |\n| Lisbon | $18,400 |\n| Porto, North | $15.2k |";

  it("copies as CSV from its Copy table menu, quoting a cell with a comma", async () => {
    mount(TABLE);
    await press(button("Copy table"));
    await press(button("Copy as CSV"));
    await vi.waitFor(() => expect(copied).toEqual(['Venue,Price\nLisbon,"$18,400"\n"Porto, North",$15.2k']));
  });

  it("copies as Markdown too", async () => {
    mount(TABLE);
    await press(button("Copy table"));
    await press(button("Copy as Markdown"));
    await vi.waitFor(() => expect(copied[0]).toMatch(/^\| Venue \| Price \|\n\| -+ \| -+ \|\n\| Lisbon \| \$18,400 \|/));
  });
});

describe("a <details> fold", () => {
  it("shows its summary and opens to its content", async () => {
    const view = mount("<details>\n<summary>The raw numbers</summary>\n\nQ3 was 41 deals.\n\n</details>\n\nAfter it.");
    expect(view.textContent).toContain("The raw numbers");
    expect(view.textContent).not.toContain("Q3 was 41 deals.");
    await press(button("The raw numbers"));
    expect(view.textContent).toContain("Q3 was 41 deals.");
    expect(view.textContent).toContain("After it.");
  });
});

describe("a GitHub alert", () => {
  it("is a note with its icon and name; a plain quote stays a quote", () => {
    const view = mount("> [!WARNING]\n> The venue holds the dates until Friday.\n\n> Just a quote.");
    const note = view.querySelector('[role="note"]')!;
    expect(note.querySelector("p")?.textContent).toBe("Warning");
    expect(note.querySelector("svg")).not.toBeNull();
    expect(note.textContent).toContain("The venue holds the dates until Friday.");
    expect(view.querySelector("blockquote")?.textContent).toContain("Just a quote.");
  });
});

describe("math", () => {
  it("typesets $$…$$ with KaTeX (loaded on first use) and leaves prices alone", async () => {
    const view = mount("Area: $$\\pi r^2$$ for $5 or $10.\n\n$$\n\\frac{a}{b}\n$$");
    const formulas = () => [...view.querySelectorAll("[data-markdown-math]")];
    // Until KaTeX loads, each formula reads as its TeX; copying one copies its TeX.
    expect(formulas().map((formula) => formula.textContent)).toEqual(["\\[\n\\pi r^2\n\\]", "\\[\n\\frac{a}{b}\n\\]"]);
    expect(formulas()[0]?.getAttribute("data-markdown-copy")).toBe("\\[\n\\pi r^2\n\\]\n\n");
    await until(() => expect(view.querySelectorAll(".katex-display")).toHaveLength(2));
    expect(view.querySelector(".katex-mathml annotation")?.textContent).toBe("\\pi r^2");
    // A single `$` is a price, not math.
    expect(view.textContent).toContain("for $5 or $10.");
  });
});

describe("a Mermaid diagram", () => {
  const FENCE = "```mermaid\ngraph TD\n  A[Ask] --> B[Answer]\n";

  it("stays code while its fence streams, then draws once it closes", async () => {
    const view = mount(`Plan:\n\n${FENCE}`, true);
    expect(view.querySelector("[data-markdown-mermaid]")).toBeNull();
    expect(view.querySelector('[data-testid="code-block"]')?.textContent).toContain("A[Ask] --> B[Answer]");
    expect(button("Show code")).toBeUndefined();
    await rerender(`Plan:\n\n${FENCE}\`\`\`\n`, true);
    await until(() => expect(view.querySelector("[data-markdown-mermaid] svg")).not.toBeNull());
    expect(view.querySelector("[data-markdown-mermaid]")?.getAttribute("data-markdown-copy")).toBe("```mermaid\ngraph TD\n  A[Ask] --> B[Answer]\n```\n\n");
    // The source is one tap away.
    await press(button("Show code"));
    expect(view.querySelector("[data-markdown-mermaid]")).toBeNull();
    expect(view.querySelector('[data-testid="code-block"]')?.textContent).toContain("A[Ask] --> B[Answer]");
  });
});

describe("a code block", () => {
  it("wraps long lines by default, toggles wrapping, and copies its code", async () => {
    const view = mount("```sh title=deploy.sh\nnpm run deploy -- --region eu-west-1\n```");
    const frame = view.querySelector<HTMLElement>('[data-testid="code-block"]')!;
    expect(frame.textContent).toContain("deploy.sh");
    expect(frame.dataset.wrap).toBe("true");
    await press(button("Disable line wrap"));
    expect(frame.dataset.wrap).toBe("false");
    await press(button("Copy code"));
    await vi.waitFor(() => expect(copied).toEqual(["npm run deploy -- --region eu-west-1"]));
    await settle();
  });

  it("leaves its 28px buttons' 44px hit areas whole under a finger (the frame clips: 8px above and beside them)", () => {
    const view = mount("```sh\nnpm test\n```");
    const frame = view.querySelector<HTMLElement>('[data-testid="code-block"]')!;
    expect(frame.className).toContain("overflow-hidden");
    const header = frame.querySelector<HTMLElement>(".chat-markdown-codeblock-header")!;
    expect(header.className.split(" ")).toEqual(expect.arrayContaining(["pointer-coarse:pt-2", "pointer-coarse:pr-2"]));
    for (const name of ["Disable line wrap", "Copy code"]) expect(button(name)!.className.split(" ")).toEqual(expect.arrayContaining(["size-7", "pointer-coarse:after:min-h-11", "pointer-coarse:after:min-w-11"]));
  });
});
