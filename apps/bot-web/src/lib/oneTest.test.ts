// @vitest-environment jsdom
/** A test past its time limit ends before the next one starts, and leaves it a React that draws (oneTest.testing.ts). */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";

import { oneTestAtATime } from "./oneTest.testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { body, step } = oneTestAtATime();
let steps = 0;
let ended = false;

describe("a test that runs past its limit", () => {
  // `fails`: this one is meant to time out.
  it.fails(
    "is still going, in an act() of its own, when its limit comes",
    body(async () => {
      try {
        for (; steps < 100; steps += 1) await step(() => new Promise((resolve) => setTimeout(resolve, 30)));
      } finally {
        ended = true;
      }
    }),
    100,
  );

  it("has ended by the time the next one starts, which draws as usual", async () => {
    expect(ended).toBe(true);
    expect(steps).toBeLessThan(100);
    const element = document.createElement("div");
    const root = createRoot(element);
    await act(async () => root.render(createElement("p", null, "drawn")));
    expect(element.textContent).toBe("drawn");
    await act(async () => root.unmount());
  });
});
