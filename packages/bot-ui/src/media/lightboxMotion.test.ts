import { describe, expect, it } from "vite-plus/test";

import { dragFrame, isOnScreen, morphFrom, releaseVelocity, shouldDismiss, springPath, type Box } from "./lightboxMotion";

const window = { width: 1280, height: 800 };

/** What the clipped, transformed image covers on screen. */
function visibleBox(to: Box, morph: ReturnType<typeof morphFrom>): Box {
  const width = (to.width - 2 * morph.insetX) * morph.scale;
  const height = (to.height - 2 * morph.insetY) * morph.scale;
  const centerX = to.left + to.width / 2 + morph.x;
  const centerY = to.top + to.height / 2 + morph.y;
  return { left: centerX - width / 2, top: centerY - height / 2, width, height };
}

describe("the morph from a thumbnail", () => {
  it.each([
    ["a landscape image", { left: 240, top: 100, width: 800, height: 600 }],
    ["a portrait image", { left: 440, top: 40, width: 400, height: 720 }],
  ])("makes %s start exactly on its square thumbnail, with the thumbnail's corners", (_, to) => {
    const thumbnail = { left: 1100, top: 620, width: 96, height: 96 };
    const morph = morphFrom(thumbnail, to, 12);
    const box = visibleBox(to, morph);
    expect(box.left).toBeCloseTo(1100);
    expect(box.top).toBeCloseTo(620);
    expect(box.width).toBeCloseTo(96);
    expect(box.height).toBeCloseTo(96);
    expect(morph.radius * morph.scale).toBeCloseTo(12);
    expect(morph.insetX).toBeGreaterThanOrEqual(0);
    expect(morph.insetY).toBeGreaterThanOrEqual(0);
  });
});

describe("closing back into the thumbnail", () => {
  it("happens only while the thumbnail is still on screen", () => {
    expect(isOnScreen({ left: 1100, top: 620, width: 96, height: 96 }, window)).toBe(true);
    expect(isOnScreen({ left: 1100, top: 760, width: 96, height: 96 }, window)).toBe(true);
    expect(isOnScreen({ left: 1100, top: -200, width: 96, height: 96 }, window)).toBe(false);
    expect(isOnScreen({ left: 1100, top: 900, width: 96, height: 96 }, window)).toBe(false);
    expect(isOnScreen({ left: 0, top: 0, width: 0, height: 0 }, window)).toBe(false);
  });
});

describe("a swipe on the image", () => {
  const phone = 800;

  it("dismisses after a long, slow drag either way", () => {
    expect(shouldDismiss(180, 0.05, phone)).toBe(true);
    expect(shouldDismiss(-180, -0.05, phone)).toBe(true);
  });

  it("springs back after a short, slow drag", () => {
    expect(shouldDismiss(40, 0.05, phone)).toBe(false);
  });

  it("dismisses on a short, quick flick", () => {
    expect(shouldDismiss(30, 1.5, phone)).toBe(true);
  });

  it("stays open when flicked back toward the centre", () => {
    expect(shouldDismiss(180, -2, phone)).toBe(false);
  });

  it("thins the backdrop with distance, the same up or down, and never below clear", () => {
    expect(dragFrame(0, phone).backdrop).toBe(1);
    expect(dragFrame(100, phone).backdrop).toBeLessThan(1);
    expect(dragFrame(100, phone)).toEqual(dragFrame(-100, phone));
    expect(dragFrame(200, phone).backdrop).toBeLessThan(dragFrame(100, phone).backdrop);
    expect(dragFrame(5000, phone).backdrop).toBe(0);
    expect(dragFrame(5000, phone).scale).toBeGreaterThan(0.5);
  });

  it("measures release speed from the last moments, not the whole drag", () => {
    const samples = [
      { t: 0, x: 0, y: 0 },
      { t: 400, x: 0, y: 10 },
      { t: 450, x: 0, y: 60 },
      { t: 500, x: 5, y: 110 },
    ];
    expect(releaseVelocity(samples)).toEqual({ x: 0.05, y: 1 });
    expect(releaseVelocity([])).toEqual({ x: 0, y: 0 });
  });
});

describe("the spring back", () => {
  it("starts where the finger let go and comes to rest at the centre", () => {
    const path = springPath(120, 0);
    expect(path[0]).toBe(120);
    expect(path.at(-1)).toBe(0);
    expect(path.length).toBeLessThan(60);
  });

  it("carries the finger's velocity: still moving outward, it travels further first", () => {
    const path = springPath(120, 0.8);
    expect(path[1]).toBeGreaterThan(120);
    expect(Math.min(...path)).toBeGreaterThan(-10);
    expect(path.at(-1)).toBe(0);
  });
});
