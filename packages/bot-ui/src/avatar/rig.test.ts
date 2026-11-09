// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { MORPH, STATE_MOTION, tempoFor, type AvatarState, type Tier } from "./motion";
import { AvatarRig, setAvatarSpeed, type RigLayer } from "./rig";

class FakeAnimation extends EventTarget {
  playState: AnimationPlayState = "running";
  currentTime: number | null = 0;
  playbackRate = 1;
  constructor(
    readonly keyframes: ReadonlyArray<Keyframe>,
    readonly timing: KeyframeAnimationOptions,
  ) {
    super();
  }
  get effect() {
    return { getTiming: () => this.timing };
  }
  finish() {
    if (this.playState === "idle") return;
    this.playState = "finished";
    this.dispatchEvent(new Event("finish"));
  }
  cancel() {
    this.playState = "idle";
  }
  pause() {
    this.playState = "paused";
  }
  play() {
    this.playState = "running";
  }
}

const LAYERS: ReadonlyArray<RigLayer> = ["react", "sway", "body", "limb", "gaze", "lids"];

function stage(transform = "matrix(1, 0, 0, 1, 0, 2)") {
  vi.spyOn(window, "getComputedStyle").mockReturnValue({ transform } as CSSStyleDeclaration);
  const played = new Map<RigLayer, Array<FakeAnimation>>();
  const elements = new Map<RigLayer, HTMLElement>();
  for (const name of LAYERS) {
    const element = document.createElement("span");
    element.animate = ((keyframes: Keyframe[], timing: KeyframeAnimationOptions) => {
      const animation = new FakeAnimation(keyframes, timing);
      played.set(name, [...(played.get(name) ?? []), animation]);
      return animation;
    }) as unknown as HTMLElement["animate"];
    elements.set(name, element);
  }
  const running = (name: RigLayer) => (played.get(name) ?? []).filter((animation) => animation.playState === "running");
  const all = () => [...played.values()].flat();
  const rig = new AvatarRig((name) => elements.get(name) ?? null);
  const tempo = tempoFor("ana");
  const play = (state: AvatarState, first: boolean, tier: Tier = "full") => rig.play({ clips: STATE_MOTION[state].clips?.(tempo, tier) ?? [], beats: STATE_MOTION[state].beats?.(tier) ?? null }, tempo, first);
  return { rig, played, running, all, play };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setAvatarSpeed(1);
});

describe("AvatarRig", () => {
  it("glides a looping layer to its first frame, then loops, never both at once", () => {
    const { running, play } = stage();
    play("working", false);
    for (const layer of ["body", "sway", "limb", "gaze"] as const) {
      const [glide, ...rest] = running(layer);
      expect(rest, `${layer} while it glides`).toHaveLength(0);
      expect(glide!.timing.duration).toBe(MORPH);
      glide!.finish();
      expect(running(layer), `${layer} after the glide`).toHaveLength(1);
      expect(running(layer)[0]!.timing.iterations).toBe(Number.POSITIVE_INFINITY);
    }
  });

  it("starts no loop for a glide cut short by the next state", () => {
    const { running, played, play } = stage();
    play("working", false);
    const glide = running("body")[0]!;
    play("needs-you", false);
    glide.finish();
    expect(played.get("body")!.every((animation) => animation.timing.iterations !== Number.POSITIVE_INFINITY)).toBe(true);
  });

  it("starts a state's one-shot clips together, each from where its layer is", () => {
    const { running, play } = stage("matrix(1, 0, 0, 1, 0, 3)");
    play("done", false);
    for (const layer of ["body", "sway", "limb"] as const) {
      const [hop] = running(layer);
      expect(hop!.keyframes[0]!.transform, layer).toBe("matrix(1, 0, 0, 1, 0, 3)");
      expect(hop!.timing.duration, layer).toBe(1000);
    }
  });

  it("glides every layer the new state leaves alone back home", () => {
    const { running, play } = stage("matrix(1, 0, 0, 1, 0, 3)");
    play("idle", false);
    for (const layer of ["body", "sway", "limb", "gaze", "lids"] as const) {
      const [home] = running(layer);
      expect(home!.keyframes.at(-1)!.transform, layer).toBe("none");
      expect(home!.timing.duration).toBe(MORPH);
    }
  });

  it("rests between idle beats with nothing running", () => {
    const { all, play } = stage("none");
    play("idle", true, "row");
    expect(all()).toHaveLength(0);
    let beats = 0;
    for (let step = 0; step < 6; step += 1) {
      vi.advanceTimersToNextTimer();
      const now = all().filter((animation) => animation.playState === "running");
      expect(now.length).toBeGreaterThan(0);
      beats += 1;
      for (const animation of now) animation.finish();
      expect(all().filter((animation) => animation.playState === "running")).toHaveLength(0);
    }
    expect(beats).toBe(6);
  });

  it("skips beats while hidden and plays them again once shown", () => {
    const { all, rig, play } = stage("none");
    play("idle", true, "row");
    rig.setVisible(false);
    vi.advanceTimersByTime(30_000);
    expect(all()).toHaveLength(0);
    rig.setVisible(true);
    vi.advanceTimersToNextTimer();
    expect(all().length).toBeGreaterThan(0);
  });

  it("pauses what runs while hidden", () => {
    const { running, rig, play } = stage("none");
    play("working", true);
    expect(running("body")).toHaveLength(1);
    rig.setVisible(false);
    expect(running("body")).toHaveLength(0);
    rig.setVisible(true);
    expect(running("body")).toHaveLength(1);
  });

  it("changes face behind shut eyes: close, then the new face, then open past full", () => {
    const { running, rig, play } = stage("none");
    play("idle", true, "row");
    const then = vi.fn();
    rig.closeEyes(then);
    expect(then).not.toHaveBeenCalled();
    const [close] = running("lids");
    expect(close!.keyframes.at(-1)!.transform).toBe("scaleY(0.1)");
    vi.advanceTimersByTime(60_000);
    expect(running("lids"), "no blink beat on shut eyes").toEqual([close]);
    close!.finish();
    expect(then).toHaveBeenCalledOnce();
    rig.openEyes();
    const [open] = running("lids");
    expect(open!.keyframes.map((frame) => frame.transform)).toEqual(["scaleY(0.1)", "scaleY(1.06)", "scaleY(1)"]);
  });

  it("does not open eyes it never shut", () => {
    const { played, rig } = stage("none");
    rig.openEyes();
    expect(played.get("lids")).toBeUndefined();
  });

  it("slows every animation and stretches the rests in slow motion", () => {
    const firstBeat = (speed: number) => {
      setAvatarSpeed(speed);
      const { all, play, rig } = stage("none");
      play("working", true);
      expect(all().every((animation) => animation.playbackRate === speed)).toBe(true);
      const start = Date.now();
      vi.advanceTimersToNextTimer();
      rig.stop();
      vi.restoreAllMocks();
      return Date.now() - start;
    };
    const [slow, normal] = [firstBeat(0.25), firstBeat(1)];
    expect(Math.abs(slow - normal * 4)).toBeLessThan(8);
  });

  it("picks a loop up where the page clock has it, so a remount doesn't restart it", () => {
    const at = (now: number) => {
      Object.defineProperty(document, "timeline", { configurable: true, value: { currentTime: now } });
      const { running, play, rig } = stage("none");
      play("working", true);
      const bob = running("body")[0]!;
      rig.stop();
      return { time: bob.currentTime!, duration: bob.timing.duration as number };
    };
    const first = at(10_000);
    const later = at(10_250);
    Reflect.deleteProperty(document, "timeline");
    expect((later.time - first.time + first.duration) % first.duration).toBeCloseTo(250, 0);
  });
});
