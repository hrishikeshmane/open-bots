/**
 * Every OpenBots character, as data: the one source the still drawing (./still.ts), the Lottie
 * generator (./generate.mjs) and the phone's copy all read. Two families (bot-kit `AVATAR_FAMILY`
 * picks the one the product ships):
 *
 * - `pixel`: twenty chunky creatures and objects of our own, each a 12×12 grid of body cells with
 *   two white eyes one cell wide and two tall. 12 divides the sizes the app draws most (24, 36, 48,
 *   72, 96, 192), so a cell is a whole number of screen pixels there.
 * - `flat`: the nine flat shapes of the first design, on a 40×40 grid, with two white pill eyes.
 *
 * A character is one body in the Bot's colour and two eyes; nothing else is drawn.
 */
import type { AvatarFamily, AvatarShapeId, FlatShapeId, PixelShapeId } from "@open-bots/bot-kit/domain";

export interface Eyes {
  /** The centre of each eye at rest, left then right, in grid units. */
  readonly at: readonly [readonly [number, number], readonly [number, number]];
  readonly w: number;
  readonly h: number;
  /** Corner radius: 0 is a pixel eye, half the width a pill. */
  readonly r: number;
  /** Both eyes turn together: degrees about a point. */
  readonly tilt?: readonly [number, number, number];
}

export interface Character {
  readonly family: AvatarFamily;
  /** The side of the square grid the art is drawn on; also the avatar's viewBox. */
  readonly box: number;
  /** The body as an SVG path. */
  readonly d: string;
  /** A stroke in the body's colour with round joins, which rounds the body's corners. */
  readonly round?: number;
  readonly eyes: Eyes;
}

export const PIXEL_BOX = 12;
export const FLAT_BOX = 40;

/** Twelve rows of twelve cells, `#` for a body cell; the eyes' top cells sit at `eyes`: [left column, right column, row]. */
interface PixelArt {
  readonly rows: ReadonlyArray<string>;
  readonly eyes: readonly [number, number, number];
}

const PIXEL_ART: Readonly<Record<PixelShapeId, PixelArt>> = {
  /** A chat bubble standing on its tail. */
  bubble: {
    rows: ["............", "..########..", ".##########.", ".##########.", ".##########.", ".##########.", ".##########.", ".##########.", "..########..", "..###.......", "..##........", "..#........."],
    eyes: [4, 7, 4],
  },
  /** A robot: a bulb on a stalk, a bolt on each side, two feet. */
  antenna: {
    rows: ["....####....", "....####....", ".....##.....", ".##########.", ".##########.", "############", "############", "############", ".##########.", ".##########.", ".##########.", "..###..###.."],
    eyes: [4, 7, 5],
  },
  /** A kitten: pointed ears and whiskers. */
  kit: {
    rows: ["............", ".#........#.", ".##......##.", ".###....###.", ".##########.", ".##########.", ".##########.", "############", ".##########.", ".##########.", "..########..", "............"],
    eyes: [4, 7, 5],
  },
  /** A bear cub: square ears and round cheeks. */
  cub: {
    rows: ["............", ".##......##.", ".##......##.", "..########..", ".##########.", "############", "############", "############", ".##########.", ".##########.", "..########..", "............"],
    eyes: [4, 7, 5],
  },
  /** A seed with two leaves. */
  sprout: {
    rows: ["...##..##...", "....####....", ".....##.....", ".....##.....", "..########..", ".##########.", ".##########.", ".##########.", ".##########.", ".##########.", "..########..", "............"],
    eyes: [4, 7, 6],
  },
  /** A rice ball. */
  onigiri: {
    rows: ["............", ".....##.....", "....####....", "...######...", "...######...", "..########..", "..########..", ".##########.", ".##########.", "############", "############", ".##########."],
    eyes: [4, 7, 6],
  },
  /** A little ghost on three feet. */
  wisp: {
    rows: ["............", "...######...", "..########..", ".##########.", ".##########.", ".##########.", ".##########.", ".##########.", ".##########.", ".##########.", ".##########.", ".##..##..##."],
    eyes: [4, 7, 4],
  },
  /** A flying saucer on two legs. */
  saucer: {
    rows: ["............", "............", "...######...", "..########..", "..########..", "..########..", "############", "############", ".##########.", "...#....#...", "..#......#..", "............"],
    eyes: [4, 7, 3],
  },
  /** An acorn under its cap. */
  acorn: {
    rows: [".....##.....", ".....##.....", "..########..", ".##########.", ".##########.", "..########..", "..########..", "..########..", "..########..", "...######...", "....####....", ".....##....."],
    eyes: [4, 7, 6],
  },
  /** A mushroom; the face is on the cap. */
  mushroom: {
    rows: ["............", "...######...", "..########..", ".##########.", "############", "############", "############", "....####....", "....####....", "....####....", "...######...", "............"],
    eyes: [4, 7, 4],
  },
  /** A squat block of tofu. */
  tofu: {
    rows: ["............", "............", ".##########.", "############", "############", "############", "############", "############", "############", ".##########.", "............", "............"],
    eyes: [4, 7, 5],
  },
  /** A bunny with one floppy ear. */
  bunny: {
    rows: ["...##.......", "...##...###.", "...##..###..", "...##..##...", "..########..", ".##########.", ".##########.", ".##########.", ".##########.", ".##########.", "..########..", "............"],
    eyes: [4, 7, 6],
  },
  /** A fish, tail to the right. */
  fish: {
    rows: ["............", ".....##.....", "...#####...#", "..#######.##", ".###########", ".###########", ".###########", ".###########", "..#######.##", "...#####...#", "............", "............"],
    eyes: [3, 6, 5],
  },
  /** An octopus on four arms. */
  octo: {
    rows: ["............", "...######...", "..########..", ".##########.", ".##########.", ".##########.", ".##########.", ".##########.", "############", "##.##..##.##", "#..#....#..#", "............"],
    eyes: [4, 7, 4],
  },
  /** A crab with its claws up. */
  crab: {
    rows: ["............", "#.#......#.#", "###......###", ".#........#.", ".##########.", "############", "############", "############", ".##########.", ".#.#....#.#.", "#..#....#..#", "............"],
    eyes: [4, 7, 5],
  },
  /** A bat with its wings out. */
  bat: {
    rows: ["............", "...#....#...", "...##..##...", "#..######..#", "##.######.##", "############", "############", "##.######.##", "#..######..#", "....####....", "............", "............"],
    eyes: [4, 7, 5],
  },
  /** A cactus with two arms. */
  cactus: {
    rows: ["............", "...######...", "..########..", "#.########..", "#.########.#", "##########.#", "..##########", "..########..", "..########..", "..########..", "..########..", "............"],
    eyes: [4, 7, 4],
  },
  /** A cloud. */
  cloud: {
    rows: ["............", "............", "...####.....", "..######.##.", "..#########.", ".###########", "############", "############", "############", ".##########.", "............", "............"],
    eyes: [4, 7, 6],
  },
  /** A steaming mug. */
  mug: {
    rows: ["...#..#.....", "....#..#....", "............", ".########...", ".##########.", ".########.#.", ".########.#.", ".########.#.", ".##########.", ".########...", "..######....", "............"],
    eyes: [3, 6, 5],
  },
  /** A rocket on its fins, with a flame. */
  rocket: {
    rows: [".....##.....", "....####....", "...######...", "..########..", "..########..", "..########..", "..########..", "..########..", ".##########.", ".##.####.##.", ".#..####..#.", ".....##....."],
    eyes: [4, 7, 4],
  },
};

type Point = readonly [number, number];

/**
 * The outline of a grid of cells as closed loops of corner points, clockwise around the body and
 * counter-clockwise around a hole, so one nonzero fill draws it with no seams between cells.
 */
export function outline(rows: ReadonlyArray<string>): ReadonlyArray<ReadonlyArray<Point>> {
  const filled = (x: number, y: number) => rows[y]?.[x] === "#";
  const edges = new Map<string, Array<Point>>();
  const add = (from: Point, to: Point) => {
    const key = `${from[0]},${from[1]}`;
    edges.set(key, [...(edges.get(key) ?? []), to]);
  };
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      if (!filled(x, y)) continue;
      if (!filled(x, y - 1)) add([x, y], [x + 1, y]);
      if (!filled(x + 1, y)) add([x + 1, y], [x + 1, y + 1]);
      if (!filled(x, y + 1)) add([x + 1, y + 1], [x, y + 1]);
      if (!filled(x - 1, y)) add([x, y + 1], [x, y]);
    }
  });
  const loops: Array<Array<Point>> = [];
  for (const start of [...edges.keys()]) {
    while ((edges.get(start)?.length ?? 0) > 0) {
      const first = start.split(",").map(Number) as unknown as Point;
      const loop: Array<Point> = [];
      let at = first;
      let heading: Point = [0, 0];
      do {
        const out = edges.get(`${at[0]},${at[1]}`)!;
        // Where two cells touch only at a corner, turn right: each cell keeps its own loop.
        const pick = out.length === 1 ? 0 : Math.max(0, out.findIndex((to) => (to[0] - at[0]) * -heading[1] + (to[1] - at[1]) * heading[0] > 0));
        const to = out.splice(pick, 1)[0]!;
        const next: Point = [to[0] - at[0], to[1] - at[1]];
        if (next[0] !== heading[0] || next[1] !== heading[1]) loop.push(at);
        heading = next;
        at = to;
      } while (at[0] !== first[0] || at[1] !== first[1]);
      // The first point is a corner only if the loop turns there.
      const [a, b] = [loop[0]!, loop[1]!];
      const last = loop.at(-1)!;
      if ((a[0] - last[0]) * (b[1] - a[1]) === (a[1] - last[1]) * (b[0] - a[0])) loop.shift();
      loops.push(loop);
    }
  }
  return loops;
}

const pixelPath = (rows: ReadonlyArray<string>) =>
  outline(rows)
    .map((loop) => `M${loop.map(([x, y]) => `${x} ${y}`).join("L")}Z`)
    .join("");

function pixel(art: PixelArt): Character {
  const [left, right, row] = art.eyes;
  return { family: "pixel", box: PIXEL_BOX, d: pixelPath(art.rows), eyes: { at: [[left + 0.5, row + 1], [right + 0.5, row + 1]], w: 1, h: 2, r: 0 } };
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

const PIXEL = Object.fromEntries(Object.entries(PIXEL_ART).map(([id, art]) => [id, pixel(art)])) as Readonly<Record<PixelShapeId, Character>>;

export const CHARACTERS: { readonly pixel: Readonly<Record<PixelShapeId, Character>>; readonly flat: Readonly<Record<FlatShapeId, Character>> } = { pixel: PIXEL, flat: FLAT };

/** Every character of both families by its id (ids never repeat across families). */
export const CHARACTER: Readonly<Record<AvatarShapeId, Character>> = { ...PIXEL, ...FLAT };

/** The pixel art's rows, for tests that check the grid itself. */
export const PIXEL_ROWS: Readonly<Record<PixelShapeId, ReadonlyArray<string>>> = Object.fromEntries(Object.entries(PIXEL_ART).map(([id, art]) => [id, art.rows])) as Readonly<Record<PixelShapeId, ReadonlyArray<string>>>;
