/**
 * Every text tier in theme.css passes WCAG AA (4.5:1) on every surface it is drawn on, in both
 * themes (research 29 WP2, arena F). Reads theme.css itself, so a later token tweak that drops a
 * pair under the floor fails here, not in a screenshot review.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "theme.css"), "utf8");

/** The `--name: value;` declarations of one top-level block (nested @media blocks skipped). */
function block(selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  if (start === -1) throw new Error(`no ${selector} block in theme.css`);
  const tokens = new Map<string, string>();
  let depth = 0;
  let line = "";
  for (let index = css.indexOf("{", start) + 1; index < css.length; index += 1) {
    const character = css[index]!;
    if (character === "{") depth += 1;
    else if (character === "}") {
      if (depth === 0) break;
      depth -= 1;
    } else if (character === ";" && depth === 0) {
      const match = /--([\w-]+)\s*:\s*([^;]+)$/.exec(line.replace(/\/\*[\s\S]*?\*\//g, "").trim());
      if (match) tokens.set(match[1]!, match[2]!.trim());
      line = "";
      continue;
    }
    if (depth === 0) line += character;
  }
  return tokens;
}

const LIGHT = block(":root");
const DARK = new Map([...LIGHT, ...block(".dark")]);

/** A token's colour as sRGB, following `var(--x)`; only plain hex values count (no alpha, no mix). */
function color(tokens: Map<string, string>, name: string): [number, number, number] {
  let value = tokens.get(name);
  for (let hops = 0; value?.startsWith("var(--") && hops < 8; hops += 1) value = tokens.get(/^var\(--([\w-]+)\)$/.exec(value)?.[1] ?? "");
  const hex = /^#([0-9a-f]{6})$/i.exec(value ?? "")?.[1];
  if (!hex) throw new Error(`--${name} is not a plain hex colour (${value})`);
  return [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
}
const luminance = (rgb: [number, number, number]) => {
  const [r, g, b] = rgb.map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: [number, number, number], b: [number, number, number]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const SURFACES = ["canvas", "surface", "sidebar", "row-active", "row-hover", "control", "user-bubble"];
const TEXT = ["text", "strong", "muted-text", "faint"];
const STATUS = ["success-foreground", "error-foreground", "warning-foreground", "info-foreground", "diff-addition-foreground", "diff-deletion-foreground"];
/**
 * Pairs that miss AA and are kept out of the UI instead (no token bump fixes them without merging
 * the tiers or leaving T3's values): light faint on the light bubble is 4.24:1, so nothing faint
 * sits in a bubble (HeldMessages' time is muted); a warning is never written in your bubble.
 */
const NEVER_DRAWN = new Map<string, readonly [string, string]>([
  ["light faint on user-bubble", ["faint", "user-bubble"]],
  ["light warning-foreground on user-bubble", ["warning-foreground", "user-bubble"]],
]);

describe("theme.css contrast (WCAG AA, 4.5:1)", () => {
  for (const [theme, tokens] of [["light", LIGHT], ["dark", DARK]] as const) {
    for (const surface of SURFACES) {
      for (const text of [...TEXT, ...(["canvas", "surface", "user-bubble"].includes(surface) ? STATUS : [])]) {
        const pair = `${theme} ${text} on ${surface}`;
        if (NEVER_DRAWN.has(pair)) continue;
        it(pair, () => {
          expect(contrast(color(tokens, text), color(tokens, surface))).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }

  it("keeps the faint tier a visible step under muted, in both themes", () => {
    for (const tokens of [LIGHT, DARK]) expect(contrast(color(tokens, "muted-text"), color(tokens, "canvas"))).toBeGreaterThan(contrast(color(tokens, "faint"), color(tokens, "canvas")) + 0.5);
  });

  it("knows the pairs it skips really miss, so the list can't go stale", () => {
    for (const [text, surface] of NEVER_DRAWN.values()) expect(contrast(color(LIGHT, text), color(LIGHT, surface))).toBeLessThan(4.5);
  });

  it("reads T3's true-black dark canvas and its #1e1e1e bubble", () => {
    expect(DARK.get("canvas")).toBe("#000000");
    expect(DARK.get("user-bubble")).toBe("#1e1e1e");
  });
});
