// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { prefersReducedMotion, watchReducedMotion } from "./reducedMotion";

function systemSays(reduce: boolean) {
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduce && query === "(prefers-reduced-motion: reduce)",
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }));
  return { change: () => listeners.forEach((listener) => listener()), listeners };
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.motion;
});

describe("prefersReducedMotion", () => {
  it("is true when Settings › Motion says Reduced, whatever the computer asks", () => {
    systemSays(false);
    expect(prefersReducedMotion()).toBe(false);
    document.documentElement.dataset.motion = "reduced";
    expect(prefersReducedMotion()).toBe(true);
  });

  it("is true when the computer asks for reduced motion, under System", () => {
    systemSays(true);
    expect(prefersReducedMotion()).toBe(true);
  });
});

describe("watchReducedMotion", () => {
  it("hears the computer's setting and the attribute change, until unsubscribed", async () => {
    const system = systemSays(false);
    const heard = vi.fn();
    const stop = watchReducedMotion(heard);
    system.change();
    expect(heard).toHaveBeenCalledTimes(1);
    document.documentElement.dataset.motion = "reduced";
    await Promise.resolve();
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    expect(system.listeners.size).toBe(0);
    delete document.documentElement.dataset.motion;
    await Promise.resolve();
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
