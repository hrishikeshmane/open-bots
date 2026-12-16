// @vitest-environment jsdom
// player.ts whenStill: an avatar that comes into view while the page scrolls gets its player once
// nothing has scrolled for STILL_MS, and a clock set back since the last scroll never holds it still.
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { STILL_MS, whenStill } from "./player";

afterEach(() => vi.useRealTimers());

describe("whenStill", () => {
  it("waits for STILL_MS without a scroll, and runs at once when the clock was set back since", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const runs: Array<string> = [];
    whenStill(() => runs.push("first"));
    expect(runs).toEqual(["first"]);
    document.dispatchEvent(new Event("scroll"));
    whenStill(() => runs.push("after a scroll"));
    vi.advanceTimersByTime(STILL_MS - 1);
    expect(runs).toEqual(["first"]);
    vi.advanceTimersByTime(1);
    expect(runs).toEqual(["first", "after a scroll"]);
    document.dispatchEvent(new Event("scroll"));
    vi.setSystemTime(1_000_000 - 3_600_000);
    whenStill(() => runs.push("clock set back"));
    expect(runs).toEqual(["first", "after a scroll", "clock set back"]);
  });
});
