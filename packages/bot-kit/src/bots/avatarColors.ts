/**
 * The twelve accents a Bot can wear. Its own module so the character sheet (bot-ui/src/avatar/sheet.mjs)
 * can read the palette without the domain schema behind avatar.ts. A spec on disk may still carry
 * a hex from the first palette; `currentColor` draws it as its successor, as `currentShape` does
 * for the first shapes.
 */
export interface BotColor {
  readonly id: string;
  readonly name: string;
  readonly hex: string;
}

/**
 * Twelve accents around the hue wheel, each a filled shape on a near-black canvas (over 4:1 on
 * #1f1f1f) and on white (3:1 or better, except the two sunny ones, marigold and lime, which stay
 * sunny at about 2.6:1; the ink face carries the contrast). Slate and cocoa are the two quiet ones.
 */
export const BOT_COLORS: ReadonlyArray<BotColor> = [
  { id: "iris", name: "Iris", hex: "#8a6cf0" },
  { id: "tangerine", name: "Tangerine", hex: "#eb7038" },
  { id: "jade", name: "Jade", hex: "#1fa871" },
  { id: "sky", name: "Sky", hex: "#349aeb" },
  { id: "rose", name: "Rose", hex: "#ef5b84" },
  { id: "marigold", name: "Marigold", hex: "#e2a020" },
  { id: "lagoon", name: "Lagoon", hex: "#17a69e" },
  { id: "orchid", name: "Orchid", hex: "#c164e0" },
  { id: "lime", name: "Lime", hex: "#7eb52e" },
  { id: "cobalt", name: "Cobalt", hex: "#5277f0" },
  { id: "slate", name: "Slate", hex: "#7d8aa0" },
  { id: "cocoa", name: "Cocoa", hex: "#b07a55" },
];

/** The first palette's five hexes that the refresh deepened for the light theme, by their successor's id. */
const PREVIOUS_COLORS: Readonly<Record<string, string>> = {
  "#f2763f": "tangerine",
  "#2fb27a": "jade",
  "#3a9ff0": "sky",
  "#e8a92a": "marigold",
  "#19b0a8": "lagoon",
  "#86bf3e": "lime",
};

/** The palette hex to draw for a stored one: a first-palette hex becomes its successor, any other stays. */
export function currentColor(hex: string): string {
  const id = PREVIOUS_COLORS[hex.toLowerCase()];
  return id === undefined ? hex : BOT_COLORS.find((color) => color.id === id)!.hex;
}
