// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as NodeFs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as NodePath from "node:path";

import { AVATAR_FAMILIES } from "@open-bots/bot-kit/domain";
import { describe, expect, it } from "vite-plus/test";

import { CHARACTER } from "./characters";
import { generatedFiles } from "./files";
import { BODY_CLASS, buildLottie, EDGE_CLASS, toBeziers } from "./lottie";
import { AVATAR_REACTIONS, AVATAR_STATES, MOTION } from "./motion";
import { segmentsOf } from "./segments";

const generated = NodePath.join(import.meta.dirname, "generated");
const everything = (node: unknown, visit: (object: Record<string, unknown>) => void) => {
  if (Array.isArray(node)) for (const item of node) everything(item, visit);
  else if (node !== null && typeof node === "object") {
    visit(node as Record<string, unknown>);
    for (const value of Object.values(node)) everything(value, visit);
  }
};

describe("the generated animations", () => {
  it("are current: the files on disk are what the generator writes (node packages/bot-ui/src/avatar/generate.mjs)", () => {
    const files = generatedFiles();
    expect(NodeFs.readdirSync(generated).toSorted()).toEqual([...files.keys()].toSorted());
    for (const [name, text] of files) expect(NodeFs.readFileSync(NodePath.join(generated, name), "utf8") === text, `${name} is stale`).toBe(true);
  });

  it("is one file per character, never one per colour: the body carries a class the player tints", () => {
    expect([...generatedFiles().keys()].filter((name) => name.endsWith(".json"))).toHaveLength(AVATAR_FAMILIES.pixel.length + AVATAR_FAMILIES.flat.length);
    for (const id of ["kit", "hexagon"] as const) {
      const classes: Array<unknown> = [];
      const fills: Array<string> = [];
      everything(buildLottie(id), (object) => {
        if (object["cl"] !== undefined) classes.push(object["cl"]);
        if (object["ty"] === "fl") fills.push(String(object["cl"] ?? "white"));
      });
      expect(classes).toEqual(CHARACTER[id].round === undefined ? [BODY_CLASS] : [EDGE_CLASS, BODY_CLASS]);
      // One tinted fill (the body); every other fill is the white of the eyes.
      expect(fills.filter((fill) => fill !== "white")).toEqual([BODY_CLASS]);
    }
  });

  it("holds every state, its beats and every reaction as a named segment", () => {
    for (const id of ["rocket", "blob"] as const) {
      const animation = buildLottie(id);
      const names = animation.markers.map((marker) => marker.cm);
      expect(new Set(names).size).toBe(names.length);
      for (const state of AVATAR_STATES) {
        expect(names).toContain(`${state}/enter`);
        for (const reaction of AVATAR_REACTIONS) expect(names).toContain(`${state}/!${reaction}`);
      }
      const segments = segmentsOf(MOTION[CHARACTER[id].family]);
      expect(animation.markers.map((marker) => [marker.cm, marker.tm, marker.dr])).toEqual(segments.map((segment) => [segment.name, segment.from, segment.frames]));
      segments.forEach((segment, index) => expect(segment.from, segment.name).toBeGreaterThan(index === 0 ? -1 : segments[index - 1]!.from + segments[index - 1]!.frames));
      expect(animation.op).toBeGreaterThan(segments.at(-1)!.from + segments.at(-1)!.frames);
    }
  });

  it("steps the pixel family (every key holds, on a whole frame, 12 a second) and eases the flat one", () => {
    const keysOf = (id: "kit" | "squircle") => {
      const keys: Array<Record<string, unknown>> = [];
      everything(buildLottie(id).layers, (object) => {
        if (object["a"] === 1) keys.push(...(object["k"] as Array<Record<string, unknown>>));
      });
      return keys;
    };
    expect(buildLottie("kit").fr).toBe(12);
    const pixel = keysOf("kit");
    expect(pixel.length).toBeGreaterThan(50);
    for (const key of pixel) {
      expect(Number.isInteger(key["t"])).toBe(true);
      expect(key["o"]).toBeUndefined();
    }
    expect(keysOf("squircle").some((key) => key["o"] !== undefined)).toBe(true);
  });

  it("stays small: a pixel character under 30 kB, a flat one under 110 kB", () => {
    for (const [name, text] of generatedFiles()) {
      if (!name.endsWith(".json")) continue;
      const pixel = (AVATAR_FAMILIES.pixel as ReadonlyArray<string>).includes(name.replace(".json", ""));
      expect(text.length, name).toBeLessThan(pixel ? 30_000 : 110_000);
    }
  });
});

describe("an SVG path as Lottie beziers", () => {
  it("turns lines, curves and arcs into closed beziers that start and end where the path does", () => {
    expect(toBeziers("M0 0L2 0L2 2L0 2Z")).toEqual([{ c: true, v: [[0, 0], [2, 0], [2, 2], [0, 2]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] }]);
    // A full circle from two half arcs: four quarter curves, each handle 0.5523 of the radius.
    const [circle] = toBeziers("M20 1a19 19 0 1 1 0 38a19 19 0 1 1 0-38z");
    expect(circle!.c).toBe(true);
    expect(circle!.v).toEqual([[20, 1], [39, 20], [20, 39], [1, 20]]);
    expect(circle!.o[0]![0]).toBeCloseTo(19 * 0.5523, 2);
    for (const id of AVATAR_FAMILIES.flat) {
      const beziers = toBeziers(CHARACTER[id].d);
      expect(beziers.length, id).toBe(1);
      expect(beziers[0]!.c, id).toBe(true);
      // On the 40-unit grid, give or take the cloud's right lobe (its arc reaches 41.3).
      for (const [x, y] of beziers[0]!.v) expect(x >= 0 && x <= 42 && y >= 0 && y <= 40, `${id} ${x},${y}`).toBe(true);
    }
  });
});

describe("the vendored player", () => {
  it("is lottie-web 5.13.0's light SVG build, unmodified (FOUNDATION.md decision 2)", () => {
    const file = NodeFs.readFileSync(NodePath.join(import.meta.dirname, "../vendor/lottie-light.js"));
    expect(NodeCrypto.createHash("sha256").update(file).digest("hex")).toBe("f25f2342b7d307ed8b59907db43328b55f2b504780c6744b023d9249a0bc1a81");
  });
});
