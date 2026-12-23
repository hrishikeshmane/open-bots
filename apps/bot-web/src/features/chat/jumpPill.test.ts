// @vitest-environment jsdom
import { describe, expect, it, vi } from "vite-plus/test";

import { jumpPillCovers } from "./jumpPill";

function setup() {
  document.body.innerHTML = `
    <div id="feed">
      <p id="text">A long reply</p>
      <div data-keep-visible=""><span id="chip">pat@example.com</span></div>
      <button id="connect">Connect</button>
    </div>
    <div id="pill"><button id="jump">New messages</button></div>
    <div data-composer-box=""><p id="card">Where should I start?</p></div>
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

  it("steps aside from a card docked in the composer (a very short screen has no room for both)", () => {
    const { pill, feed, byId } = setup();
    // The card starts 7px above the pill's bottom edge.
    const at = (_x: number, y: number) => (y > 737 ? [byId("card"), byId("text"), feed] : [byId("text"), feed]);
    expect(jumpPillCovers(pill, feed, at)).toBe(true);
  });

  it("is judged where it comes to rest, not 8px lower where it starts to rise", () => {
    const { pill, feed, byId } = setup();
    // The card starts 4px under the resting pill: only the pill as it starts to rise reaches it.
    const at = (_x: number, y: number) => (y > 740 ? [byId("card"), feed] : [byId("text"), feed]);
    expect(jumpPillCovers(pill, feed, at)).toBe(true);
    const computed = vi.spyOn(window, "getComputedStyle").mockReturnValue({ translate: "0px 8px" } as CSSStyleDeclaration);
    expect(jumpPillCovers(pill, feed, at)).toBe(false);
    computed.mockRestore();
  });
});
