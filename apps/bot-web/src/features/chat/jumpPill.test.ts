// @vitest-environment jsdom
import { describe, expect, it } from "vite-plus/test";

import { jumpPillCovers } from "./jumpPill";

function setup() {
  document.body.innerHTML = `
    <div id="feed">
      <p id="text">A long reply</p>
      <div data-keep-visible=""><span id="chip">pat@example.com</span></div>
      <button id="connect">Connect</button>
    </div>
    <div id="pill"><button id="jump">New messages</button></div>
    <button id="outside">Elsewhere</button>`;
  const byId = (id: string) => document.getElementById(id)!;
  const pill = byId("pill");
  // The pill: 140×44 at (125, 700).
  pill.getBoundingClientRect = () => ({ left: 125, top: 700, right: 265, bottom: 744, width: 140, height: 44, x: 125, y: 700, toJSON: () => null }) as DOMRect;
  return { pill, feed: byId("feed"), byId };
}

describe("the jump pill", () => {
  it("steps aside from a card's accounts row even when only its top edge overlaps it", () => {
    const { pill, feed, byId } = setup();
    // The chip ends 4px into the pill: only the top row of points lands on it.
    const at = (_x: number, y: number) => (y < 705 ? [byId("chip"), feed] : [byId("text"), feed]);
    expect(jumpPillCovers(pill, feed, at)).toBe(true);
  });

  it("steps aside from a feed control, but not from text, its own button or a control outside the feed", () => {
    const { pill, feed, byId } = setup();
    expect(jumpPillCovers(pill, feed, () => [byId("connect"), feed])).toBe(true);
    expect(jumpPillCovers(pill, feed, () => [byId("text"), feed])).toBe(false);
    expect(jumpPillCovers(pill, feed, () => [byId("jump"), pill])).toBe(false);
    expect(jumpPillCovers(pill, feed, () => [byId("outside")])).toBe(false);
  });
});
