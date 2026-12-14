/**
 * Text is drawn in a colour token at full strength (qa-4 a11y). theme.contrast.test.ts holds every
 * text tier at WCAG AA (4.5:1) on every surface, but an opacity modifier on a text token
 * (`text-muted-foreground/80`) draws under that floor where nothing tests it: New Bot's template
 * lines measured 3.84:1 in light. The two tiers nearest the floor (muted, faint) are drawn whole; a
 * dimmer line uses the dimmer tier, `text-faint`, which passes. (`text-foreground/70` stays well
 * over it.) An icon (a `…Icon` element) is not text: 1.4.11 asks 3:1 of it, and it may keep one.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [full] : [];
  });
}

/** `text-<token>/<n>` on an element that is not an icon, as file:line. */
export function dimmedText(file: string, text: string): string[] {
  const found: string[] = [];
  text.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(/\btext-(?:muted-foreground|faint)\/\d+\b/g)) {
      const tag = [...line.slice(0, match.index).matchAll(/<([A-Za-z][\w.]*)/g)].at(-1)?.[1] ?? "";
      if (/Icon$/.test(tag)) continue;
      found.push(`${path.relative(src, file)}:${index + 1} ${match[0]}`);
    }
  });
  return found;
}

describe("text colours", () => {
  it("finds a dimmed text token, and lets an icon keep one", () => {
    expect(dimmedText("x.tsx", `<p className="text-xs text-muted-foreground/80">Hint</p>`)).toHaveLength(1);
    expect(dimmedText("x.tsx", `<ArrowRightIcon aria-label="to" className="size-3 text-muted-foreground/70" />`)).toHaveLength(0);
    expect(dimmedText("x.tsx", `<p className="text-xs text-faint">Hint</p>`)).toHaveLength(0);
  });

  it("no text in the web app is a token with an opacity modifier (it would draw under AA)", () => {
    const found = sources(src).flatMap((file) => dimmedText(file, fs.readFileSync(file, "utf8")));
    expect(found).toEqual([]);
  });
});
