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

  it("puts white on the destructive fill, resting and at the hover's 90%, in every palette", () => {
    const white: [number, number, number] = [1, 1, 1];
    for (const [, tokens] of PALETTES) {
      const fill = color(tokens, "destructive-fill");
      expect(contrast(white, fill)).toBeGreaterThanOrEqual(4.5);
      // Worst under a hover: the fill at 90% over white.
      expect(contrast(white, fill.map((channel) => channel * 0.9 + 0.1) as [number, number, number])).toBeGreaterThanOrEqual(4.5);
    }
    expect(css).toContain('[class~="text-white"][class~="bg-destructive"] {\n  --destructive: var(--destructive-fill);');
    expect(css).toContain("--text-color-destructive: var(--destructive-foreground);");
  });

  it("puts the muted tier on a key's cap on the palette's lit row, in every palette", () => {
    for (const [, tokens] of PALETTES) {
      const row = color(tokens, "row-active");
      const cap = tokens.get("keycap-lit") ?? "";
      const percent = Number(/^color-mix\(in srgb, var\(--text\) ([\d.]+)%, transparent\)$/.exec(cap)?.[1] ?? Number.NaN) / 100;
      const text = color(tokens, "text");
      const drawn = Number.isNaN(percent) ? color(tokens, "keycap-lit") : (row.map((channel, index) => channel * (1 - percent) + text[index]! * percent) as [number, number, number]);
      expect(contrast(color(tokens, "muted-text"), drawn)).toBeGreaterThanOrEqual(4.5);
    }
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

/** CSS `color-mix(in oklab, a p, b)` on sRGB (0..1), clamped back into gamut as a browser does. */
function mixOklab(a: [number, number, number], b: [number, number, number], p: number): [number, number, number] {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const gam = (c: number) => Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
  const toLab = (rgb: [number, number, number]) => {
    const [r, g, bl] = rgb.map(lin) as [number, number, number];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const [x, y] = [toLab(a), toLab(b)];
  const [L, A, B] = x.map((value, index) => value * p + y[index]! * (1 - p)) as [number, number, number];
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), gam(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

describe("a Bot's colour as text (design-2: mentions read 2.4:1 on a light bubble)", () => {
  const TEXT_SURFACES = ["canvas", "surface", "bot-bubble", "group", "popover"];
  for (const [name, tokens] of PALETTES) {
    it(`reads at 4.5:1 or more for every Bot colour on every ${name} surface`, () => {
      const share = Number.parseFloat(tokens.get("bot-text-mix") ?? "") / 100;
      expect(share).toBeGreaterThan(0.5);
      const toward = color(tokens, "bot-text-toward");
      const misses = BOT_COLORS.flatMap((bot) => TEXT_SURFACES.filter((surface) => contrast(mixOklab(hexRgb(bot.hex), toward, share), color(tokens, surface)) < 4.5).map((surface) => `${bot.name} on ${surface}`));
      expect(misses).toEqual([]);
    });
  }
  it("is the colour text-bot-text draws", () => {
    expect(css).toMatch(/--color-bot-text:\s*color-mix\(in oklab, var\(--bot\) var\(--bot-text-mix\), var\(--bot-text-toward\)\);/);
  });
});
