import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { applyTheme, resolveTheme, watchSystemTheme } from "./useTheme.ts";

describe("resolveTheme", () => {
  it("follows the system only for the system preference", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

/**
 * The few DOM pieces applyTheme touches (bot-ui tests run without a DOM). Every forced restyle
 * (`offsetHeight`) is recorded with the classes <html> had at that moment.
 */
function fakeDom(options: { readonly dark: boolean; readonly canvas?: { readonly light: string; readonly dark: string } }) {
  const classes = new Set<string>(options.dark ? ["dark"] : []);
  const restyles: Array<string> = [];
  const frames: Array<() => void> = [];
  const metas = [{ content: "#fcfcfc" }, { content: "#0a0a0a" }];
  const root = {
    classList: {
      contains: (name: string) => classes.has(name),
      add: (name: string) => void classes.add(name),
      remove: (name: string) => void classes.delete(name),
      toggle: (name: string, force: boolean) => void (force ? classes.add(name) : classes.delete(name)),
    },
    style: { colorScheme: "" },
    get offsetHeight() {
      restyles.push([...classes].sort().join(" "));
      return 0;
    },
  };
  vi.stubGlobal("document", { documentElement: root, querySelectorAll: () => metas });
  vi.stubGlobal("getComputedStyle", () => ({
    getPropertyValue: (name: string) =>
      name === "--canvas" && options.canvas ? ` ${classes.has("dark") ? options.canvas.dark : options.canvas.light}` : "",
  }));
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => frames.push(callback));
  return {
    classes: () => [...classes].sort().join(" "),
    colorScheme: () => root.style.colorScheme,
    metas: () => metas.map((meta) => meta.content),
    restyles,
    frames,
    nextFrame: () => frames.splice(0).forEach((callback) => callback()),
  };
}

const CANVAS = { light: "#fcfcfc", dark: "#0a0a0a" };

describe("applyTheme", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("flips the theme with transitions off, restyles, and turns them back on next frame", () => {
    const dom = fakeDom({ dark: false, canvas: CANVAS });
    expect(applyTheme("dark", { suppressTransitions: true })).toBe("dark");
    expect(dom.classes()).toBe("dark no-transitions");
    expect(dom.colorScheme()).toBe("dark");
    expect(dom.restyles).toEqual(["dark no-transitions"]);
    dom.nextFrame();
    // Restyled once more (what React committed meanwhile) before transitions come back.
    expect(dom.restyles).toEqual(["dark no-transitions", "dark no-transitions"]);
    expect(dom.classes()).toBe("dark");
  });

  it("does nothing extra when the resolved theme stays the same", () => {
    const dom = fakeDom({ dark: true, canvas: CANVAS });
    applyTheme("dark", { suppressTransitions: true });
    expect(dom.classes()).toBe("dark");
    expect(dom.restyles).toEqual([]);
    expect(dom.frames).toHaveLength(0);
  });

  it("never suppresses for the pre-paint path", () => {
    const dom = fakeDom({ dark: true, canvas: CANVAS });
    expect(applyTheme("light")).toBe("light");
    expect(dom.classes()).toBe("");
    expect(dom.colorScheme()).toBe("light");
    expect(dom.restyles).toEqual([]);
    expect(dom.frames).toHaveLength(0);
  });

  it("points every theme-color meta at the new canvas", () => {
    const dom = fakeDom({ dark: false, canvas: CANVAS });
    applyTheme("dark", { suppressTransitions: true });
    expect(dom.metas()).toEqual(["#0a0a0a", "#0a0a0a"]);
    applyTheme("light", { suppressTransitions: true });
    expect(dom.metas()).toEqual(["#fcfcfc", "#fcfcfc"]);
  });

  it("leaves the metas alone when the canvas token is missing", () => {
    const dom = fakeDom({ dark: false });
    applyTheme("dark");
    expect(dom.metas()).toEqual(["#fcfcfc", "#0a0a0a"]);
  });
});

describe("watchSystemTheme", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("applies a system switch with nothing subscribed (the phone chat mounts no theme control), once, as one cut", () => {
    let dark = false;
    const changes: Array<() => void> = [];
    const media = { get matches() { return dark; }, addEventListener: (_type: string, listener: () => void) => void changes.push(listener) };
    const dom = fakeDom({ dark: false, canvas: CANVAS });
    vi.stubGlobal("window", { localStorage: { getItem: () => null }, matchMedia: () => media });
    watchSystemTheme(media as never);
    watchSystemTheme(media as never);
    expect(changes).toHaveLength(1);
    dark = true;
    changes[0]!();
    expect(dom.classes()).toBe("dark no-transitions");
    dom.nextFrame();
    expect(dom.classes()).toBe("dark");
    expect(dom.colorScheme()).toBe("dark");
    dark = false;
    changes[0]!();
    dom.nextFrame();
    expect(dom.classes()).toBe("");
  });
});
