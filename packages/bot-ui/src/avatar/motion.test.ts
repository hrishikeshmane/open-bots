import { describe, expect, it } from "vite-plus/test";

import { EXPRESSIONS } from "./face";
import { AVATAR_STATES, blinkLoop, REACTIONS, STATE_MOTION, tempoFor, type Loop } from "./motion";

const COMPOSITED = new Set(["transform", "opacity"]);
const animatedProperties = (frames: ReadonlyArray<Keyframe>) => frames.flatMap((frame) => Object.keys(frame).filter((key) => key !== "offset" && key !== "easing" && key !== "composite"));

describe("avatar motion", () => {
  const tempo = () => tempoFor("research-analyst");

  it("moves only compositor properties, in every state, full and compact, and every reaction", () => {
    for (const state of AVATAR_STATES) {
      for (const compact of [false, true]) {
        for (const loop of STATE_MOTION[state].loops(tempo(), compact)) {
          for (const property of animatedProperties(loop.keyframes)) expect(COMPOSITED, `${state} ${loop.layer} ${property}`).toContain(property);
        }
      }
    }
    for (const reaction of Object.values(REACTIONS)) for (const property of animatedProperties(reaction.keyframes)) expect(COMPOSITED).toContain(property);
  });

  it("plays at most one loop per layer (two transform animations on one element leave the compositor)", () => {
    for (const state of AVATAR_STATES) {
      for (const compact of [false, true]) {
        const layers = STATE_MOTION[state].loops(tempo(), compact).map((loop) => loop.layer);
        expect(new Set(layers).size, `${state}${compact ? " compact" : ""}`).toBe(layers.length);
      }
    }
  });

  it("gives each state its own face and a distinct body rhythm", () => {
    const faces = AVATAR_STATES.map((state) => STATE_MOTION[state].expression);
    expect(new Set(faces).size).toBe(AVATAR_STATES.length);
    for (const face of faces) expect(EXPRESSIONS).toHaveProperty(face);
    expect(Object.keys(EXPRESSIONS).length).toBeGreaterThanOrEqual(6);
    const body = (state: (typeof AVATAR_STATES)[number]) => STATE_MOTION[state].loops(tempo(), false).find((loop) => loop.layer === "body")!;
    expect(body("working").duration).toBeLessThan(body("idle").duration / 3);
  });

  it("lets a sleeping avatar settle: nothing loops forever", () => {
    for (const compact of [false, true]) {
      const loops = STATE_MOTION.asleep.loops(tempo(), compact);
      expect(loops.every((loop: Loop) => loop.iterations !== undefined && Number.isFinite(loop.iterations))).toBe(true);
    }
  });

  it("drops glances and limb sway below the compact size", () => {
    const layers = new Set(STATE_MOTION.idle.loops(tempo(), true).map((loop) => loop.layer));
    expect(layers.has("gaze")).toBe(false);
    expect(layers.has("limb")).toBe(false);
    expect(layers.has("lids")).toBe(true);
  });

  it("times each Bot its own way, and the same way every time", () => {
    expect(tempoFor("a").phase).toBe(tempoFor("a").phase);
    const phases = new Set(Array.from({ length: 50 }, (_, index) => tempoFor(`bot-${index}`).phase.toFixed(3)));
    expect(phases.size).toBeGreaterThan(45);
    for (let index = 0; index < 50; index += 1) {
      const rate = tempoFor(`bot-${index}`).rate;
      expect(rate).toBeGreaterThanOrEqual(0.9);
      expect(rate).toBeLessThanOrEqual(1.1);
    }
  });

  it("blinks at irregular gaps inside the range, sometimes twice", () => {
    let doubles = 0;
    for (let index = 0; index < 40; index += 1) {
      const loop = blinkLoop(tempoFor(`bot-${index}`), [2600, 5400]);
      const offsets = loop.keyframes.map((frame) => frame.offset as number);
      expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
      expect(offsets[0]).toBe(0);
      expect(offsets.at(-1)).toBe(1);
      const closes = loop.keyframes.flatMap((frame, at) => (frame.transform === "scaleY(0.1)" && loop.keyframes[at - 1]?.transform === "scaleY(1)" ? [(frame.offset as number) * loop.duration] : []));
      const gaps = closes.slice(1).map((at, step) => at - closes[step]!);
      doubles += gaps.filter((gap) => gap < 1000).length;
      for (const gap of gaps.filter((gap) => gap >= 1000)) {
        expect(gap).toBeGreaterThanOrEqual(2600);
        expect(gap).toBeLessThanOrEqual(5400 + 400);
      }
      expect(new Set(gaps.map((gap) => Math.round(gap / 100))).size).toBeGreaterThan(2);
    }
    expect(doubles).toBeGreaterThan(0);
  });
});
