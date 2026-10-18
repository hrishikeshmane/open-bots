// @vitest-environment jsdom
import { describe, expect, it } from "vite-plus/test";

import { findInFeed } from "./domFind";

function feed(html: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.replaceChildren(root);
  return root;
}

describe("find in the chat's DOM", () => {
  it("finds the query in messages only, oldest first, across bold and plain parts, never in buttons or headers", () => {
    const root = feed(`
      <div data-row-key="user:1"><div data-find-text="">Plan the Zephyr budget<button>Show more</button></div></div>
      <div data-row-key="bot:2">
        <span>Zephyr Bot · 9:30</span>
        <div class="contents" data-find-text=""><p>The <strong>zeph</strong>yr budget is due.</p><pre>zephyr <button>Copy zephyr</button></pre></div>
      </div>
      <div data-row-key="chip:3">Created routine zephyr</div>
    `);
    const found = findInFeed(root, "zephyr");
    expect(found.map((match) => [match.rowKey, match.occurrence, match.range.toString()])).toEqual([
      ["user:1", 0, "Zephyr"],
      ["bot:2", 0, "zephyr"],
      ["bot:2", 1, "zephyr"],
    ]);
    // "show more" is the bubble's button, not its text.
    expect(findInFeed(root, "show more")).toEqual([]);
  });

  it("never matches across two paragraphs, and finds nothing for an empty query", () => {
    const root = feed(`<div data-row-key="bot:1"><div data-find-text=""><p>end of one</p><p>two starts</p></div></div>`);
    expect(findInFeed(root, "one two")).toEqual([]);
    expect(findInFeed(root, "one")).toHaveLength(1);
    expect(findInFeed(root, "  ")).toEqual([]);
  });
});
