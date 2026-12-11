/**
 * A Bot's look: one of OpenBots' characters (the shipped family's, domain `AVATAR_FAMILY`) in one of
 * twelve colors. The look is data (BotSpec.avatar); the drawing and the motion live in bot-ui
 * (src/avatar). A Bot with no look of its own still gets a stable one from a hash of its id
 * (`lookFor`), so two Bots rarely match.
 */
import { AVATAR_COUNTERPARTS, AVATAR_SHAPES, type AvatarShapeId, type BotAvatar } from "../domain/index.ts";

import { BOT_COLORS, currentColor, type BotColor } from "./avatarColors.ts";

export { BOT_COLORS, currentColor, type BotColor } from "./avatarColors.ts";

export const SHAPE_NAMES: Readonly<Record<AvatarShapeId, string>> = {
  bubble: "Bubble",
  antenna: "Antenna",
  kit: "Kit",
  cub: "Cub",
  sprout: "Sprout",
  onigiri: "Onigiri",
  wisp: "Wisp",
  saucer: "Saucer",
  acorn: "Acorn",
  mushroom: "Mushroom",
  tofu: "Tofu",
  bunny: "Bunny",
  fish: "Fish",
  octo: "Octo",
  crab: "Crab",
  bat: "Bat",
  cactus: "Cactus",
  cloud: "Cloud",
  mug: "Mug",
  rocket: "Rocket",
  squircle: "Squircle",
  circle: "Circle",
  arch: "Arch",
  pill: "Pill",
  flower: "Flower",
  drop: "Drop",
  hexagon: "Hexagon",
  triangle: "Triangle",
  blob: "Blob",
};

export { AVATAR_SHAPES };

/** The palette entry for a color (case-insensitive; a first-palette hex counts), or undefined for a custom one. */
export function botColor(hex: string): BotColor | undefined {
  const current = currentColor(hex).toLowerCase();
  return BOT_COLORS.find((color) => color.hex.toLowerCase() === current);
}

/** FNV-1a over UTF-16 units: stable across runs, engines and the launcher. */
export function lookHash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

/** The shipped family's character for a stored shape name: the other family's name is its counterpart; unknown is null. */
export function currentShape(shape: string | null | undefined): AvatarShapeId | null {
  if (typeof shape !== "string") return null;
  if ((AVATAR_SHAPES as ReadonlyArray<string>).includes(shape)) return shape as AvatarShapeId;
  return Object.hasOwn(AVATAR_COUNTERPARTS, shape) ? AVATAR_COUNTERPARTS[shape as AvatarShapeId] : null;
}

/**
 * A Bot's look: its own shape and color where it chose them, else the ones its id hashes to. The
 * shape and the color take different bits of the hash, so they vary independently.
 */
export function lookFor(seed: string, chosen: { readonly shape?: string | null | undefined; readonly color?: string | null | undefined } = {}): { readonly shape: AvatarShapeId; readonly color: string } {
  const hash = lookHash(seed);
  return {
    shape: currentShape(chosen.shape) ?? AVATAR_SHAPES[hash % AVATAR_SHAPES.length]!,
    color: chosen.color === undefined || chosen.color === null ? BOT_COLORS[(hash >>> 8) % BOT_COLORS.length]!.hex : currentColor(chosen.color),
  };
}

/**
 * A stable starting avatar for a new Bot: picked from the name, preferring a color no other Bot
 * uses yet, so two Bots rarely look alike (research 15 T10).
 */
export function suggestAvatar(name: string, usedColors: Iterable<string> = []): BotAvatar {
  const used = new Set([...usedColors].map((hex) => hex.toLowerCase()));
  const seed = lookHash(name.trim().toLowerCase() || "bot");
  const free = BOT_COLORS.filter((color) => !used.has(color.hex));
  const colors = free.length > 0 ? free : BOT_COLORS;
  return {
    shape: AVATAR_SHAPES[seed % AVATAR_SHAPES.length]!,
    color: colors[(seed >>> 8) % colors.length]!.hex,
  };
}
