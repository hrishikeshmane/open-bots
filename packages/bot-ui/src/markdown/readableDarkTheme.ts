// The dark counterpart of T3's t3-light (../lib/readableSyntaxTheme.ts, a copy). T3 draws dark code
// in pierre-dark as it comes, on its true black canvas. Ours sits on a lifted grey (theme.css: Grok's
// steps, a reply's bubble at #1f1f1f), where pierre-dark's punctuation, comments and function names
// fall under 4.5:1. The same rule as T3's light one: each colour under the floor moves, its hue kept.
import { getResolvedOrResolveTheme, registerCustomTheme, type DiffsTheme } from "@pierre/diffs";

export const READABLE_DARK_THEME_NAME = "open-bots-dark";

const MIN_CONTRAST = 4.5;
/** The lightest dark code surface: a code block (`dark:bg-input/32`) in a reply's bubble is #272727; #292929 leaves room. */
export const LIGHTEST_DARK_CODE_SURFACE = "#292929";

type Rgb = readonly [number, number, number];
const channels = (hex: string): Rgb => [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)) as [number, number, number];
const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map((channel) => (channel / 255 <= 0.03928 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrastOnDarkCode = (rgb: Rgb) => (luminance(rgb) + 0.05) / (luminance(channels(LIGHTEST_DARK_CODE_SURFACE)) + 0.05);

/** Lightens a #rrggbb(aa) colour toward white, which keeps its hue, until it reads on dark code. */
export function readableOnDarkCode(color: string, minContrast = MIN_CONTRAST): string {
  if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color)) return color;
  let rgb = channels(color);
  if (contrastOnDarkCode(rgb) >= minContrast) return color;
  while (contrastOnDarkCode(rgb) < minContrast) rgb = rgb.map((channel) => Math.min(255, Math.ceil(channel + (255 - channel) * 0.02))) as [number, number, number];
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}${color.slice(7)}`;
}

// Comments and punctuation are two greys that would meet at the floor: comments, the lighter of the
// two in pierre-dark, go one step further, so punctuation stays the quieter.
const FURTHER_COLORS = new Set(["#737373"]);
const FURTHER_MIN_CONTRAST = 5.2;

/** The open-bots-dark colour for a pierre-dark syntax colour. */
export const readableDarkSyntaxColor = (color: string): string => readableOnDarkCode(color, FURTHER_COLORS.has(color.toLowerCase()) ? FURTHER_MIN_CONTRAST : MIN_CONTRAST);

type ZedTheme = NonNullable<DiffsTheme["zed"]>;

registerCustomTheme(
  READABLE_DARK_THEME_NAME,
  async () => {
    const { zed } = await getResolvedOrResolveTheme("pierre-dark", "highlights");
    if (!zed) throw new Error("pierre-dark has no Highlights palette");
    const syntax = Object.fromEntries(
      Object.entries(zed.style.syntax ?? {}).map(([scope, style]) => [scope, typeof style === "string" ? readableDarkSyntaxColor(style) : style.color ? { ...style, color: readableDarkSyntaxColor(style.color) } : style]),
    );
    return { ...zed, name: READABLE_DARK_THEME_NAME, style: { ...zed.style, syntax } } satisfies ZedTheme;
  },
  "zed",
);
