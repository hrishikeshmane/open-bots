import { describe, expect, it } from "vite-plus/test";

import { holdMs, pressIsHolds } from "./hold";

const hold = (value: string) => ({ getPropertyValue: (name: string) => (name === "--duration-hold" ? value : "") });

describe("holdMs", () => {
  it("is the --duration-hold token in milliseconds, in the dev CSS's spelling and the minified one (B1)", () => {
    expect(holdMs(hold("480ms"))).toBe(480);
    // The production build's CSS: parseFloat read this as 0.48 ms, so every tap was a long press.
    expect(holdMs(hold(".48s"))).toBe(480);
    expect(holdMs(hold(" 0.48s"))).toBe(480);
    expect(holdMs(hold("600ms"))).toBe(600);
    expect(holdMs(hold(".6s"))).toBe(600);
  });

  it("is never instant: an unset, unitless, zero or invalid token holds 480 ms", () => {
    for (const value of ["", ".48", "480", "0", "0s", "-1s", "soon"]) expect(holdMs(hold(value)), value).toBe(480);
  });

  it("holds 480 ms outside a browser", () => {
    expect(holdMs()).toBe(480);
  });
});

describe("pressIsHolds (touchOnly)", () => {
  // Elements as closest() sees them: a button inside the row, or the row's own open button.
  const pressedOn = (button: object | null) => ({ closest: () => button }) as unknown as Element;
  it("leaves a press on a button inside the row to that button, but takes one on the element that holds, itself a button", () => {
    const row = {} as Element;
    expect(pressIsHolds(pressedOn(null), row)).toBe(true);
    expect(pressIsHolds(pressedOn({}), row)).toBe(false);
    expect(pressIsHolds(pressedOn(row), row)).toBe(true);
    expect(pressIsHolds(null, row)).toBe(true);
  });
});
