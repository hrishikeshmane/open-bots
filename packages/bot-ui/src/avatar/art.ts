/**
 * The pixel family's drawings, as data: each character a few shapes (ellipses, rounded rectangles,
 * polygons) in grid units, filled cell by cell on a 24×24 grid, so a curve is a clean run of
 * pixels. The generator (./generate.mjs) turns them into ./generated/pixel.ts (each character's
 * cells, its body's outline and its form) and the app reads only that: none of this runs in a page.
 *
 * Change a drawing here, then run the generator and look at the sheet (docs/dev/avatars.md).
 */
import type { PixelShapeId } from "@open-bots/bot-kit/domain";

export const PIXEL_BOX = 24;

/** A shape in grid units: an ellipse (centre, radii), a rectangle (corners, corner radius), or a polygon. */
type Shape = { readonly e: readonly [number, number, number, number] } | { readonly r: readonly [number, number, number, number, number?] } | { readonly p: ReadonlyArray<readonly [number, number]> };

export interface PixelArt {
  /** The body: every cell whose centre is in one of `add` and none of `cut`. */
  readonly add: ReadonlyArray<Shape>;
  readonly cut?: ReadonlyArray<Shape>;
  /** Left and right are one drawing: only the left half is read, and the right is its mirror. */
  readonly mirror?: true;
  /** The eyes' top-left cells: [left column, right column, row]. */
  readonly eyes: readonly [number, number, number];
}

export const PIXEL_ART: Readonly<Record<PixelShapeId, PixelArt>> = {
  /** A chat bubble standing on its tail. */
  bubble: { add: [{ r: [2, 2.5, 22, 17.5, 5.5] }, { p: [[5, 15], [11.5, 15], [4, 22.5]] }], eyes: [7, 15, 8] },
  /** A robot: a bulb on a stalk, a bolt on each side, two feet. */
  antenna: {
    mirror: true,
    add: [{ r: [3, 7.4, 21, 20.6, 2] }, { r: [11, 3, 13, 7.4] }, { e: [12, 3, 2.4, 2.4] }, { r: [1, 11.6, 3, 16.4, 0.5] }, { r: [6, 20, 10, 23] }],
    eyes: [7, 15, 11],
  },
  /** A kitten: pointed ears. */
  kit: { mirror: true, add: [{ r: [2.4, 8.6, 21.6, 21.6, 4.8] }, { p: [[2.6, 13.4], [3.6, 2.4], [11, 9.6]] }], eyes: [7, 15, 13] },
  /** A bear cub: round ears. */
  cub: { mirror: true, add: [{ e: [12, 14, 10, 8.6] }, { e: [5, 6.2, 3.1, 3.1] }], eyes: [7, 15, 12] },
  /** A seed with two leaves. */
  sprout: { mirror: true, add: [{ e: [12, 15.5, 9, 7.5] }, { r: [11, 4, 13, 9] }, { p: [[11.6, 5.4], [8.6, 2], [4, 2], [6, 5.2], [10.6, 7]] }], eyes: [7, 15, 13] },
  /** A rice ball. */
  onigiri: { mirror: true, add: [{ p: [[10, 2.6], [14, 2.6], [22.4, 17], [22.4, 20], [20, 22.4], [4, 22.4], [1.6, 20], [1.6, 17]] }], eyes: [8, 14, 13] },
  /** A little ghost on three feet. */
  wisp: { mirror: true, add: [{ r: [4.6, 1.9, 19.4, 19.2, 7.4] }, { r: [4.6, 9.6, 19.4, 20.4] }, { e: [7, 20.2, 2.5, 2.5] }, { e: [12, 20.2, 2.4, 2.5] }, { e: [4.1, 14.4, 1.5, 2] }], eyes: [8, 14, 9] },
  /** A flying saucer on two legs. */
  saucer: { mirror: true, add: [{ e: [12, 9.5, 6.2, 5.5] }, { e: [12, 14.2, 11.4, 3.8] }, { p: [[7, 16], [8.6, 16], [5.6, 22], [4, 22]] }], eyes: [9, 13, 8] },
  /** An acorn under its cap. */
  acorn: { mirror: true, add: [{ e: [12, 8.4, 10, 4.6] }, { r: [11, 1, 13, 4.5] }, { e: [12, 14, 8, 8.4] }, { p: [[9, 20], [15, 20], [12, 23.6]] }], cut: [{ r: [0, 12.2, 4.6, 13.2] }], eyes: [8, 14, 14] },
  /** A mushroom; the face is on the cap. */
  mushroom: { mirror: true, add: [{ e: [12, 11, 11, 8.2] }, { r: [8.4, 12, 15.6, 22.6, 2] }], cut: [{ r: [0, 13.4, 8, 24] }], eyes: [8, 14, 7] },
  /** A squat block of tofu. */
  tofu: { mirror: true, add: [{ r: [2, 5, 22, 20.4, 2.6] }], eyes: [7, 15, 10] },
  /** A bunny with one floppy ear. */
  bunny: { add: [{ e: [12, 16, 9.6, 7] }, { r: [6, 0.8, 9.8, 12, 1.9] }, { p: [[14, 10], [15, 4.4], [19, 2], [22.6, 2.6], [18.6, 6], [17.4, 10]] }], eyes: [8, 14, 14] },
  /** A fish, tail to the right. */
  fish: { add: [{ e: [10, 12, 8.6, 6.6] }, { p: [[16, 12], [23.4, 5.6], [23.4, 18.4]] }, { p: [[6.6, 6.6], [11, 2.6], [13.4, 6.6]] }], eyes: [5, 10, 10] },
  /** An octopus on four arms. */
  octo: { mirror: true, add: [{ e: [12, 9.6, 9.4, 8] }, { r: [3.4, 10, 20.6, 16.6, 2] }, { p: [[3.6, 14.6], [7.2, 14.6], [4.6, 21.6], [1.2, 22.4]] }, { r: [8.4, 15, 11, 23, 1.3] }], eyes: [8, 14, 9] },
  /** A crab with its claws up. */
  crab: {
    mirror: true,
    add: [{ e: [12, 15.4, 8.6, 4.8] }, { e: [3.8, 5.8, 2.9, 2.9] }, { p: [[3.4, 7.7], [5.3, 7.2], [7.2, 12.5], [5.3, 13.4]] }, { p: [[3.8, 17.3], [5.3, 16.8], [3.4, 21.1], [2.2, 20.6]] }, { p: [[6.2, 18.7], [7.7, 18.7], [6.5, 22.1], [5, 21.8]] }],
    cut: [{ p: [[4.3, 6], [4.8, 1], [8.2, 3.8]] }],
    eyes: [8, 14, 12],
  },
  /** A bat with its wings out. */
  bat: { mirror: true, add: [{ e: [12, 12, 5.6, 6.2] }, { p: [[7.6, 8], [8, 2.6], [11, 6.6]] }, { p: [[7, 9], [1, 6], [0.6, 14.4], [3, 12.6], [4.6, 16.4], [7.6, 15]] }], eyes: [8, 14, 10] },
  /** A cactus with two arms. */
  cactus: { add: [{ r: [7.6, 2.6, 16.4, 22.4, 4.4] }, { r: [2.4, 6.4, 5.8, 14.4, 1.7] }, { r: [4, 11.2, 9, 14.4] }, { r: [18.2, 9.4, 21.6, 17.2, 1.7] }, { r: [15, 14, 20, 17.2] }], eyes: [9, 13, 9] },
  /** A cloud. */
  cloud: { add: [{ e: [8, 15, 6, 5] }, { e: [14, 11, 7, 6.5] }, { e: [18.5, 15.5, 4.5, 4.5] }, { r: [3, 14, 22, 20, 3] }], eyes: [8, 14, 13] },
  /** A steaming mug. */
  mug: { add: [{ r: [3, 6, 18, 22, 2] }, { r: [17, 9, 22.6, 19, 2.6] }, { p: [[7, 1], [8.4, 1], [9.4, 4.4], [8, 4.4]] }, { r: [12, 1, 13.4, 4.4] }], cut: [{ r: [18, 11.6, 20.6, 16.4, 1] }], eyes: [7, 12, 12] },
  /** A rocket on its fins, with a flame. */
  rocket: { mirror: true, add: [{ e: [12, 11, 5.6, 9.6] }, { p: [[6.8, 14], [3, 20], [3, 22], [7.6, 19]] }, { p: [[10, 20], [14, 20], [12, 24]] }], eyes: [9, 13, 9] },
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
    const out = edges.get(key);
    if (out === undefined) edges.set(key, [to]);
    else out.push(to);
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

/** A grid's outline as an SVG path. */
export const pathOf = (rows: ReadonlyArray<string>) =>
  outline(rows)
    .map((loop) => `M${loop.map(([x, y]) => `${x} ${y}`).join("L")}Z`)
    .join("");

const inPolygon = (points: ReadonlyArray<readonly [number, number]>, x: number, y: number) => {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i]!;
    const [xj, yj] = points[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

const inShape = (shape: Shape, x: number, y: number): boolean => {
  if ("e" in shape) {
    const [cx, cy, rx, ry] = shape.e;
    return ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  }
  if ("r" in shape) {
    const [x0, y0, x1, y1, radius = 0] = shape.r;
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const [cx, cy] = [Math.min(Math.max(x, x0 + radius), x1 - radius), Math.min(Math.max(y, y0 + radius), y1 - radius)];
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius * radius;
  }
  return inPolygon(shape.p, x, y);
};

/** The body's cells: a row of `#` and `.` per grid row. */
export function cellsOf(art: PixelArt): ReadonlyArray<string> {
  return Array.from({ length: PIXEL_BOX }, (_, y) =>
    Array.from({ length: PIXEL_BOX }, (_, column) => {
      const x = art.mirror && column >= PIXEL_BOX / 2 ? PIXEL_BOX - 1 - column : column;
      const [u, v] = [x + 0.5, y + 0.5];
      return art.add.some((shape) => inShape(shape, u, v)) && !(art.cut ?? []).some((shape) => inShape(shape, u, v)) ? "#" : ".";
    }).join(""),
  );
}

/** How far in from the edge the shadow and the light reach, in cells. */
/** How far in from the edge the shadow and the light reach, in cells. */
const SHADE_DEPTH = 2;
const LIGHT_DEPTH = 2;

/** The body's form from its cells alone, the same light on every character: a shadow side and an underside (bottom right), and a band of light just inside the top-left edge. */
export function formOf(rows: ReadonlyArray<string>): { readonly shade: string; readonly light: string } {
  const on = (x: number, y: number) => rows[y]?.[x] === "#";
  const where = (test: (x: number, y: number) => boolean) => rows.map((row, y) => [...row].map((_, x) => (on(x, y) && test(x, y) ? "#" : ".")).join(""));
  const shade = (x: number, y: number) => !on(x + SHADE_DEPTH, y + SHADE_DEPTH) || !on(x, y + SHADE_DEPTH);
  const lit = (x: number, y: number) => !shade(x, y) && y < PIXEL_BOX * 0.55 && (!on(x - LIGHT_DEPTH, y - LIGHT_DEPTH) || !on(x, y - LIGHT_DEPTH));
  return { shade: pathOf(where(shade)), light: pathOf(where(lit)) };
}

/** The text of ./generated/pixel.ts: each character's cells, its body's outline, its form and its eyes. */
export function pixelFile(): string {
  const drawn = Object.fromEntries(
    Object.entries(PIXEL_ART).map(([id, art]) => {
      const rows = cellsOf(art);
      return [id, { rows, d: pathOf(rows), ...formOf(rows), eyes: art.eyes }];
    }),
  );
  return `// Written by ../generate.mjs from ../art.ts: each pixel character's cells, its body's outline, its form and its eyes. Do not edit.
import type { PixelShapeId } from "@open-bots/bot-kit/domain";

export interface Drawn {
  readonly rows: ReadonlyArray<string>;
  readonly d: string;
  readonly shade: string;
  readonly light: string;
  /** The eyes' top-left cells: [left column, right column, row]. */
  readonly eyes: readonly [number, number, number];
}

export const PIXEL_DRAWN: Readonly<Record<PixelShapeId, Drawn>> = ${JSON.stringify(drawn, null, 2)};
`;
}
