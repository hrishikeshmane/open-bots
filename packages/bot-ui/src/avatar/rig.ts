/**
 * Plays motion data (./motion) on an avatar's wrapper layers with WAAPI. A state change never
 * jumps: each layer first glides from where it is on screen to the new loop's first frame, then the
 * loop takes over. A face change reads as a blink (the eyes reopen into the new expression).
 * `setVisible(false)` pauses everything (off screen, hidden tab); finite loops end on a held pose,
 * after which nothing runs at all.
 */
import { EASE, REACTIONS, type AvatarReaction, type Loop, type MotionLayer } from "./motion";

export type RigLayer = MotionLayer | "react";

const MOTION_LAYERS: ReadonlyArray<MotionLayer> = ["sway", "body", "limb", "gaze", "lids"];
const GLIDE = 320;
const REOPEN = 220;

const presentation = (element: Element) => {
  const transform = getComputedStyle(element).transform;
  return transform === "" ? "none" : transform;
};

export class AvatarRig {
  private readonly animations = new Map<RigLayer, Array<Animation>>();
  private visible = true;

  constructor(private readonly layer: (name: RigLayer) => HTMLElement | null) {}

  private loops: ReadonlyArray<Loop> = [];

  /** Starts a state's loops. `first`: nothing played before, so loops start at the Bot's phase. */
  play(loops: ReadonlyArray<Loop>, options: { readonly first: boolean; readonly reopenEyes: boolean }) {
    this.loops = loops;
    for (const name of MOTION_LAYERS) this.playLayer(name, { first: options.first, reopenEyes: options.reopenEyes && name === "lids" });
  }

  /** The face changed outside a state change (a reaction): the eyes blink into it. */
  reopen() {
    this.playLayer("lids", { first: false, reopenEyes: true });
  }

  private playLayer(name: MotionLayer, options: { readonly first: boolean; readonly reopenEyes: boolean }) {
    const element = this.layer(name);
    if (element === null || typeof element.animate !== "function") return;
    const from = options.reopenEyes ? "scaleY(0.1)" : options.first ? "none" : presentation(element);
    this.cancel(name);
    const own = this.loops.filter((loop) => loop.layer === name);
    const glide = options.reopenEyes ? REOPEN : GLIDE;
    const target = String(own[0]?.keyframes[0]?.transform ?? "none");
    const pose = own.length === 1 && own[0]!.iterations === 1 && own[0]!.keyframes.length === 1;
    if (pose) {
      this.start(name, element, [{ transform: from }, { transform: target }], { duration: own[0]!.duration, easing: EASE.inOut, fill: "forwards" });
      return;
    }
    const loops = (phase: boolean) => {
      for (const loop of own) {
        const iterations = loop.iterations ?? Number.POSITIVE_INFINITY;
        const animation = this.start(name, element, loop.keyframes.map((frame) => ({ ...frame })), {
          duration: loop.duration,
          iterations,
          fill: iterations === Number.POSITIVE_INFINITY ? "none" : "forwards",
        });
        if (phase && loop.phased !== undefined) animation.currentTime = loop.phased * loop.duration;
      }
    };
    if (from === "none" || from === target) return loops(options.first);
    const glider = this.start(name, element, [{ transform: from }, { transform: target }], { duration: glide, easing: EASE.out, fill: own.length > 0 ? "forwards" : "none" });
    // The loops start only once the glide is over, never alongside it: Chrome runs two transform
    // animations that play on one element on the main thread ("incompatible animations").
    if (own.length > 0) {
      glider.addEventListener("finish", () => {
        this.cancel(name);
        loops(false);
      });
    }
  }

  /** A one-shot gesture over whatever the state is doing. */
  react(name: AvatarReaction) {
    const element = this.layer("react");
    if (element === null || typeof element.animate !== "function") return;
    const reaction = REACTIONS[name];
    const from = this.animations.get("react")?.length ? presentation(element) : "none";
    this.cancel("react");
    const keyframes: Array<Keyframe> = reaction.keyframes.map((frame) => ({ ...frame }));
    if (from !== "none" && name !== "spin") keyframes[0] = { ...keyframes[0], transform: from };
    const animation = this.start("react", element, keyframes, { duration: reaction.duration });
    if (!this.visible) animation.finish();
  }

  setVisible(visible: boolean) {
    if (visible === this.visible) return;
    this.visible = visible;
    for (const list of this.animations.values()) {
      for (const animation of list) {
        if (visible && animation.playState === "paused") animation.play();
        if (!visible && animation.playState === "running") animation.pause();
      }
    }
  }

  stop() {
    for (const name of this.animations.keys()) this.cancel(name);
  }

  private start(name: RigLayer, element: HTMLElement, keyframes: Array<Keyframe>, timing: KeyframeAnimationOptions): Animation {
    const animation = element.animate(keyframes, timing);
    if (!this.visible) animation.pause();
    const list = this.animations.get(name) ?? [];
    list.push(animation);
    this.animations.set(name, list);
    animation.addEventListener("finish", () => {
      if (animation.effect?.getTiming().fill === "forwards") return;
      const current = this.animations.get(name);
      if (current) this.animations.set(name, current.filter((entry) => entry !== animation));
    });
    return animation;
  }

  private cancel(name: RigLayer) {
    for (const animation of this.animations.get(name) ?? []) animation.cancel();
    this.animations.delete(name);
  }
}

type Watcher = (visible: boolean) => void;
const watchers = new Map<Element, { readonly notify: Watcher; intersecting: boolean }>();
let observer: IntersectionObserver | null = null;

const shownTab = () => typeof document === "undefined" || document.visibilityState === "visible";
const notifyAll = () => {
  for (const watcher of watchers.values()) watcher.notify(watcher.intersecting && shownTab());
};

/** Calls `notify` whenever the element comes into or leaves view (on screen and in a shown tab). */
export function watchVisibility(element: Element, notify: Watcher): () => void {
  if (typeof IntersectionObserver === "undefined") return () => undefined;
  if (observer === null) {
    document.addEventListener("visibilitychange", notifyAll);
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const watcher = watchers.get(entry.target);
        if (!watcher) continue;
        watcher.intersecting = entry.isIntersecting;
        watcher.notify(entry.isIntersecting && shownTab());
      }
    });
  }
  watchers.set(element, { notify, intersecting: true });
  observer.observe(element);
  return () => {
    watchers.delete(element);
    observer?.unobserve(element);
    if (watchers.size === 0) {
      observer?.disconnect();
      observer = null;
      document.removeEventListener("visibilitychange", notifyAll);
    }
  };
}
