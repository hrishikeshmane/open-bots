// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vite-plus/test";

import { closeMs, openMs, readMs } from "./lightboxTiming";

const root = document.documentElement;
afterEach(() => {
  root.style.removeProperty("--duration-lightbox");
  root.style.removeProperty("--duration-lightbox-exit");
});

describe("the lightbox's times", () => {
  it("come from the theme's tokens, so a token change reaches the open and close morphs", () => {
    root.style.setProperty("--duration-lightbox", "123ms");
    root.style.setProperty("--duration-lightbox-exit", ".09s");
    expect(openMs()).toBe(123);
    expect(closeMs()).toBe(90);
  });

  it("fall back to the token's own value only when the token is missing or unreadable", () => {
    expect(openMs()).toBe(280);
    expect(closeMs()).toBe(240);
    root.style.setProperty("--duration-lightbox", "fast");
    expect(readMs("--duration-lightbox", 280)).toBe(280);
  });
});
