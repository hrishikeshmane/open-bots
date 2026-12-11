/**
 * The colors bot-web's CSS computes, done in TypeScript for React Native: the accent
 * your bubble takes (theme.css "FLOW-WALK Polish 18": the Bot's color darkened in linear light, so
 * the hue holds, until white on it reads at 4.67:1 or more). Hex in, hex out.
 */

type Rgb = readonly [number, number, number];

function parseHex(hex: string): Rgb | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (match === null) return null;
  const digits = match[1]!.length === 3 ? [...match[1]!].map((digit) => digit + digit).join("") : match[1]!;
  return [0, 2, 4].map((at) => Number.parseInt(digits.slice(at, at + 2), 16) / 255) as unknown as Rgb;
}

const toHex = (rgb: Rgb): string =>
  `#${rgb
    .map((channel) => Math.round(Math.min(1, Math.max(0, channel)) * 255).toString(16).padStart(2, "0"))
    .join("")}`;

const toLinear = (channel: number) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
const toGamma = (channel: number) => (channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055);

/** sRGB → OKLab (Björn Ottosson's matrices). */
/** Relative luminance (Y of XYZ D65) from linear sRGB. */
const luminance = ([r, g, b]: Rgb) => 0.2126729 * r + 0.7151522 * g + 0.072175 * b;

/**
 * Your bubble's fill in the Bot's color: darkened in linear light, every channel by the same factor,
 * until its luminance is at most 0.175 (white on it is 4.67:1 or more). A color already that dark
 * is left as it is.
 */
export function bubbleAccent(color: string): string {
  const rgb = parseHex(color);
  if (rgb === null) return color;
  const linear: Rgb = [toLinear(rgb[0]), toLinear(rgb[1]), toLinear(rgb[2])];
  const y = luminance(linear);
  const k = y > 0 ? Math.min(1, 0.175 / y) : 1;
  return toHex([toGamma(linear[0] * k), toGamma(linear[1] * k), toGamma(linear[2] * k)]);
}
