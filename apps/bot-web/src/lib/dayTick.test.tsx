// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { msToNextDay, useDayTick } from "./dayTick";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the day tick", () => {
  afterEach(() => vi.useRealTimers());

  it("counts to this browser's next local midnight", () => {
    expect(msToNextDay(new Date(2026, 11, 14, 23, 59, 30).getTime())).toBe(30_000);
    expect(msToNextDay(new Date(2026, 11, 15, 0, 0, 0).getTime())).toBe(new Date(2026, 11, 16).getTime() - new Date(2026, 11, 15).getTime());
  });

  it("changes just after midnight, and when a page that slept past midnight is seen again", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(2026, 11, 14, 23, 59, 30));
    const ticks: Array<number> = [];
    function Probe() {
      ticks.push(useDayTick());
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Probe)));
    expect(ticks.at(-1)).toBe(0);
    await act(async () => void vi.advanceTimersByTime(29_000));
    expect(ticks.at(-1)).toBe(0);
    await act(async () => void vi.advanceTimersByTime(2_000));
    expect(ticks.at(-1)).toBe(1);
    // Asleep: the clock jumps two days on and no timer has fired yet; the page is shown again.
    vi.setSystemTime(new Date(2026, 11, 17, 9, 0));
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(ticks.at(-1)).toBe(2);
    await act(async () => root.unmount());
  });
});
