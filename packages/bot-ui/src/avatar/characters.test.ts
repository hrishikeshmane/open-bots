import { BOT_COLORS } from "@open-bots/bot-kit/bots";
import { AVATAR_COUNTERPARTS, AVATAR_FAMILIES, AVATAR_FAMILY } from "@open-bots/bot-kit/domain";
import { describe, expect, it } from "vite-plus/test";

import { outline } from "./art";
import { CHARACTER, CHARACTERS, PIXEL_BOX, PIXEL_ROWS } from "./characters";
import { MOTION, AVATAR_STATES, poseOf } from "./motion";
import { EYE_COLOR, EYE_INK, eyeRect, glintRect, happyEyes, PAINT, stillFor, stillMarkup } from "./still";

const pixels = AVATAR_FAMILIES.pixel;
const cellsOf = (rows: ReadonlyArray<string>) => rows.join("").split("#").length - 1;

describe("the characters", () => {
  it("draws every character either family names, and nothing else", () => {
    expect(Object.keys(CHARACTERS.pixel).toSorted()).toEqual([...AVATAR_FAMILIES.pixel].toSorted());
    expect(Object.keys(CHARACTERS.flat).toSorted()).toEqual([...AVATAR_FAMILIES.flat].toSorted());
    for (const [id, character] of Object.entries(CHARACTER)) expect(CHARACTER[AVATAR_COUNTERPARTS[id as keyof typeof CHARACTER]].family, id).not.toBe(character.family);
    expect(AVATAR_FAMILIES[AVATAR_FAMILY].length).toBeGreaterThan(0);
  });

  it("has twenty pixel characters on a 24×24 grid, no two alike", () => {
    expect(pixels).toHaveLength(20);
    expect(PIXEL_BOX).toBe(24);
    for (const id of pixels) {
      const rows = PIXEL_ROWS[id];
      expect(rows, id).toHaveLength(PIXEL_BOX);
      for (const row of rows) expect(row, id).toMatch(/^[.#]{24}$/);
      // A character is a body, not a speck and not a filled square.
      expect(cellsOf(rows), id).toBeGreaterThanOrEqual(150);
      expect(cellsOf(rows), id).toBeLessThanOrEqual(440);
    }
    expect(new Set(pixels.map((id) => PIXEL_ROWS[id].join("\n"))).size).toBe(pixels.length);
  });

  it("keeps a pixel character's eyes on its body in every pose it can hold, look and blink", () => {
    for (const id of pixels) {
      const rows = PIXEL_ROWS[id];
      const on = (x: number, y: number) => rows[y]?.[x] === "#";
      const character = CHARACTER[id];
      const covered = (rect: { x: number; y: number; w: number; h: number }, dx: number, dy: number, label: string) => {
        for (let x = rect.x + dx; x < rect.x + dx + rect.w; x += 1) for (let y = rect.y + dy; y < rect.y + dy + rect.h; y += 1) expect(on(x, y), `${id} ${label} at ${x},${y}`).toBe(true);
      };
      const looks = [[0, 0], [-1, 0], [1, 0], [0, 1], [-1, 1], [1, 1]] as const;
      for (const index of [0, 1] as const) {
        for (const [dx, dy] of looks) covered(eyeRect(character, index, MOTION.pixel.eyes.open), dx, dy, "open");
        for (const name of ["half", "shut", "wide", "low", "dash"] as const) covered(eyeRect(character, index, MOTION.pixel.eyes[name]), 0, 0, name);
        for (const [dx, dy] of looks) covered(eyeRect(character, index, MOTION.pixel.eyes.low), dx, dy, "low");
      }
      for (const [, x, y] of happyEyes(character).d.matchAll(/M(-?[\d.]+) (-?[\d.]+)/g)) expect(on(Number(x), Number(y)), `${id} happy at ${x},${y}`).toBe(true);
    }
  });

  it("keeps the pixel family on whole cells: bodies, eyes and every state's pose", () => {
    for (const id of pixels) {
      for (const [, x, y] of CHARACTER[id].d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) expect(Number.isInteger(Number(x)) && Number.isInteger(Number(y)), id).toBe(true);
    }
    for (const state of AVATAR_STATES) {
      const pose = poseOf("pixel", state);
      for (const value of [pose.x, pose.y, pose.lookX, pose.lookY]) expect(Number.isInteger(value), state).toBe(true);
      expect([pose.sx, pose.sy, pose.rot]).toEqual([1, 1, 0]);
    }
  });
});

/**
 * Which quarter-cells a path of closed rectilinear loops covers (the pixel family's paths), by a
 * nonzero scanline through each quarter-cell's centre: a set of "x,y" keys, in half-cell units.
 */
function covered(d: string): ReadonlySet<string> {
  // Vertical edges as [x, top, bottom, direction], from a path of M, L, h, v and z.
  const edges: Array<readonly [number, number, number, 1 | -1]> = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  const to = (nx: number, ny: number) => {
    if (nx === x && ny !== y) edges.push([x, Math.min(y, ny), Math.max(y, ny), ny > y ? 1 : -1]);
    [x, y] = [nx, ny];
  };
  for (const [, command, args] of d.matchAll(/([MLhvzZ])([^MLhvzZ]*)/g)) {
    const n = (args ?? "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (command === "M") [x, y, startX, startY] = [n[0]!, n[1]!, n[0]!, n[1]!];
    else if (command === "L") to(n[0]!, n[1]!);
    else if (command === "h") to(x + n[0]!, y);
    else if (command === "v") to(x, y + n[0]!);
    else to(startX, startY);
  }
  const out = new Set<string>();
  for (let row = 0; row < PIXEL_BOX * 2; row += 1) {
    const line = row / 2 + 0.25;
    const crossings = edges.filter(([, top, bottom]) => top <= line && bottom > line).map(([x, , , direction]) => [x, direction] as const).toSorted((p, q) => p[0] - q[0]);
    let winding = 0;
    crossings.forEach(([edge, direction], index) => {
      winding += direction;
      const next = crossings[index + 1]?.[0];
      if (winding !== 0 && next !== undefined) for (let column = Math.ceil((edge - 0.25) * 2); column / 2 + 0.25 < next; column += 1) out.add(`${column},${row}`);
    });
  }
  return out;
}

/** WCAG contrast of two hex colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [high, low] = [luminance(a), luminance(b)].toSorted((p, q) => q - p);
  return (high! + 0.05) / (low! + 0.05);
}

describe("the pixel family's form and eyes", () => {
  it("keeps the shadow, the light and the grain inside the silhouette: none of it ever falls on the page", () => {
    // (The scanline itself: one cell is four quarter-cells, and a hole is left out.)
    expect(covered("M0 0L1 0L1 1L0 1Z")).toEqual(new Set(["0,0", "1,0", "0,1", "1,1"]));
    expect(covered("M0 0L3 0L3 3L0 3ZM1 1L1 2L2 2L2 1Z").size).toBe(36 - 4);
    expect(covered("M1 .5h1.5v.5h-1.5z")).toEqual(new Set(["2,1", "3,1", "4,1"]));
    for (const id of pixels) {
      const rows = PIXEL_ROWS[id];
      const paint = CHARACTER[id].paint!;
      for (const [name, d] of [["shade", paint.shade], ["light", paint.light], ["grain light", paint.grain.light], ["grain dark", paint.grain.dark]] as const) {
        const cells = covered(d);
        expect(cells.size, `${id} ${name}`).toBeGreaterThan(0);
        // Every quarter-cell the layer covers is on a body cell.
        for (const key of cells) {
          const [x, y] = key.split(",").map(Number) as [number, number];
          expect(rows[y >> 1]?.[x >> 1], `${id} ${name} at ${x / 2},${y / 2}`).toBe("#");
        }
      }
    }
  });

  it("is quiet: the grain covers a small share of the body, light and dark in equal measure, and stays faint", () => {
    for (const id of pixels) {
      const rows = PIXEL_ROWS[id];
      const share = (d: string) => covered(d).size / (cellsOf(rows) * 4);
      const { light, dark } = CHARACTER[id].paint!.grain;
      for (const d of [light, dark]) expect(share(d), id).toBeGreaterThan(0.04);
      for (const d of [light, dark]) expect(share(d), id).toBeLessThan(0.12);
    }
    expect(PAINT.grain).toBeLessThanOrEqual(0.12);
    expect(PAINT.shade).toBeLessThanOrEqual(0.25);
    expect(PAINT.light).toBeLessThanOrEqual(0.25);
  });

  it("gives every colour ink eyes that stand out from the body, the same in light and dark", () => {
    // The body is the Bot's colour in both themes and the eyes sit on it, never on the page.
    for (const color of BOT_COLORS) expect(contrast(color.hex, EYE_INK), color.id).toBeGreaterThanOrEqual(3.5);
    // The glint is white on ink.
    expect(EYE_COLOR).toBe("#fff");
    expect(contrast(EYE_INK, "#ffffff")).toBeGreaterThan(15);
    for (const id of pixels) {
      expect(CHARACTER[id].eyes.ink, id).toBe(true);
      for (const index of [0, 1] as const) {
        const [eye, glint] = [eyeRect(CHARACTER[id], index, MOTION.pixel.eyes.open), glintRect(CHARACTER[id], index, MOTION.pixel.eyes.open)];
        expect(glint.x >= eye.x && glint.x + glint.w <= eye.x + eye.w && glint.y >= eye.y && glint.y + glint.h <= eye.y + eye.h, id).toBe(true);
      }
    }
    expect(stillMarkup(stillFor("kit", null))).toContain(`fill="${EYE_INK}"`);
    expect(stillMarkup(stillFor("kit", "idle")).match(/fill="#fff"\/>/g)).toHaveLength(2);
    // Shut, a glint would float in mid-air.
    expect(stillMarkup(stillFor("kit", "asleep")).match(/<rect [^>]*fill="#fff"/g)).toBeNull();
  });
});

describe("a grid's outline", () => {
  const area = (loop: ReadonlyArray<readonly [number, number]>) => loop.reduce((sum, [x, y], index) => sum + x * loop[(index + 1) % loop.length]![1] - loop[(index + 1) % loop.length]![0] * y, 0) / 2;

  it("encloses exactly the filled cells, holes left out", () => {
    for (const id of pixels) {
      const total = outline(PIXEL_ROWS[id]).reduce((sum, loop) => sum + area(loop), 0);
      expect(total, id).toBe(cellsOf(PIXEL_ROWS[id]));
    }
  });

  it("is one loop of corners for a square, and winds a hole the other way", () => {
    expect(outline(["##", "##"])).toEqual([[[0, 0], [2, 0], [2, 2], [0, 2]]]);
    const ring = outline(["###", "#.#", "###"]);
    expect(ring.map(area).toSorted()).toEqual([-1, 9]);
  });
});

describe("the still drawing", () => {
  it("is the README character at rest: one body in the Bot's colour and two white eyes", () => {
    const squircle = stillMarkup(stillFor("squircle", null));
    expect(squircle).toContain('d="M20 1c14 0 19 5 19 19s-5 19-19 19S1 34 1 20 6 1 20 1z" fill="currentColor"');
    expect(squircle.match(/<rect /g)).toHaveLength(2);
    expect(squircle).toContain('<rect x="13" y="14" width="4" height="9" rx="2" fill="#fff"/>');
    expect(stillMarkup(stillFor("circle", null))).toContain('transform="rotate(10 20 18)"');
    expect(stillMarkup(stillFor("hexagon", null))).toContain('stroke-width="5" stroke-linejoin="round"');
  });

  it("wears each state's face: every state differs from rest but idle", () => {
    for (const shape of ["kit", "squircle"] as const) {
      const rest = stillMarkup(stillFor(shape, null));
      expect(stillMarkup(stillFor(shape, "idle"))).toBe(rest);
      const faces = AVATAR_STATES.filter((state) => state !== "idle").map((state) => stillMarkup(stillFor(shape, state)));
      expect(new Set([rest, ...faces]).size).toBe(faces.length + 1);
    }
  });
});
