import { describe, expect, it } from "vite-plus/test";

import { PAINT, STILLS, type Pose, type Still } from "../components/avatarArt";
import { artOf, frameOf, heldFrom, IDENTITY, markersOf, multiply, poseFrameOf, rotate, scale, translate, valueAt, valuesAt, type Matrix } from "./evaluate";
import { AVATAR_STATES } from "./motion.ts";
import { segmentTable } from "./segments.ts";
import { CHARACTER_ART, FAMILY_TRACKS } from "./tracks";

const SHAPES = Object.keys(CHARACTER_ART);
const PIXEL = SHAPES.filter((shape) => CHARACTER_ART[shape]!.family === "pixel");
const FLAT = SHAPES.filter((shape) => CHARACTER_ART[shape]!.family === "flat");

/** An svg transform list (what still.ts writes: translate, rotate with or without a centre, scale) as a matrix. */
function parseTransform(text: string | null): Matrix {
  if (text === null) return IDENTITY;
  let out = IDENTITY;
  for (const [, name, args] of text.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const n = args!.trim().split(/[\s,]+/).map(Number);
    if (name === "translate") out = multiply(out, translate(n[0]!, n[1] ?? 0));
    else if (name === "scale") out = multiply(out, scale(n[0]!, n[1] ?? n[0]!));
    else if (name === "rotate") out = multiply(out, n.length === 3 ? [translate(n[1]!, n[2]!), rotate(n[0]!), translate(-n[1]!, -n[2]!)].reduce(multiply) : rotate(n[0]!));
    else throw new Error(`unexpected transform ${name}`);
  }
  return out;
}

const close = (a: ReadonlyArray<number>, b: ReadonlyArray<number>, digits = 3) => {
  expect(a.length).toBe(b.length);
  a.forEach((value, index) => expect(value).toBeCloseTo(b[index]!, digits));
};

/** What the animation draws at `frame`, in the still's terms: the body's and the eyes' matrices on the character's grid. */
function asStill(shape: string, frame: number) {
  const art = artOf(shape);
  const margin = (FAMILY_TRACKS[art.family].canvas - art.box) / 2;
  const at = frameOf(shape, frame);
  return { body: multiply(translate(-margin, -margin), multiply(at.spin, at.rig)), at };
}

function expectStill(shape: string, frame: number, still: Still) {
  const { body, at } = asStill(shape, frame);
  close(body, parseTransform(still.body.transform));
  close(at.eyes, parseTransform(still.eyes.transform));
  // A flat pose frame is the last whole frame of its enter, a hair before the ease lands (220 ms is 13.2 frames at 60).
  if (still.eyes.rects.length > 0) {
    expect(at.open).toBeCloseTo(1, 4);
    expect(at.happy).toBeCloseTo(0, 4);
    at.rects.forEach((rect, index) => {
      const want = still.eyes.rects[index]!;
      close([rect.x, rect.y, rect.w, rect.h, rect.r], [want.x, want.y, want.w, want.h, want.r]);
    });
  } else {
    expect(at.open).toBeCloseTo(0, 4);
    expect(at.happy).toBeCloseTo(1, 4);
    expect(still.eyes.happy?.d).toBe(artOf(shape).happy.d);
  }
  expect(at.glint).toBeCloseTo(still.eyes.glints.length > 0 ? 1 : 0, 4);
}

describe("the phone's avatar evaluator", () => {
  it("draws each state's pose frame as the still of that pose, for every character of both families", () => {
    expect(PIXEL.length).toBeGreaterThan(3);
    expect(FLAT.length).toBeGreaterThan(3);
    for (const shape of SHAPES) {
      const family = artOf(shape).family;
      for (const state of [null, ...AVATAR_STATES]) {
        const pose: Pose = state ?? "rest";
        expectStill(shape, poseFrameOf(family, state), STILLS[shape]![pose]);
      }
    }
  });

  it("draws the still's body, form, eyes and glints", () => {
    for (const shape of SHAPES) {
      const art = artOf(shape);
      const rest = STILLS[shape]!.rest;
      expect(art.body).toEqual({ d: rest.body.d, round: rest.body.round });
      expect(art.paint).toEqual(PAINT[shape] ?? []);
      expect(art.ink).toBe(rest.eyes.color);
      expect(art.glints).toEqual(rest.eyes.glints);
    }
  });

  it("moves between poses: a hop leaves the rest pose and comes back to it", () => {
    for (const shape of ["bubble", "circle"]) {
      const family = artOf(shape).family;
      const hop = markersOf(family).get("idle/!hop")!;
      const ys = Array.from({ length: hop.frames + 1 }, (_, step) => asStill(shape, hop.from + step).body[5]);
      expect(Math.min(...ys)).toBeLessThan(-1);
      expect(ys.at(-1)).toBeCloseTo(0, 3);
    }
  });

  it("plays a pixel blink in whole steps: the eyes shut and open again", () => {
    const blink = markersOf("pixel").get("idle/blink")!;
    const heights = Array.from({ length: blink.frames + 1 }, (_, step) => frameOf("bubble", blink.from + step).rects[0].h);
    expect(Math.min(...heights)).toBe(1);
    expect(heights.at(-1)).toBe(STILLS.bubble!.idle.eyes.rects[0]!.h);
    for (const h of heights) expect(Number.isInteger(h)).toBe(true);
  });

  it("knows the same segments the copied performer plays", () => {
    for (const family of ["pixel", "flat"] as const) {
      const table = segmentTable(family);
      const markers = markersOf(family);
      expect(markers.size).toBe(table.size);
      for (const [name, segment] of table) expect(markers.get(name)).toEqual({ from: segment.from, frames: segment.frames });
    }
  });

  it("holds a snapped frame on the change its hold began with", () => {
    const changes = FAMILY_TRACKS.pixel.changes!;
    expect(heldFrom(changes, changes[3]!)).toBe(changes[3]);
    expect(heldFrom(changes, changes[3]! + 0.5)).toBe(changes[3]);
    expect(FAMILY_TRACKS.flat.changes).toBeNull();
  });
});

// ---- the compiled tracks against the Lottie files themselves -------------------------------------

// Node's own modules: the tests run in Node, but the app (a phone app) has no Node types.
const fs = (await import("node:fs" as string)) as { readFileSync(path: URL, encoding: "utf8"): string; realpathSync(path: string): string };
const { spawnSync } = (await import("node:child_process" as string)) as { spawnSync(command: string, args: ReadonlyArray<string>, options: { encoding: "utf8" }): { status: number | null; stderr: string } };
const { fileURLToPath } = (await import("node:url" as string)) as { fileURLToPath(url: string | URL): string };
const execPath = (globalThis as unknown as { readonly process: { readonly execPath: string } }).process.execPath;

const here = fs.realpathSync(fileURLToPath(import.meta.url));
const generated = new URL("../../../../packages/bot-ui/src/avatar/generated/", `file://${here}`);

type LottieProperty = { readonly a: 0; readonly k: number | ReadonlyArray<number> } | { readonly a: 1; readonly k: ReadonlyArray<{ readonly t: number; readonly s: ReadonlyArray<number>; readonly h?: 1; readonly o?: { readonly x: number; readonly y: number }; readonly i?: { readonly x: number; readonly y: number } }> };

/** lottie-web's value of a property at a frame, read straight from the file (an independent reading of the same rules). */
function lottieValue(property: LottieProperty, frame: number): ReadonlyArray<number> {
  if (property.a === 0) return typeof property.k === "number" ? [property.k] : property.k;
  const keys = property.k;
  if (frame <= keys[0]!.t) return keys[0]!.s;
  const at = keys.findLastIndex((key) => key.t <= frame);
  const key = keys[at]!;
  const next = keys[at + 1];
  if (next === undefined || key.h === 1) return key.s;
  const ease = [key.o!.x, key.o!.y, key.i!.x, key.i!.y] as const;
  // The curve's y where its x is the progress: solved by bisection, as lottie.ts easeAt.
  const bez = (a: number, b: number, t: number) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
  const x = (frame - key.t) / (next.t - key.t);
  let [low, high] = [0, 1];
  for (let i = 0; i < 60; i += 1) {
    const mid = (low + high) / 2;
    if (bez(ease[0], ease[2], mid) < x) low = mid;
    else high = mid;
  }
  const k = bez(ease[1], ease[3], (low + high) / 2);
  return key.s.map((value, axis) => value + (next.s[axis]! - value) * k);
}

function lottieOf(shape: string) {
  const file = JSON.parse(fs.readFileSync(new URL(`${shape}.json`, generated), "utf8"));
  type Group = { readonly nm?: string; readonly ty: string; readonly it?: ReadonlyArray<Group> } & Record<string, unknown>;
  const named = (group: Group, nm: string) => group.it!.find((item) => item.nm === nm)!;
  const tr = (group: Group) => group.it!.find((item) => item.ty === "tr")! as unknown as Record<string, LottieProperty & { readonly x: LottieProperty; readonly y: LottieProperty }>;
  const spin = named({ ty: "gr", it: file.layers[0].shapes }, "spin");
  const rig = named(spin, "rig");
  const eyes = named(rig, "eyes");
  const open = named(eyes, "open");
  const rect = (side: string) => named(open, side) as unknown as Record<string, LottieProperty>;
  const glint = eyes.it!.find((item) => item.nm === "glint");
  return {
    file,
    props: {
      "spin.a": tr(spin).a!,
      "spin.p": tr(spin).p!,
      "spin.r": tr(spin).r!,
      "rig.a": tr(rig).a!,
      "rig.px": tr(rig).p!.x,
      "rig.py": tr(rig).p!.y,
      "rig.s": tr(rig).s!,
      "rig.r": tr(rig).r!,
      "eyes.a": tr(eyes).a!,
      "eyes.px": tr(eyes).p!.x,
      "eyes.py": tr(eyes).p!.y,
      "eyes.r": tr(eyes).r!,
      "left.p": rect("left").p!,
      "left.s": rect("left").s!,
      "left.r": rect("left").r!,
      "right.p": rect("right").p!,
      "right.s": rect("right").s!,
      "right.r": rect("right").r!,
      "open.o": tr(open).o!,
      "happy.o": tr(named(eyes, "happy")).o!,
      ...(glint === undefined ? {} : { "glint.o": tr(glint).o! }),
    } as Record<string, LottieProperty>,
  };
}

describe("the compiled tracks", () => {
  it("give every property the value the Lottie file gives it, at every key and between keys", () => {
    for (const shape of SHAPES) {
      const { file, props } = lottieOf(shape);
      const frames = new Set<number>();
      for (const property of Object.values(props)) if (property.a === 1) for (const key of property.k) frames.add(key.t).add(key.t + 0.37);
      for (let frame = 0; frame < file.op; frame += 7.3) frames.add(frame);
      expect(Object.keys(valuesAt(shape, 0)).toSorted()).toEqual(Object.keys(props).toSorted());
      // One assertion per character (thousands of expect calls are slow): every value that differs.
      const wrong: Array<string> = [];
      for (const frame of frames) {
        const ours = valuesAt(shape, frame);
        for (const [name, property] of Object.entries(props)) {
          const want = lottieValue(property, frame);
          if (want.length !== ours[name]!.length || want.some((value, axis) => Math.abs(value - ours[name]![axis]!) > 1e-6)) wrong.push(`${name} at ${frame}: ${ours[name]!.join()} not ${want.join()}`);
        }
      }
      expect(wrong.slice(0, 5), shape).toEqual([]);
    }
  }, 60_000);

  it("match the files' segments and changes", () => {
    for (const [family, shape] of [["pixel", PIXEL[0]!], ["flat", FLAT[0]!]] as const) {
      const { file } = lottieOf(shape);
      expect(FAMILY_TRACKS[family].segments).toEqual(file.markers.map((marker: { cm: string; tm: number; dr: number }) => [marker.cm, marker.tm, marker.dr]));
      expect(FAMILY_TRACKS[family].changes).toEqual(file.changes ?? null);
      expect(FAMILY_TRACKS[family].fps).toBe(file.fr);
    }
  });

  it("are current: the sync script has nothing to write", () => {
    const script = fileURLToPath(new URL("../../scripts/sync-avatar-art.mjs", `file://${here}`));
    const result = spawnSync(execPath, [script, "--check"], { encoding: "utf8" });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  }, 60_000);

  it("a value past the last key is the last key's", () => {
    const track = { times: [0, 10], eases: [null, null], values: [[1], [2]] };
    expect(valueAt(track, -5)).toEqual([1]);
    expect(valueAt(track, 5)).toEqual([1]);
    expect(valueAt(track, 50)).toEqual([2]);
  });
});
