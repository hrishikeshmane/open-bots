/**
 * A Bot's look: one of OpenBots' twelve characters in one of twelve colors. The look is data
 * (BotSpec.avatar); the drawing and the motion live in bot-ui (src/avatar). A Bot with no look of
 * its own still gets a stable one from a hash of its id (`lookFor`), so two Bots rarely match.
 */
import { AVATAR_SHAPES, LEGACY_AVATAR_SHAPES, type AvatarShapeId, type BotAvatar } from "../domain/index.ts";

export interface BotColor {
  readonly id: string;
  readonly name: string;
  readonly hex: string;
}

/**
 * Twelve accents spaced around the hue wheel at a mid lightness, so each reads as a filled shape on
 * a white canvas and on a near-black one. Slate and cocoa are the two quiet ones.
 */
export const BOT_COLORS: ReadonlyArray<BotColor> = [
  { id: "iris", name: "Iris", hex: "#8a6cf0" },
  { id: "tangerine", name: "Tangerine", hex: "#f2763f" },
  { id: "jade", name: "Jade", hex: "#2fb27a" },
  { id: "sky", name: "Sky", hex: "#3a9ff0" },
  { id: "rose", name: "Rose", hex: "#ef5b84" },
  { id: "marigold", name: "Marigold", hex: "#e8a92a" },
  { id: "lagoon", name: "Lagoon", hex: "#19b0a8" },
  { id: "orchid", name: "Orchid", hex: "#c164e0" },
  { id: "lime", name: "Lime", hex: "#86bf3e" },
  { id: "cobalt", name: "Cobalt", hex: "#5277f0" },
  { id: "slate", name: "Slate", hex: "#7d8aa0" },
  { id: "cocoa", name: "Cocoa", hex: "#b07a55" },
];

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
};

export { AVATAR_SHAPES };

/** The palette entry for a color (case-insensitive), or undefined for a custom one. */
export function botColor(hex: string): BotColor | undefined {
  return BOT_COLORS.find((color) => color.hex.toLowerCase() === hex.toLowerCase());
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

/** The current character for a stored shape name: a legacy name maps to its successor; unknown is null. */
export function currentShape(shape: string | null | undefined): AvatarShapeId | null {
  if (typeof shape !== "string") return null;
  if ((AVATAR_SHAPES as ReadonlyArray<string>).includes(shape)) return shape as AvatarShapeId;
  return Object.hasOwn(LEGACY_AVATAR_SHAPES, shape) ? LEGACY_AVATAR_SHAPES[shape as keyof typeof LEGACY_AVATAR_SHAPES] : null;
}

/**
 * A Bot's look: its own shape and color where it chose them, else the ones its id hashes to. The
 * shape and the color take different bits of the hash, so they vary independently.
 */
export function lookFor(seed: string, chosen: { readonly shape?: string | null | undefined; readonly color?: string | null | undefined } = {}): { readonly shape: AvatarShapeId; readonly color: string } {
  const hash = lookHash(seed);
  return {
    shape: currentShape(chosen.shape) ?? AVATAR_SHAPES[hash % AVATAR_SHAPES.length]!,
    color: chosen.color ?? BOT_COLORS[(hash >>> 8) % BOT_COLORS.length]!.hex,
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
