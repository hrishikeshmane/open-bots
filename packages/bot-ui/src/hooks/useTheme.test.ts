import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { applyTheme, resolvePalette, resolveTheme, toggledPreference, watchSystemTheme } from "./useTheme.ts";

describe("resolveTheme", () => {
  it("follows the system only for the system preference", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("puts Warm in the light family and Black in the dark one, whatever the system says", () => {
    expect(resolveTheme("warm", true)).toBe("light");
    expect(resolveTheme("black", false)).toBe("dark");
    expect(resolvePalette("warm", true)).toBe("warm");
    expect(resolvePalette("black", false)).toBe("black");
    expect(resolvePalette("system", true)).toBe("dark");
  });
});

describe("toggledPreference (⌘⇧L)", () => {
  it("swaps Light and Dark, and Warm and Black, so twice comes back", () => {
    expect(toggledPreference("light")).toBe("dark");
    expect(toggledPreference("dark")).toBe("light");
    expect(toggledPreference("warm")).toBe("black");
    expect(toggledPreference("black")).toBe("warm");
    for (const start of ["light", "dark", "warm", "black"] as const) expect(toggledPreference(toggledPreference(start))).toBe(start);
  });

  it("from System, goes to the opposite of what shows now", () => {
    expect(toggledPreference("system", true)).toBe("light");
    expect(toggledPreference("system", false)).toBe("dark");
  });
});

/**
 * The few DOM pieces applyTheme touches (bot-ui tests run without a DOM). Every forced restyle
 * (`offsetHeight`) is recorded with the classes <html> had at that moment.
 */
function fakeDom(options: { readonly dark: boolean; readonly palette?: string; readonly canvas?: Readonly<Record<string, string>> }) {
  const classes = new Set<string>(options.dark ? ["dark"] : []);
  const dataset: Record<string, string> = options.palette === undefined ? {} : { palette: options.palette };
  const restyles: Array<string> = [];
  const frames: Array<() => void> = [];
  const metas = [{ content: "#fcfcfc" }, { content: "#000000" }];
  const root = {
    classList: {
      contains: (name: string) => classes.has(name),
      add: (name: string) => void classes.add(name),
      remove: (name: string) => void classes.delete(name),
      toggle: (name: string, force: boolean) => void (force ? classes.add(name) : classes.delete(name)),
    },
    dataset,
    style: { colorScheme: "" },
    get offsetHeight() {
      restyles.push([...classes].sort().join(" "));
      return 0;
    },
  };
  vi.stubGlobal("document", { documentElement: root, querySelectorAll: () => metas });
  vi.stubGlobal("getComputedStyle", () => ({
    getPropertyValue: (name: string) =>
      name === "--canvas" && options.canvas ? ` ${options.canvas[dataset.palette ?? (classes.has("dark") ? "dark" : "light")]}` : "",
  }));
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => frames.push(callback));
  return {
    classes: () => [...classes].sort().join(" "),
    colorScheme: () => root.style.colorScheme,
    palette: () => dataset.palette,
    metas: () => metas.map((meta) => meta.content),
    restyles,
    frames,
    nextFrame: () => frames.splice(0).forEach((callback) => callback()),
  };
}

const CANVAS = { light: "#fcfcfc", dark: "#000000", black: "#000001", warm: "#faf7f1" };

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
    expect(dom.metas()).toEqual(["#000000", "#000000"]);
    applyTheme("light", { suppressTransitions: true });
    expect(dom.metas()).toEqual(["#fcfcfc", "#fcfcfc"]);
  });

  it("sets the palette beside the family: Black is dark, Warm is light", () => {
    const dom = fakeDom({ dark: false, canvas: CANVAS });
    expect(applyTheme("black")).toBe("dark");
    expect([dom.classes(), dom.palette(), dom.colorScheme()]).toEqual(["dark", "black", "dark"]);
    expect(dom.metas()).toEqual(["#000001", "#000001"]);
    expect(applyTheme("warm")).toBe("light");
    expect([dom.classes(), dom.palette(), dom.colorScheme()]).toEqual(["", "warm", "light"]);
    expect(dom.metas()).toEqual(["#faf7f1", "#faf7f1"]);
  });

  it("cuts cleanly between two palettes of one family (Dark to Black), not only on a family flip", () => {
    const dom = fakeDom({ dark: true, palette: "dark", canvas: CANVAS });
    applyTheme("black", { suppressTransitions: true });
    expect(dom.classes()).toBe("dark no-transitions");
    expect(dom.palette()).toBe("black");
    dom.nextFrame();
    expect(dom.classes()).toBe("dark");
  });

  it("leaves the metas alone when the canvas token is missing", () => {
    const dom = fakeDom({ dark: false });
    applyTheme("dark");
    expect(dom.metas()).toEqual(["#fcfcfc", "#000000"]);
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
