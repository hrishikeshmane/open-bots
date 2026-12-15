// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useWakeAt } from "./wakeAt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useWakeAt", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  /** A component that shows "held" while `performance.now()` is before `at`, as a hold reads it. */
  const mount = (at: number | null) => {
    const shown = { current: "" };
    function Probe() {
      useWakeAt(at);
      shown.current = at !== null && performance.now() < at ? "held" : "shown";
      return null;
    }
    act(() => createRoot(document.createElement("div")).render(createElement(Probe)));
    return shown;
  };

  it("renders again once the time is reached", () => {
    const shown = mount(500);
    expect(shown.current).toBe("held");
    act(() => vi.advanceTimersByTime(499));
    expect(shown.current).toBe("held");
    act(() => vi.advanceTimersByTime(2));
    expect(shown.current).toBe("shown");
  });

  it("arms again when its timer fires a moment early, so nothing stays held (qa-5)", () => {
    // Chrome rounds a timer's delay down to whole milliseconds: this one fires 1 ms early.
    const fake = window.setTimeout;
    vi.spyOn(window, "setTimeout").mockImplementation(((callback: () => void, ms?: number) => fake(callback, Math.max(0, Math.floor(ms ?? 0) - 1))) as never);
    const shown = mount(500.5);
    act(() => vi.advanceTimersByTime(499.5));
    expect(shown.current).toBe("held");
    act(() => vi.advanceTimersByTime(100));
    expect(shown.current).toBe("shown");
  });

  it("does nothing for no time", () => {
    const shown = mount(null);
    act(() => vi.advanceTimersByTime(1_000));
    expect(shown.current).toBe("shown");
  });
});
