/**
 * The type scale (theme.css): every size is rem at the 16px default, named by its px there, and
 * tailwind-merge knows each one is a font size (otherwise `cn("text-13 text-muted-foreground")`
 * drops the size as a second colour). Breakpoints stay in px so the CSS layout and the shell's
 * 768px phone cutoff agree at any text size.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

import { cn, TYPE_SCALE } from "../lib/utils";

const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "theme.css"), "utf8");
const scale = [...css.matchAll(/^\s*--text-(\d+(?:\\\.\d+)?):\s*([^;]+);/gm)].map((match) => ({ name: match[1]!.replace("\\.", "."), value: match[2]!.trim() }));

describe("the type scale", () => {
  it("is every TYPE_SCALE size, each rem and exactly its name's px at 16px", () => {
    expect(scale.map((step) => step.name)).toEqual([...TYPE_SCALE]);
    for (const step of scale) {
      expect(step.value).toMatch(/^[\d.]+rem$/);
      expect(Number.parseFloat(step.value) * 16).toBe(Number(step.name));
    }
  });

  it("is a font size to tailwind-merge, so a colour beside it keeps it and another size replaces it", () => {
    for (const size of TYPE_SCALE) {
      expect(cn(`text-${size} text-muted-foreground`)).toBe(`text-${size} text-muted-foreground`);
      expect(cn("text-sm", `text-${size}`)).toBe(`text-${size}`);
      expect(cn(`text-${size}`, "text-xs")).toBe("text-xs");
    }
  });

  it("sets the body's text in rem, so words with no size of their own follow the browser too", () => {
    expect(css).toMatch(/body \{[^}]*font: 400 0\.875rem\/1\.5 var\(--font-sans\);/);
    expect(css).toMatch(/@media \(max-width: 767px\) \{\s*body \{\s*font-size: 1rem;/);
  });

  it("keeps Tailwind's breakpoints in px, where the shell's phone and tablet cutoffs are", () => {
    // In a media query rem is the browser's default text size: at 20px `md` (48rem) would be 960px
    // while the shell (app/shell/layout.ts) still switches at 768px.
    const breakpoints = Object.fromEntries([...css.matchAll(/--breakpoint-([a-z0-9]+):\s*([^;]+);/g)].map((match) => [match[1], match[2]!.trim()]));
    expect(breakpoints).toEqual({ sm: "640px", md: "768px", lg: "1024px", xl: "1280px", "2xl": "1536px" });
  });

  it("keys touch sizes to a finger, not the width: `touch:` is a phone's width or any coarse pointer", () => {
    // A phone on its side (844px) and a touch tablet (1024px) are past `md` and got desktop targets.
    expect(css).toMatch(/@custom-variant touch \{\s*@media \(max-width: 767px\), \(pointer: coarse\) \{\s*@slot;/);
  });

  it("gives a finger 44px past a phone's width without a new look: `finger:`, finger-hit and 44px menu rows", () => {
    // A phone on its side and a touch tablet kept the desktop's 32px menu rows and 36px round buttons.
    expect(css).toMatch(/@custom-variant finger \{\s*@media \(pointer: coarse\) and \(min-width: 768px\) \{\s*@slot;/);
    expect(css).toMatch(/@utility finger-hit \{\s*@media \(pointer: coarse\) and \(min-width: 768px\) \{\s*&::after \{\s*content: "";\s*position: absolute;\s*left: 50%;\s*top: 50%;\s*width: max\(100%, 2\.75rem\);\s*height: max\(100%, 2\.75rem\);\s*translate: -50% -50%;/);
    expect(css).toMatch(/@media \(pointer: coarse\) and \(min-width: 768px\) \{\s*:is\([^)]*"menu-item"[^)]*\):not\(\[data-density="touch"\]\),\s*:is\([^)]*"menu-item"[^)]*\)\[data-density="touch"\] \{\s*min-height: 2\.75rem;/);
    // (Both halves: the one menu density's rule above carries `:not([data-density])`, which outranks a bare `:is()`.)
    // The one menu density's breakpoint is px like every other (rem in a media query is the browser's text size).
    expect(css).toContain("@media (width >= 640px) {\n  :is([data-slot=\"menu-item\"]");
  });
});
