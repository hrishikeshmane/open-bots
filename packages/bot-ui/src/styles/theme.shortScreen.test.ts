/**
 * A dialog on a short screen (a phone on its side: 390px of height). The popup is at most the
 * screen's height and scrolls, its footer (the button that acts) stays at the bottom, and on a touch
 * screen the dialog keeps clear of the notch on either side. Measured live by
 * `scripts/qa/calm-shots.ts --widths 844x390 --audit` (docs/dev/qa.md); these hold the rules.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "theme.css"), "utf8");
const block = (query: string) => {
  const start = css.indexOf(`@media ${query} {`);
  expect(start, query).toBeGreaterThan(-1);
  let depth = 0;
  for (let index = css.indexOf("{", start); index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    if (css[index] === "}" && --depth === 0) return css.slice(start, index + 1);
  }
  return "";
};

describe("a dialog on a short screen", () => {
  it("caps the popup at the screen's height and lets it scroll", () => {
    const short = block("(max-height: 640px)");
    expect(short).toMatch(/\[data-slot="dialog-popup"\]:not\(\[data-app-modal\]\), \[data-slot="alert-dialog-popup"\]\) \{\s*max-height: calc\(100dvh - max\(1rem, env\(safe-area-inset-top, 0px\)\) - max\(1rem, env\(safe-area-inset-bottom, 0px\)\)\);\s*overflow-y: auto;/);
  });

  it("keeps the footer, and the button that acts, at the bottom while the words scroll under it", () => {
    const short = block("(max-height: 640px)");
    expect(short).toMatch(/\[data-slot="dialog-footer"\], \[data-slot="alert-dialog-footer"\]\) \{\s*position: sticky;\s*bottom: 0;\s*z-index: 1;\s*background-color: var\(--popover\);/);
  });

  it("keeps a dialog clear of the notch and the home indicator on a touch screen from 640px", () => {
    const touch = block("(min-width: 640px) and (pointer: coarse)");
    for (const side of ["top", "right", "bottom", "left"]) expect(touch).toContain(`padding-${side}: max(1rem, env(safe-area-inset-${side}, 0px));`);
  });
});
