/**
 * Every OpenBots character, as data: the one source the still drawing (./still.ts), the Lottie
 * generator (./generate.mjs) and the phone's copy all read. Two families (bot-kit `AVATAR_FAMILY`
 * picks the one the product ships):
 *
 * - `pixel`: twenty creatures and objects of our own on a 24×24 grid, drawn in ./art.ts and
 *   filled cell by cell by the generator (./generated/pixel.ts): the body, its form (a shadow side
 *   and an underside, a highlight band) and, made here on first use, a fine grain. Two ink eyes
 *   two cells wide and three tall, each with a white glint. 24 divides the sizes the app draws
 *   most (24, 48, 72, 96, 192).
 * - `flat`: the nine flat shapes of the first design, on a 40×40 grid, with two white pill eyes.
 *
 * Nothing here knows a colour: the body is the Bot's colour and its form is black and white at
 * low alpha over it (./still.ts PAINT), so one drawing serves every colour in both themes.
 */
import type { AvatarFamily, AvatarShapeId, FlatShapeId, PixelShapeId } from "@open-bots/bot-kit/domain";

import { PIXEL_DRAWN } from "./generated/pixel.ts";

export interface Eyes {
  /** The centre of each eye at rest, left then right, in grid units. */
  readonly at: readonly [readonly [number, number], readonly [number, number]];
  readonly w: number;
  readonly h: number;
  /** Corner radius: 0 is a pixel eye, half the width a pill. */
  readonly r: number;
  /** Both eyes turn together: degrees about a point. */
  readonly tilt?: readonly [number, number, number];
  /** Ink eyes with a white glint in the top corner (the pixel family); else white eyes. */
  readonly ink?: true;
}

/** The body's form, as paths in grid units drawn over its colour (./still.ts PAINT says how strong). */
export interface Paint {
  /** The side away from the light (bottom right) and the underside. */
  readonly shade: string;
  /** A band just inside the edge that faces the light (top left). */
  readonly light: string;
  /** Half-cell flecks, light and dark, inside the silhouette. Static: the grain moves with the body. */
  readonly grain: { readonly light: string; readonly dark: string };
}

export interface Character {
  readonly family: AvatarFamily;
  /** The side of the square grid the art is drawn on; also the avatar's viewBox. */
  readonly box: number;
  /** The body as an SVG path. */
  readonly d: string;
  /** A stroke in the body's colour with round joins, which rounds the body's corners. */
  readonly round?: number;
  /** The pixel family's form over the body. */
  readonly paint?: Paint;
  readonly eyes: Eyes;
}

export const PIXEL_BOX = 24;
export const FLAT_BOX = 40;

/** The share of half-cells that carry a light fleck, and as many a dark one. */
const GRAIN_SHARE = 0.08;

/** A deterministic number in [0, 1) for an integer. */
function noise(n: number): number {
  let t = (n + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const seedOf = (id: string) => [...id].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0, 2166136261);

/**
 * The grain: light and dark flecks half a cell wide, on a share of the body's half-cells picked by
 * a noise seeded with the character's id, so it is the same on every screen and never moves.
 * Each row's flecks are runs, one small rectangle per run: cheap to build and to draw.
 */
function grainOf(id: string, rows: ReadonlyArray<string>): Paint["grain"] {
  const seed = seedOf(id);
  const flecks = (pick: (n: number) => boolean) => {
    let d = "";
    for (let y = 0; y < PIXEL_BOX * 2; y += 1) {
      for (let x = 0; x < PIXEL_BOX * 2; ) {
        const fleck = (at: number) => rows[y >> 1]?.[at >> 1] === "#" && pick(noise(seed + y * 997 + at * 31));
        if (!fleck(x)) {
          x += 1;
          continue;
        }
        let end = x + 1;
        while (end < PIXEL_BOX * 2 && fleck(end)) end += 1;
        d += `M${x / 2} ${y / 2}h${(end - x) / 2}v.5h-${(end - x) / 2}z`;
        x = end;
      }
    }
    return d;
  };
  return { light: flecks((n) => n < GRAIN_SHARE), dark: flecks((n) => n > 1 - GRAIN_SHARE) };
}

/** The eyes at rest: two cells wide, three tall. */
const EYE_W = 2;
const EYE_H = 3;

function pixel(id: PixelShapeId): Character {
  const { rows, d, shade, light, eyes } = PIXEL_DRAWN[id];
  const [left, right, row] = eyes;
  const centre = (column: number) => [column + EYE_W / 2, row + EYE_H / 2] as const;
  return { family: "pixel", box: PIXEL_BOX, d, paint: { shade, light, grain: grainOf(id, rows) }, eyes: { at: [centre(left), centre(right)], w: EYE_W, h: EYE_H, r: 0, ink: true } };
}
/** A pill eye, 4 by 9, by its top left corner as the first design gave it. */
const pills = (xs: readonly [number, number], y: number, tilt?: readonly [number, number, number]): Eyes => ({
  at: [[xs[0] + 2, y + 4.5], [xs[1] + 2, y + 4.5]],
  w: 4,
  h: 9,
  r: 2,
  ...(tilt ? { tilt } : {}),
});

const FLAT: Readonly<Record<FlatShapeId, Character>> = {
  squircle: { family: "flat", box: FLAT_BOX, d: "M20 1c14 0 19 5 19 19s-5 19-19 19S1 34 1 20 6 1 20 1z", eyes: pills([13, 23], 14) },
  circle: { family: "flat", box: FLAT_BOX, d: "M20 1a19 19 0 1 1 0 38a19 19 0 1 1 0-38z", eyes: pills([14, 22], 13, [10, 20, 18]) },
  arch: { family: "flat", box: FLAT_BOX, d: "M3 19a17 17 0 0 1 34 0v16a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z", eyes: pills([13.5, 22.5], 15) },
  pill: { family: "flat", box: FLAT_BOX, d: "M20 1a15 15 0 0 1 15 15v8a15 15 0 0 1-30 0v-8A15 15 0 0 1 20 1z", eyes: pills([14, 22], 13) },
  flower: {
    family: "flat",
    box: FLAT_BOX,
    d: "M20 1a7 7 0 0 1 6.2 3.8A7 7 0 0 1 35.2 13.8 7 7 0 0 1 35.2 26.2 7 7 0 0 1 26.2 35.2 7 7 0 0 1 13.8 35.2 7 7 0 0 1 4.8 26.2 7 7 0 0 1 4.8 13.8 7 7 0 0 1 13.8 4.8 7 7 0 0 1 20 1z",
    eyes: pills([13.5, 22.5], 14),
  },
  drop: { family: "flat", box: FLAT_BOX, d: "M20 1.5c6 8.5 16 15.5 16 24.5a16 13 0 0 1-32 0c0-9 10-16 16-24.5z", eyes: pills([14, 22], 19, [-12, 20, 24]) },
  hexagon: { family: "flat", box: FLAT_BOX, d: "M20 4l14 8v16l-14 8-14-8V12z", round: 5, eyes: pills([14, 22], 14) },
  triangle: { family: "flat", box: FLAT_BOX, d: "M20 6l15 28H5z", round: 6, eyes: { at: [[16, 25], [24, 25]], w: 5.2, h: 5.2, r: 2.6 } },
  blob: { family: "flat", box: FLAT_BOX, d: "M12 36a10 10 0 0 1-2.5-19.7A11 11 0 0 1 30.6 13 9.5 9.5 0 0 1 29 36z", eyes: pills([14, 22], 19, [8, 20, 24]) },
};

/**
 * A record whose values are made on first read and kept: a page drawing three characters makes
 * three grains, not twenty.
 */
function lazily<K extends string, V>(makers: Readonly<Record<K, () => V>>): Readonly<Record<K, V>> {
  const out = {} as Record<K, V>;
  for (const key in makers) {
    Object.defineProperty(out, key, {
      enumerable: true,
      configurable: true,
      get: () => {
        const value = makers[key]();
        Object.defineProperty(out, key, { enumerable: true, value });
        return value;
      },
    });
  }
  return out;
}

const pixelIds = Object.keys(PIXEL_DRAWN) as ReadonlyArray<PixelShapeId>;
const PIXEL: Readonly<Record<PixelShapeId, Character>> = lazily(Object.fromEntries(pixelIds.map((id) => [id, () => pixel(id)])) as Record<PixelShapeId, () => Character>);

export const CHARACTERS: { readonly pixel: Readonly<Record<PixelShapeId, Character>>; readonly flat: Readonly<Record<FlatShapeId, Character>> } = { pixel: PIXEL, flat: FLAT };

/** Every character of both families by its id (ids never repeat across families). */
export const CHARACTER: Readonly<Record<AvatarShapeId, Character>> = lazily({
  ...(Object.fromEntries(pixelIds.map((id) => [id, () => PIXEL[id]])) as Record<PixelShapeId, () => Character>),
  ...(Object.fromEntries(Object.entries(FLAT).map(([id, character]) => [id, () => character])) as Record<FlatShapeId, () => Character>),
});

/** The pixel art's cells, for tests that check the grid itself. */
export const PIXEL_ROWS: Readonly<Record<PixelShapeId, ReadonlyArray<string>>> = Object.fromEntries(pixelIds.map((id) => [id, PIXEL_DRAWN[id].rows])) as Readonly<Record<PixelShapeId, ReadonlyArray<string>>>;
