/**
 * Every text tier in theme.css passes WCAG AA (4.5:1) on every surface it is drawn on, in all four
 * palettes: Light, Dark, Black and Warm (research 29 WP2, arena F; settings-plus.md §2). Reads theme.css itself, so a later token tweak that drops a
 * pair under the floor fails here, not in a screenshot review.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { BOT_COLORS } from "@open-bots/bot-kit/bots";
import { describe, expect, it } from "vite-plus/test";

const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "theme.css"), "utf8");

/**
 * The `--name: value;` declarations of one top-level block (nested @media blocks skipped), found by
 * its whole selector list: `[data-palette="black"]` alone, not as the last line of dark's list.
 */
function block(selector: string): Map<string, string> {
  let start = css.indexOf(`\n${selector} {`);
  while (start !== -1 && css[start - 1] === ",") start = css.indexOf(`\n${selector} {`, start + 1);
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

const LIGHT = block(':root,\n[data-palette="light"],\n[data-palette="warm"]');
const DARK = new Map([...LIGHT, ...block('.dark,\n[data-palette="dark"],\n[data-palette="black"]')]);
const BLACK = new Map([...DARK, ...block('[data-palette="black"]')]);
const WARM = new Map([...LIGHT, ...block('[data-palette="warm"]')]);
const PALETTES = [["light", LIGHT], ["dark", DARK], ["black", BLACK], ["warm", WARM]] as const;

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

const SURFACES = ["canvas", "surface", "sidebar", "row-active", "row-hover", "control", "user-bubble", "bot-bubble", "group", "pill", "pill-hover", "popover", "dialog"];
const TEXT = ["text", "strong", "muted-text", "faint"];
const STATUS = ["success-foreground", "error-foreground", "warning-foreground", "info-foreground", "diff-addition-foreground", "diff-deletion-foreground"];
/**
 * Pairs that miss AA and are kept out of the UI instead (no token bump fixes them without merging
 * the tiers or leaving T3's values): a warning is never written in your bubble. (Light faint on the
 * light bubble passes since faint moved to #686872 for the shell's pill.)
 */
const NEVER_DRAWN = new Map<string, readonly [string, string, Map<string, string>]>([
  ["light warning-foreground on user-bubble", ["warning-foreground", "user-bubble", LIGHT]],
]);

describe("theme.css contrast (WCAG AA, 4.5:1)", () => {
  for (const [theme, tokens] of PALETTES) {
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

  it("keeps the faint tier a visible step under muted, in every palette", () => {
    for (const [, tokens] of PALETTES) expect(contrast(color(tokens, "muted-text"), color(tokens, "canvas"))).toBeGreaterThan(contrast(color(tokens, "faint"), color(tokens, "canvas")) + 0.5);
  });

  it("knows the pairs it skips really miss, so the list can't go stale", () => {
    for (const [text, surface, tokens] of NEVER_DRAWN.values()) expect(contrast(color(tokens, text), color(tokens, surface))).toBeLessThan(4.5);
  });

  it("puts the neutral accent's ink on your bubble at 4.5:1 or more, in every palette", () => {
    for (const [, tokens] of PALETTES) expect(contrast(color(tokens, "primary-fg"), color(tokens, "primary"))).toBeGreaterThanOrEqual(4.5);
    expect(LIGHT.get("user-accent")).toBe("var(--primary)");
    expect(LIGHT.get("user-accent-fg")).toBe("var(--primary-fg)");
  });

  it("puts the day line's ink on its quiet band, and the muted tier on the rest of the day, in every palette", () => {
    // --day is `color-mix(in srgb, var(--warning) N%, var(--group))`: mixed here as the browser does.
    const mix = (tokens: Map<string, string>) => {
      const percent = Number(/var\(--warning\)\s+([\d.]+)%/.exec(tokens.get("day") ?? "")?.[1]) / 100;
      const [warning, group] = [color(tokens, "warning"), color(tokens, "group")];
      return warning.map((channel, index) => channel * percent + group[index]! * (1 - percent)) as [number, number, number];
    };
    for (const [, tokens] of PALETTES) {
      expect(contrast(color(tokens, "night-fg"), color(tokens, "night"))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color(tokens, "muted-text"), mix(tokens))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("reads Grok's four dark grey steps, the bubbles on the surface step", () => {
    expect(["sidebar", "canvas", "surface", "control"].map((name) => DARK.get(name))).toEqual(["#0e0e0e", "#121212", "#1f1f1f", "#282828"]);
    expect(DARK.get("user-bubble")).toBe("var(--surface)");
    expect(DARK.get("bot-bubble")).toBe("var(--surface)");
  });

  it("gives Black a true black canvas and sidebar, with every surface a visible step off it", () => {
    expect([BLACK.get("canvas"), BLACK.get("sidebar")]).toEqual(["#000000", "#000000"]);
    const black = color(BLACK, "canvas");
    for (const surface of ["surface", "row-active", "control", "pill", "popover", "dialog"]) expect(contrast(color(BLACK, surface), black)).toBeGreaterThan(1.05);
  });

  it("keeps Black's text tiers and status inks dark's, and the Bot colours and computer view everyone's", () => {
    for (const name of [...TEXT, ...STATUS, "primary", "bot", "computer-bg", "computer-fg"]) expect(BLACK.get(name)).toBe(DARK.get(name));
    for (const name of ["bot", "computer-bg", "computer-fg", "computer-glass"]) expect(WARM.get(name)).toBe(LIGHT.get(name));
  });
});

/** The lowest ratio of every text tier and status ink over the surfaces it is checked on, per palette. */
function lowestPairs(): ReadonlyArray<readonly [string, number, string]> {
  return PALETTES.map(([theme, tokens]) => {
    let lowest: readonly [string, number, string] = [theme, Number.POSITIVE_INFINITY, ""];
    for (const surface of SURFACES)
      for (const text of [...TEXT, ...(["canvas", "surface", "user-bubble"].includes(surface) ? STATUS : [])]) {
        if (NEVER_DRAWN.has(`${theme} ${text} on ${surface}`)) continue;
        const ratio = contrast(color(tokens, text), color(tokens, surface));
        if (ratio < lowest[1]) lowest = [theme, ratio, `${text} on ${surface}`];
      }
    return lowest;
  });
}

/** The luminance step of `--bot-ink` (white under it, black from it), read from theme.css. */
const INK_STEP = Number(/--bot-ink-k:\s*clamp\(0,\s*\(([\d.]+) - y\)/.exec(css)?.[1]);
const ink = (rgb: [number, number, number]): [number, number, number] => (luminance(rgb) < INK_STEP ? [1, 1, 1] : [0, 0, 0]);
const hexRgb = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];

describe("the ink on a Bot's colour (your bubble with Colored bubbles on)", () => {
  it("is read from theme.css", () => {
    expect(INK_STEP).toBeGreaterThan(0.1);
    expect(INK_STEP).toBeLessThan(0.25);
  });

  for (const bot of BOT_COLORS) {
    it(`reads at 4.5:1 or more on ${bot.name} (${bot.hex})`, () => {
      expect(contrast(ink(hexRgb(bot.hex)), hexRgb(bot.hex))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("reads at 4.5:1 or more on any custom colour (an sRGB grid, 17 steps a channel)", () => {
    const steps = Array.from({ length: 17 }, (_, index) => index / 16);
    let worst = Number.POSITIVE_INFINITY;
    for (const r of steps) for (const g of steps) for (const b of steps) worst = Math.min(worst, contrast(ink([r, g, b]), [r, g, b]));
    expect(worst).toBeGreaterThanOrEqual(4.5);
  });

  it("is white on a dark custom colour and black on a light one", () => {
    expect(ink(hexRgb("#1a237e"))).toEqual([1, 1, 1]);
    expect(ink(hexRgb("#f2785c"))).toEqual([0, 0, 0]);
  });
});

/** The tinted bubble's luminance cap (theme.css `calc(y * min(1, CAP / y))`): white reads on it. */
const BUBBLE_CAP = Number(/calc\(y \* min\(1, ([\d.]+) \/ y\)\)/.exec(css)?.[1]);
/** A colour scaled in linear light (what scaling XYZ does) until its luminance is at most the cap. */
const tintedFill = (rgb: [number, number, number]): [number, number, number] => {
  const linear = rgb.map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  const scale = Math.min(1, BUBBLE_CAP / Math.max(luminance(rgb), 1e-9));
  return linear.map((channel) => channel * scale).map((channel) => (channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055)) as [number, number, number];
};

describe("your bubble in a Bot's colour (Colored bubbles on): white ink on the colour, darkened only as needed", () => {
  it("reads the cap from theme.css, under the 4.5:1 point for white (luminance 0.1833)", () => {
    expect(BUBBLE_CAP).toBeGreaterThan(0.1);
    expect(BUBBLE_CAP).toBeLessThan(0.1833);
  });

  for (const bot of BOT_COLORS) {
    it(`white reads at 4.5:1 or more on ${bot.name} (${bot.hex})`, () => {
      expect(contrast([1, 1, 1], tintedFill(hexRgb(bot.hex)))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("white reads at 4.5:1 or more on any custom colour (an sRGB grid), and a dark one keeps its own fill", () => {
    const steps = Array.from({ length: 17 }, (_, index) => index / 16);
    let worst = Number.POSITIVE_INFINITY;
    for (const r of steps) for (const g of steps) for (const b of steps) worst = Math.min(worst, contrast([1, 1, 1], tintedFill([r, g, b])));
    expect(worst).toBeGreaterThanOrEqual(4.5);
    expect(tintedFill(hexRgb("#1a237e")).map((channel) => Math.round(channel * 255))).toEqual([0x1a, 0x23, 0x7e]);
  });
});

describe("the lowest pair in each palette", () => {
  it("is at 4.5:1 or more (printed for the record)", () => {
    for (const [theme, ratio, pair] of lowestPairs()) {
      console.info(`${theme}: ${ratio.toFixed(2)} (${pair})`);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
  });
});
