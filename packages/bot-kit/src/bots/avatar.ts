/**
 * The avatar character set (docs/hld/mockup.html): nine shapes with two capsule eyes, in eight
 * colors. A Bot's color is data (BotSpec.avatar.color), the one accent the UI uses for it, so
 * the palette lives here rather than in the theme.
 */
import { AVATAR_SHAPES, type AvatarShape, type BotAvatar } from "../domain/index.ts";

export interface BotColor {
  readonly id: string;
  readonly name: string;
  readonly hex: string;
}

/** The mockup's Bot colors, in its roster order. */
export const BOT_COLORS: ReadonlyArray<BotColor> = [
  { id: "violet", name: "Violet", hex: "#7c6cf2" },
  { id: "coral", name: "Coral", hex: "#f2785c" },
  { id: "green", name: "Green", hex: "#3fb68b" },
  { id: "blue", name: "Blue", hex: "#4b9cf5" },
  { id: "pink", name: "Pink", hex: "#e6609a" },
  { id: "amber", name: "Amber", hex: "#eda93b" },
  { id: "teal", name: "Teal", hex: "#14a8a0" },
  { id: "raspberry", name: "Raspberry", hex: "#e2477a" },
];

export const SHAPE_NAMES: Readonly<Record<AvatarShape, string>> = {
  squircle: "Squircle",
  circle: "Circle",
  arch: "Arch",
  pill: "Pill",
  flower: "Flower",
  drop: "Drop",
  hexagon: "Hexagon",
  triangle: "Triangle",
  blob: "Cloud",
};

export { AVATAR_SHAPES };

/** The palette entry for a color (case-insensitive), or undefined for a custom one. */
export function botColor(hex: string): BotColor | undefined {
  return BOT_COLORS.find((color) => color.hex.toLowerCase() === hex.toLowerCase());
}

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

/**
 * A stable starting avatar for a new Bot: picked from the name, preferring a color no other Bot
 * uses yet, so two Bots rarely look alike (research 15 T10).
 */
export function suggestAvatar(name: string, usedColors: Iterable<string> = []): BotAvatar {
  const used = new Set([...usedColors].map((hex) => hex.toLowerCase()));
  const seed = hash(name.trim().toLowerCase() || "bot");
  const free = BOT_COLORS.filter((color) => !used.has(color.hex));
  const colors = free.length > 0 ? free : BOT_COLORS;
  return {
    shape: AVATAR_SHAPES[seed % AVATAR_SHAPES.length]!,
    color: colors[(seed >>> 8) % colors.length]!.hex,
  };
}
