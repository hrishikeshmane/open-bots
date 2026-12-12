import { describe, expect, it } from "vite-plus/test";

import { MOTION, NAG_FOR } from "./motion";
import { Performer, tempoFor } from "./performer";
import { segmentTable } from "./segments";

const pixel = segmentTable("pixel");
const flat = segmentTable("flat");
const at = (table: ReadonlyMap<string, { from: number; frames: number }>, name: string) => table.get(name)!;
const within = (frame: number, segment: { from: number; frames: number }) => frame >= segment.from && frame <= segment.from + segment.frames;

/** Runs the performer the way the player does, and records every frame it shows with its time. */
function run(performer: Performer, from: number, ms: number, step = 1000 / 60) {
  const frames: Array<readonly [number, number]> = [];
  let now = from;
  let wakeAt: number | null = null;
  let rested = 0;
  for (; now < from + ms; now += step) {
    if (wakeAt !== null) {
      if (now < wakeAt) {
        rested += step;
        continue;
      }
      performer.beat(now);
      wakeAt = null;
    }
    const { frame, busy } = performer.step(now);
    frames.push([now, frame]);
    if (!busy) {
      const rest = performer.nextBeat();
      if (rest === null) break;
      wakeAt = now + rest;
    }
  }
  return { frames, rested, now };
}

describe("which frame an avatar shows", () => {
  it("wears a state at once when it first appears, and holds its pose", () => {
    const performer = new Performer("pixel", "row", "ana");
    performer.setState("failed", 0, true);
    expect(performer.step(0)).toEqual({ frame: performer.poseFrame("failed"), busy: false });
    expect(performer.poseFrame("failed")).toBe(at(pixel, "failed/enter").from + at(pixel, "failed/enter").frames);
  });

  it("plays a finished run's cheer even on a new avatar, then rests on the happy pose", () => {
    const performer = new Performer("pixel", "row", "ana");
    performer.setState("done", 0, true);
    const cheer = at(pixel, "done/cheer");
    expect(performer.step(0)).toEqual({ frame: cheer.from, busy: true });
    expect(performer.step(250).frame).toBe(cheer.from + 6);
    expect(performer.step(5000)).toEqual({ frame: cheer.from + cheer.frames, busy: false });
  });

  it("rests between beats: an idle avatar is busy for a small part of the time", () => {
    const performer = new Performer("pixel", "row", "ana");
    performer.setState("idle", 0, true);
    const { frames, rested } = run(performer, 0, 60_000);
    expect(rested).toBeGreaterThan(60_000 * 0.8);
    const idle = [...pixel].filter(([name]) => name.startsWith("idle/") && !name.includes("!")).map(([, segment]) => segment);
    for (const [, frame] of frames) expect(idle.some((segment) => within(frame, segment))).toBe(true);
    // It blinked or looked around more than once in a minute.
    expect(new Set(frames.map(([, frame]) => frame)).size).toBeGreaterThan(3);
  });

  it("loops while working, on whole frames for the pixel family, and never rests", () => {
    const performer = new Performer("pixel", "row", "ana");
    performer.setState("working", 0, true);
    const think = at(pixel, "working/think");
    const seen = new Set<number>();
    for (let now = 0; now < 4000; now += 16) {
      const { frame, busy } = performer.step(now);
      expect(busy).toBe(true);
      expect(Number.isInteger(frame)).toBe(true);
      expect(frame >= think.from && frame < think.from + think.frames).toBe(true);
      seen.add(frame);
    }
    expect(seen.size).toBe(think.frames);
  });

  it("gives two Bots their own timing, so a roster never moves in step", () => {
    const frameOf = (seed: string) => {
      const performer = new Performer("pixel", "row", seed);
      performer.setState("working", 0, true);
      return performer.step(1000).frame;
    };
    expect(new Set(["ana", "ben", "cy", "dee", "eli"].map(frameOf)).size).toBeGreaterThan(2);
    expect(tempoFor("ana").phase).toBe(tempoFor("ana").phase);
  });

  it("changes state in the pixel family with one blink, on whole frames: the old face closes, then the new one opens", () => {
    const performer = new Performer("pixel", "row", "ana");
    performer.setState("asleep", 0, true);
    performer.setState("needs-you", 1000);
    const perFrame = 1000 / 24;
    const leave = at(pixel, "asleep/leave");
    expect(performer.step(1000).frame).toBe(leave.from);
    expect(performer.step(1000 + perFrame + 1).frame).toBe(leave.from + 1);
    const enter = at(pixel, "needs-you/enter");
    expect(performer.step(1000 + leave.frames * perFrame + 1).frame).toBe(enter.from);
    // Then its intro (the hop that calls for you), ending on the state's pose.
    const hey = at(pixel, "needs-you/hey");
    expect(performer.step(1000 + (leave.frames + enter.frames) * perFrame + 1).frame).toBe(hey.from);
    expect(performer.step(4000)).toEqual({ frame: hey.from + hey.frames, busy: false });
  });

  it("opens its eyes again on the rest pose when a pixel avatar stops showing a state", () => {
    const performer = new Performer("pixel", "row", "ana");
    performer.setState("working", 0, true);
    performer.setState(null, 1000);
    expect(performer.step(1000).frame).toBe(at(pixel, "working/leave").from);
    expect(performer.step(3000)).toEqual({ frame: performer.poseFrame(null), busy: false });
  });

  it("leaves a state the way it came in the flat family: its enter, backwards, then the next one's", () => {
    const performer = new Performer("flat", "row", "ana");
    performer.setState("asleep", 0, true);
    performer.setState("idle", 1000);
    const leave = at(flat, "asleep/enter");
    expect(performer.step(1000).frame).toBeCloseTo(leave.from + leave.frames, 5);
    const mid = performer.step(1110).frame;
    expect(mid).toBeGreaterThan(leave.from);
    expect(mid).toBeLessThan(leave.from + leave.frames);
    expect(within(performer.step(1000 + 220 + 20).frame, at(flat, "idle/enter"))).toBe(true);
    expect(performer.step(3000)).toEqual({ frame: performer.poseFrame("idle"), busy: false });
  });

  it("plays a reaction over the state and comes back to it", () => {
    const performer = new Performer("flat", "full", "ana");
    performer.setState("idle", 0, true);
    performer.react("hop", 500);
    const hop = at(flat, "idle/!hop");
    expect(within(performer.step(700).frame, hop)).toBe(true);
    expect(performer.step(500 + MOTION.flat.reactions.hop.ms + 50)).toEqual({ frame: hop.from + hop.frames, busy: false });
  });

  it("stops calling for you after two minutes: only blinks from then on", () => {
    const performer = new Performer("pixel", "full", "ana");
    performer.setState("needs-you", 0, true);
    const hey = at(pixel, "needs-you/hey");
    const early = run(performer, 0, NAG_FOR - 5000).frames.filter(([, frame]) => frame >= hey.from && frame < hey.from + hey.frames);
    expect(early.length).toBeGreaterThan(0);
    const late = run(performer, NAG_FOR + 10_000, 120_000).frames.filter(([, frame]) => frame >= hey.from && frame < hey.from + hey.frames);
    expect(late).toHaveLength(0);
  });

  it("holds the pose once settled (off screen), dropping whatever was playing", () => {
    const performer = new Performer("pixel", "row", "ana");
    performer.setState("idle", 0, true);
    performer.react("spin", 100);
    performer.settle();
    expect(performer.step(150)).toEqual({ frame: performer.poseFrame("idle"), busy: false });
  });

  it("has a segment for everything a state can play", () => {
    for (const family of ["pixel", "flat"] as const) {
      const table = segmentTable(family);
      for (const [state, motion] of Object.entries(MOTION[family].states)) {
        for (const name of [motion.intro, motion.loop, ...Object.values(motion.beats ?? {}).flatMap((beats) => beats.picks.map(([, clip]) => clip))]) {
          if (name !== undefined) expect(table.has(`${state}/${name}`), `${family} ${state}/${name}`).toBe(true);
        }
      }
    }
  });
});
