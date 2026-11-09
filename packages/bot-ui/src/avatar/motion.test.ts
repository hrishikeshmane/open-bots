import { describe, expect, it } from "vite-plus/test";

import { EXPRESSIONS } from "./face";
import { AVATAR_STATES, BLINK, blink, NAG_FOR, REACTIONS, STATE_MOTION, tempoFor, type AvatarState, type Clip, type Tier } from "./motion";

const COMPOSITED = new Set(["transform", "opacity"]);
const TIERS: ReadonlyArray<Tier> = ["row", "full"];
const animatedProperties = (frames: ReadonlyArray<Keyframe>) => frames.flatMap((frame) => Object.keys(frame).filter((key) => key !== "offset" && key !== "easing" && key !== "composite"));
const clipsOf = (state: AvatarState, tier: Tier, seed = "research-analyst") => STATE_MOTION[state].clips?.(tempoFor(seed), tier) ?? [];
/** Many beats in a row, as one Bot would play them. */
const beatsOf = (state: AvatarState, tier: Tier, count = 400, seed = "research-analyst") => {
  const beats = STATE_MOTION[state].beats?.(tier);
  if (!beats) return [];
  const tempo = tempoFor(seed);
  return Array.from({ length: count }, () => beats.next(tempo, 0));
};
const scales = (frames: ReadonlyArray<Keyframe>) => frames.flatMap((frame) => [...String(frame.transform ?? "").matchAll(/scale(?:Y)?\(([\d.]+)(?:, ([\d.]+))?\)/g)].flatMap((match) => [Number(match[1]), Number(match[2] ?? match[1])]));
const angles = (frames: ReadonlyArray<Keyframe>) => frames.flatMap((frame) => [...String(frame.transform ?? "").matchAll(/rotate\((-?[\d.]+)deg\)/g)].map((match) => Math.abs(Number(match[1]))));

describe("avatar motion", () => {
  it("moves only compositor properties, in every state, clip, beat and reaction", () => {
    for (const state of AVATAR_STATES) {
      for (const tier of TIERS) {
        for (const clip of [...clipsOf(state, tier), ...beatsOf(state, tier, 60).flat()]) {
          for (const property of animatedProperties(clip.keyframes)) expect(COMPOSITED, `${state} ${tier} ${clip.layer} ${property}`).toContain(property);
        }
      }
    }
    for (const reaction of Object.values(REACTIONS)) for (const property of animatedProperties(reaction.keyframes)) expect(COMPOSITED).toContain(property);
  });

  it("plays at most one clip per layer at a time (two transform animations on one element leave the compositor)", () => {
    for (const state of AVATAR_STATES) {
      for (const tier of TIERS) {
        const layers = clipsOf(state, tier).map((clip) => clip.layer);
        expect(new Set(layers).size, `${state} ${tier}`).toBe(layers.length);
        for (const beat of beatsOf(state, tier, 60)) expect(new Set(beat.map((clip) => clip.layer)).size, `${state} ${tier} beat`).toBe(beat.length);
      }
    }
  });

  it("never beats on a layer the state loops or holds", () => {
    for (const state of AVATAR_STATES) {
      for (const tier of TIERS) {
        const busy = new Set(clipsOf(state, tier).filter((clip) => clip.holds || (clip.iterations ?? 1) !== 1).map((clip) => clip.layer));
        for (const clip of beatsOf(state, tier).flat()) expect(busy.has(clip.layer), `${state} ${tier} beats on ${clip.layer}`).toBe(false);
      }
    }
  });

  it("rests with nothing running: only working loops without end", () => {
    for (const state of AVATAR_STATES) {
      for (const tier of TIERS) {
        const endless = clipsOf(state, tier).filter((clip) => !Number.isFinite(clip.iterations ?? 1));
        expect(endless.length > 0, `${state} ${tier}`).toBe(state === "working");
      }
    }
    for (const tier of TIERS) for (const clip of beatsOf("idle", tier).flat()) expect(clip.iterations ?? 1).toBe(1);
  });

  it("idles in a row on opacity alone (no main-thread frames), and full size adds glances, limbs and a lean", () => {
    const row = beatsOf("idle", "row").flat();
    expect([...new Set(row.map((clip) => clip.layer))].sort()).toEqual(["lids", "shut"]);
    expect([...new Set(row.flatMap((clip) => animatedProperties(clip.keyframes)))]).toEqual(["opacity"]);
    for (const state of ["working", "needs-you"] as const) {
      const blinks = beatsOf(state, "row").flat().filter((clip) => clip.layer === "lids" || clip.layer === "shut");
      expect(new Set(blinks.flatMap((clip) => animatedProperties(clip.keyframes))), state).toEqual(new Set(["opacity"]));
    }
    const full = beatsOf("idle", "full").flat();
    expect([...new Set(full.map((clip) => clip.layer))]).toEqual(expect.arrayContaining(["lids", "sway", "gaze", "limb", "body"]));
    const lean = Math.max(...full.filter((clip) => clip.layer === "sway").flatMap((clip) => angles(clip.keyframes)));
    expect(lean).toBeGreaterThan(1);
    expect(lean).toBeLessThanOrEqual(4);
  });

  it("gives each state its own face", () => {
    const faces = AVATAR_STATES.map((state) => STATE_MOTION[state].expression);
    expect(new Set(faces).size).toBe(AVATAR_STATES.length);
    for (const face of faces) expect(EXPRESSIONS).toHaveProperty(face);
  });

  it("blinks in 260ms, reopening a little past full, sometimes twice", () => {
    const one = blink();
    expect(one.duration).toBe(BLINK.duration);
    expect(Math.min(...scales(one.keyframes))).toBeCloseTo(0.1);
    expect(Math.max(...scales(one.keyframes))).toBeGreaterThan(1);
    expect(Math.max(...scales(one.keyframes))).toBeLessThanOrEqual(1.08);
    const offsets = one.keyframes.map((frame) => frame.offset as number);
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
    expect([offsets[0], offsets.at(-1)]).toEqual([0, 1]);
    const twice = blink(true);
    expect(twice.keyframes.filter((frame) => frame.transform === "scaleY(0.1)").length).toBe(4);
    const beats = beatsOf("idle", "full").flat().filter((clip) => clip.layer === "lids");
    expect(beats.some((clip) => clip.duration > BLINK.duration)).toBe(true);
    expect(beats.filter((clip) => clip.duration > BLINK.duration).length).toBeLessThan(beats.length / 3);
  });

  it("rests between idle beats for seconds, longer in a row than full size", () => {
    const gap = (tier: Tier) => STATE_MOTION.idle.beats!(tier).gap;
    expect(gap("row")[0]).toBeGreaterThanOrEqual(2000);
    expect(gap("full")[0]).toBeLessThan(gap("row")[0]);
    expect(STATE_MOTION["needs-you"].beats!("row").gap[0]).toBeGreaterThanOrEqual(2000);
  });

  it("calls for attention when it needs you, then calms down to blinks", () => {
    const beats = STATE_MOTION["needs-you"].beats!("row");
    const tempo = tempoFor("ana");
    const early = Array.from({ length: 200 }, () => beats.next(tempo, 1000)).flat();
    const late = Array.from({ length: 200 }, () => beats.next(tempo, NAG_FOR + 1)).flat();
    expect(early.some((clip) => clip.layer === "body")).toBe(true);
    expect(late.every((clip) => clip.layer === "lids" || clip.layer === "shut")).toBe(true);
  });

  it("hops when done with a squash that overshoots at most 1.08, then passes back to idle", () => {
    for (const tier of TIERS) {
      const hop = clipsOf("done", tier).find((clip: Clip) => clip.layer === "body")!;
      expect(Math.max(...scales(hop.keyframes))).toBeLessThanOrEqual(1.08);
      expect(Math.min(...scales(hop.keyframes))).toBeGreaterThanOrEqual(0.9);
    }
    expect(STATE_MOTION.done.hold?.then).toBe("idle");
  });

  it("lets a sleeping avatar settle: nothing loops forever", () => {
    for (const tier of TIERS) expect(clipsOf("asleep", tier).every((clip) => Number.isFinite(clip.iterations ?? 1))).toBe(true);
    expect(STATE_MOTION.asleep.beats).toBeUndefined();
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
    const kinds = (seed: string) => beatsOf("idle", "full", 12, seed).map((beat) => beat.map((clip) => clip.layer).join("+")).join(" ");
    expect(kinds("ana")).toBe(kinds("ana"));
    expect(kinds("ana")).not.toBe(kinds("bo"));
  });
});
