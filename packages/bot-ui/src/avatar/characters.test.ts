import { AVATAR_COUNTERPARTS, AVATAR_FAMILIES, AVATAR_FAMILY } from "@open-bots/bot-kit/domain";
import { describe, expect, it } from "vite-plus/test";

import { CHARACTER, CHARACTERS, outline, PIXEL_BOX, PIXEL_ROWS } from "./characters";
import { MOTION, AVATAR_STATES, poseOf } from "./motion";
import { eyeRect, happyEyes, stillFor, stillMarkup } from "./still";

const pixels = AVATAR_FAMILIES.pixel;
const cellsOf = (rows: ReadonlyArray<string>) => rows.join("").split("#").length - 1;

describe("the characters", () => {
  it("draws every character either family names, and nothing else", () => {
    expect(Object.keys(CHARACTERS.pixel).toSorted()).toEqual([...AVATAR_FAMILIES.pixel].toSorted());
    expect(Object.keys(CHARACTERS.flat).toSorted()).toEqual([...AVATAR_FAMILIES.flat].toSorted());
    for (const [id, character] of Object.entries(CHARACTER)) expect(CHARACTER[AVATAR_COUNTERPARTS[id as keyof typeof CHARACTER]].family, id).not.toBe(character.family);
    expect(AVATAR_FAMILIES[AVATAR_FAMILY].length).toBeGreaterThan(0);
  });

  it("has twenty pixel characters on a 12×12 grid, no two alike", () => {
    expect(pixels).toHaveLength(20);
    for (const id of pixels) {
      const rows = PIXEL_ROWS[id];
      expect(rows, id).toHaveLength(PIXEL_BOX);
      for (const row of rows) expect(row, id).toMatch(/^[.#]{12}$/);
      // A character is a body, not a speck and not a filled square.
      expect(cellsOf(rows), id).toBeGreaterThanOrEqual(50);
      expect(cellsOf(rows), id).toBeLessThanOrEqual(110);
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
        for (const name of ["shut", "wide", "low", "dash"] as const) covered(eyeRect(character, index, MOTION.pixel.eyes[name]), 0, 0, name);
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
