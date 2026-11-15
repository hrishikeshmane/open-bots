/**
 * The colors bot-web's CSS computes, done in TypeScript for React Native: the avatar's tones
 * (`color-mix(in oklab, …)`, packages/bot-ui/src/avatar/BotAvatar.tsx and face.ts) and the accent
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
function toOklab([r, g, b]: Rgb): Rgb {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function fromOklab([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [toGamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), toGamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), toGamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

/** `color-mix(in oklab, a <weight>%, b)`: `weight` of `a` (0–100), the rest `b`. */
export function mixOklab(a: string, b: string, weight: number): string {
  const from = parseHex(a);
  const to = parseHex(b);
  if (from === null || to === null) return a;
  const t = weight / 100;
  const la = toOklab(from);
  const lb = toOklab(to);
  return toHex(fromOklab([la[0] * t + lb[0] * (1 - t), la[1] * t + lb[1] * (1 - t), la[2] * t + lb[2] * (1 - t)]));
}

/** The avatar's palette from its body color: bot-ui's TONES and FACE ink and paper. */
export function avatarPalette(color: string): { readonly body: string; readonly shade: string; readonly tint: string; readonly ink: string; readonly paper: string } {
  return { body: color, shade: mixOklab(color, "#000000", 72), tint: mixOklab(color, "#ffffff", 62), ink: mixOklab(color, "#14151b", 20), paper: mixOklab(color, "#ffffff", 8) };
}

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
