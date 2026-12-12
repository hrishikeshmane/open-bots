// @vitest-environment jsdom
/** bot-ui BotMarkdown in a document (bot-ui has no jsdom): what a double-click and a shown image do (T3 #26639, #19923, #26308), and when a table is too wide for its bubble (H5). */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { BotMarkdown, WIDE_TABLE_ATTRIBUTE } from "@open-bots/bot-ui/markdown/BotMarkdown";

import { WIDE_TABLE_BUBBLE } from "./MessageRows";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});
const mount = (text: string) => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<BotMarkdown text={text} />));
  return host;
};

describe("inline code", () => {
  it("a double-click selects the whole pill, not one word of it", () => {
    const view = mount("Run `migration-gate.check` first.");
    const code = view.querySelector("code")!;
    act(() => {
      code.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(window.getSelection()?.toString()).toBe("migration-gate.check");
  });
});

describe("a remote image, once asked for", () => {
  it("decodes asynchronously on its own layer", () => {
    const view = mount("![chart](https://example.com/chart.png)");
    act(() => view.querySelector<HTMLButtonElement>("[data-testid=markdown-image-gate]")!.click());
    const image = view.querySelector("img")!;
    expect(image.getAttribute("decoding")).toBe("async");
    expect(image.classList.contains("transform-gpu")).toBe(true);
  });
});

describe("a table too wide for its bubble", () => {
  const TABLE = "| Venue | Seats | Price | Notes |\n| --- | --- | --- | --- |\n| Porto Riverside Lofts | 35 | $15.2k | Needs a second room for breakouts |";
  // jsdom lays nothing out: the table's own scroll lane reports the widths a 390 phone measured
  // (on HTMLElement, over jsdom's Element getters, so deleting them restores jsdom's).
  const lane = (scrollWidth: number, clientWidth: number) => {
    const prototype = HTMLElement.prototype;
    const isLane = (element: HTMLElement) => element.dataset.slot === "scroll-area-viewport";
    Object.defineProperty(prototype, "scrollWidth", { configurable: true, get(this: HTMLElement) { return isLane(this) ? scrollWidth : 0; } });
    Object.defineProperty(prototype, "clientWidth", { configurable: true, get(this: HTMLElement) { return isLane(this) ? clientWidth : 0; } });
    return () => {
      delete (prototype as { scrollWidth?: number }).scrollWidth;
      delete (prototype as { clientWidth?: number }).clientWidth;
    };
  };

  it("is marked when its narrowest layout is wider than its lane, so a phone's bubble takes the column", () => {
    const restore = lane(298, 287);
    try {
      const table = mount(TABLE).querySelector("table")!;
      expect(table.hasAttribute(WIDE_TABLE_ATTRIBUTE)).toBe(true);
      // The bubble's rule names the same mark.
      expect(WIDE_TABLE_BUBBLE).toContain(`[${WIDE_TABLE_ATTRIBUTE}]`);
    } finally {
      restore();
    }
  });

  it("is not marked when it fits (a narrow table keeps its bubble)", () => {
    const restore = lane(287, 287);
    try {
      expect(mount(TABLE).querySelector("table")!.hasAttribute(WIDE_TABLE_ATTRIBUTE)).toBe(false);
    } finally {
      restore();
    }
  });
});
