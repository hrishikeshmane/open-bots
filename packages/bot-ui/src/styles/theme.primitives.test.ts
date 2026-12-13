/**
 * theme.css retimes the verbatim T3 copies from outside ("Primitives"), so two things must stay
 * true across a T3 bump: every copy class it selects on still exists in a copy, and no bot-ui
 * source animates `transition: all` unless theme.css narrows that element to opacity.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const styles = path.dirname(fileURLToPath(import.meta.url));
const src = path.dirname(styles);
const css = fs.readFileSync(path.join(styles, "theme.css"), "utf8");

function sources(dir: string): ReadonlyArray<string> {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.(tsx?|css)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}
const files = sources(src).map((file) => ({ file: path.relative(src, file), text: fs.readFileSync(file, "utf8") }));

/** Each `transition-all` that ships, and the slot theme.css narrows to opacity for it. */
const NARROWED: Readonly<Record<string, string | null>> = {
  "components/dialog-styles.ts": "dialog-backdrop",
  "components/sheet.tsx": "sheet-backdrop",
};

describe("primitives and caller sizes", () => {
  it("never folds a caller's className into a cva string that sets breakpoint sizes", () => {
    // cn lets a caller's class beat a primitive's `sm:` size only across arguments (lib/utils.ts):
    // `cn(variants({ size }), className)`, never `cn(variants({ className, size }))`.
    const folding = files.filter(({ file, text }) => file.startsWith("components/") && /Variants\(\{(?:[^)]*?,)?\s*className\s*[,}]/.test(text) && /\b(?:sm|md|lg):(?:size|h|w|min-h|min-w)-/.test(text));
    expect(folding.map(({ file }) => file)).toEqual([]);
  });
});

describe("theme.css and the T3 copies", () => {
  it("selects only copy classes that still exist", () => {
    const tokens = [...css.matchAll(/\[class~="([^"]+)"\]/g)].map((match) => match[1]!);
    expect(new Set(tokens).size).toBeGreaterThanOrEqual(2);
    for (const token of new Set(tokens)) {
      const owners = files.filter(({ file, text }) => file.startsWith("components/") && text.split(/[\s"'`]+/).includes(token));
      expect(owners.map(({ file }) => file), token).not.toEqual([]);
    }
  });

  it("ships no transition: all that theme.css does not narrow", () => {
    const found = files.filter(({ file, text }) => file !== "styles/theme.css" && /\btransition-all\b|transition:\s*all\b|\[transition:all/.test(text)).map(({ file }) => file);
    expect(found.sort()).toEqual(Object.keys(NARROWED).sort());
    for (const slot of Object.values(NARROWED)) {
      if (slot === null) continue;
      expect(css, slot).toMatch(new RegExp(`\\[data-slot="${slot}"\\][^{]*\\{[^}]*transition-property:\\s*opacity;`));
    }
    expect(css).not.toMatch(/transition:\s*all\b/);
  });

  it("opens and closes every overlay instantly from the keyboard (design-2)", () => {
    // Each popup and backdrop a copy defines, but the ones that come on their own or on hover
    // (toasts, tooltips, preview cards: Base UI's own timing), is in the data-modality rule. The
    // command palette's two slots were missing, so ⌘K scaled in for 200 ms.
    const OWN_TIMING = new Set(["toast-popup", "tooltip-popup", "preview-card-popup"]);
    const slots = new Set(files.filter(({ file }) => file.startsWith("components/")).flatMap(({ text }) => [...text.matchAll(/data-slot="([a-z-]+-(?:popup|backdrop))"/g)].map((match) => match[1]!)));
    const rule = /:root:not\(\[data-modality="pointer"\]\)\s*:is\(([^)]*)\)\s*\{\s*transition:\s*none;/.exec(css)?.[1] ?? "";
    expect(rule).not.toBe("");
    const missing = [...slots].filter((slot) => !OWN_TIMING.has(slot) && !rule.includes(`[data-slot="${slot}"]`));
    expect(missing).toEqual([]);
    expect(slots.has("command-dialog-popup")).toBe(true);
  });
});

describe("touch screens", () => {
  it("floors every field at 16px over its own size utility, so iOS never zooms into it", () => {
    // A later-layer utility on the field (Connect apps' `[&_input]:text-[14px]`) beat a plain floor.
    const coarse = /@media \(pointer: coarse\) \{\s*input,\s*textarea,\s*select \{\s*font-size: ([^;]+);/.exec(css);
    expect(coarse?.[1]).toBe("max(16px, 1em) !important");
  });

  it("keeps the home indicator's inset on every touch screen, not only below 768px", () => {
    // A phone on its side gets the tablet layout and still has a 21px home indicator.
    expect(css).toMatch(/@media \(max-width: 767px\), \(pointer: coarse\) \{\s*:root \{\s*--safe-bottom: env\(safe-area-inset-bottom, 0px\);/);
  });
});
