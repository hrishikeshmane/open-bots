// @vitest-environment jsdom
/**
 * Chrome composites a transform animation only while no other one plays on the same element
 * ("incompatible animations" sends both to the main thread). The rig keeps it so through a state
 * change: each layer's glide plays alone, then its loops take over.
 */
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { STATE_MOTION, tempoFor, type MotionLayer } from "./motion";
import { AvatarRig, type RigLayer } from "./rig";

class FakeAnimation extends EventTarget {
  playState: AnimationPlayState = "running";
  currentTime: number | null = 0;
  constructor(readonly timing: KeyframeAnimationOptions) {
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

function stage() {
  const played = new Map<RigLayer, Array<FakeAnimation>>();
  const elements = new Map<RigLayer, HTMLElement>();
  for (const name of LAYERS) {
    const element = document.createElement("span");
    element.animate = ((_keyframes: Keyframe[], timing: KeyframeAnimationOptions) => {
      const animation = new FakeAnimation(timing);
      played.set(name, [...(played.get(name) ?? []), animation]);
      return animation;
    }) as unknown as HTMLElement["animate"];
    elements.set(name, element);
  }
  const running = (name: MotionLayer) => (played.get(name) ?? []).filter((animation) => animation.playState === "running");
  return { rig: new AvatarRig((name) => elements.get(name) ?? null), played, running };
}

afterEach(() => vi.restoreAllMocks());

describe("AvatarRig", () => {
  it("never plays a glide and a loop on one layer at once", () => {
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ transform: "matrix(1, 0, 0, 1, 0, 2)" } as CSSStyleDeclaration);
    const { rig, running } = stage();
    const tempo = tempoFor("ana");
    const layers = (state: "idle" | "working") => [...new Set(STATE_MOTION[state].loops(tempo, false).map((loop) => loop.layer))];
    rig.play(STATE_MOTION.idle.loops(tempo, false), { first: true, reopenEyes: false });
    for (const layer of layers("idle")) expect(running(layer), layer).toHaveLength(1);

    rig.play(STATE_MOTION.working.loops(tempo, false), { first: false, reopenEyes: false });
    for (const layer of layers("working")) {
      const [glide, ...rest] = running(layer);
      expect(rest, `${layer} while it glides`).toHaveLength(0);
      glide!.finish();
      expect(running(layer), `${layer} after the glide`).toHaveLength(1);
      expect(running(layer)[0]!.timing.iterations).toBe(Number.POSITIVE_INFINITY);
    }
  });

  it("starts no loop for a glide cut short by the next state", () => {
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ transform: "matrix(1, 0, 0, 1, 0, 2)" } as CSSStyleDeclaration);
    const { rig, played, running } = stage();
    const tempo = tempoFor("ana");
    rig.play(STATE_MOTION.idle.loops(tempo, false), { first: true, reopenEyes: false });
    rig.play(STATE_MOTION.working.loops(tempo, false), { first: false, reopenEyes: false });
    const workingGlide = running("body")[0]!;
    rig.play(STATE_MOTION["needs-you"].loops(tempo, false), { first: false, reopenEyes: false });
    workingGlide.finish();
    expect(running("body")).toHaveLength(1);
    expect(played.get("body")!.at(-1)!.timing.iterations).toBeUndefined();
  });
});
