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

describe("bringing the active match into view (qa-2 b-14)", () => {
  const rectOf = (top: number, bottom: number) => ({ top, bottom, height: bottom - top, left: 0, right: 390, width: 390, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  // A phone, 390x844: the header floats over the feed's top 80 px, the find bar sits at 96 to 148,
  // and a question card docked on the composer takes the feed's bottom 576 px.
  function phone(matchTop: number) {
    const scroller = document.createElement("div");
    scroller.style.paddingTop = "80px";
    scroller.style.paddingBottom = "576px";
    scroller.getBoundingClientRect = () => rectOf(0, 844);
    const bar = document.createElement("div");
    bar.dataset.testid = "chat-find";
    bar.getBoundingClientRect = () => rectOf(96, 148);
    const row = document.createElement("div");
    row.dataset.rowKey = "bot:1";
    row.textContent = "I'd pick Lisbon";
    scroller.append(row);
    document.body.replaceChildren(bar, scroller);
    let top = matchTop;
    Object.defineProperty(scroller, "scrollTop", {
      get: () => 1_000,
      set: (value: number) => {
        top -= value - 1_000;
      },
    });
    const match = { range: { startContainer: row.firstChild!, getBoundingClientRect: () => rectOf(top, top + 20) } as unknown as Range, rowKey: "bot:1", occurrence: 0 };
    return { scroller, match, top: () => top };
  }

  it("puts it in the strip a person sees, between the find bar and the docked card, never under either", async () => {
    const { revealMatch, visibleBand } = await import("./domFind");
    const below = phone(2_400);
    expect(visibleBand(below.scroller)).toEqual({ top: 148, bottom: 268 });
    revealMatch(below.scroller, below.match);
    expect(below.top()).toBeGreaterThanOrEqual(148);
    expect(below.top() + 20).toBeLessThanOrEqual(268);
    const above = phone(-600);
    revealMatch(above.scroller, above.match);
    expect(above.top()).toBeGreaterThanOrEqual(148);
    expect(above.top() + 20).toBeLessThanOrEqual(268);
  });

  it("leaves a match already in that strip where it is, and moves one under the dock that the old check took for seen", async () => {
    const { revealMatch } = await import("./domFind");
    const seen = phone(200);
    revealMatch(seen.scroller, seen.match);
    expect(seen.top()).toBe(200);
    // y 281: a third of the way down the whole scroller, which is under the queue tray and the card.
    const hidden = phone(281);
    revealMatch(hidden.scroller, hidden.match);
    expect(hidden.top()).toBeLessThan(268 - 20);
  });
});
