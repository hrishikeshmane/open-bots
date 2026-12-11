import { describe, expect, it } from "vite-plus/test";

import { pageCoords } from "./pageCoords";

const page = { width: 1280, height: 800 };

describe("pageCoords", () => {
  it("maps a box of the page's own shape straight across", () => {
    expect(pageCoords({ left: 100, top: 50, width: 640, height: 400 }, page, { clientX: 420, clientY: 250 })).toEqual({ x: 640, y: 400 });
  });
  it("accounts for the bars when the box letterboxes the page (a phone, a capped height)", () => {
    // 320 tall box, 640 wide page area centred: bars of 160 each side.
    const rect = { left: 0, top: 0, width: 960, height: 400 };
    expect(pageCoords(rect, page, { clientX: 160, clientY: 0 })).toEqual({ x: 0, y: 0 });
    expect(pageCoords(rect, page, { clientX: 800, clientY: 400 })).toEqual({ x: 1280, y: 800 });
    expect(pageCoords(rect, page, { clientX: 100, clientY: 200 })).toBeNull();
  });
  it("pillarboxes the other way too", () => {
    const rect = { left: 0, top: 0, width: 640, height: 800 };
    expect(pageCoords(rect, page, { clientX: 320, clientY: 400 })).toEqual({ x: 640, y: 400 });
    expect(pageCoords(rect, page, { clientX: 320, clientY: 100 })).toBeNull();
  });
  it("has no answer for an empty box or page", () => {
    expect(pageCoords({ left: 0, top: 0, width: 0, height: 0 }, page, { clientX: 0, clientY: 0 })).toBeNull();
    expect(pageCoords({ left: 0, top: 0, width: 10, height: 10 }, { width: 0, height: 0 }, { clientX: 0, clientY: 0 })).toBeNull();
  });
});
