/**
 * Plays motion data (./motion) on an avatar's wrapper layers with WAAPI.
 * - A state change never jumps: a layer with a one-shot clip starts it from where it is; a layer
 *   that loops first glides there (MORPH, ease-out); every other layer glides home.
 * - Beats run one at a time with a seeded rest between them, on a timer. Between beats nothing
 *   runs, so a resting avatar costs no frames at all.
 * - A face change is a blink: the eyes shut (`closeEyes`), the new face renders, they open past
 *   full and settle (`openEyes`). Nothing else touches the eyes meanwhile.
 * - `setVisible(false)` (off screen, hidden tab) pauses what runs and skips beats.
 */
import { EASE, MORPH, REACTIONS, type AvatarReaction, type Beats, type Clip, type MotionLayer, type Tempo } from "./motion";

export type RigLayer = MotionLayer | "react";

const MOTION_LAYERS: ReadonlyArray<MotionLayer> = ["sway", "body", "limb", "gaze", "lids", "shut"];
const EYES: ReadonlySet<RigLayer> = new Set(["lids", "shut"]);
const CLOSE = 80;
const OPEN = 200;

let speed = 1;
const playing = new Set<AvatarRig>();

/** Every avatar at `next` times its speed (the gallery's slow motion); rests and holds stretch too. */
export function setAvatarSpeed(next: number) {
  speed = next;
  for (const rig of playing) rig.retime();
}

/** `ms` of avatar time in real ms, at the current speed. */
export const avatarTime = (ms: number) => ms / speed;

const presentation = (element: Element) => {
  const transform = getComputedStyle(element).transform;
  return transform === "" ? "none" : transform;
};

const pageTime = () => {
  const now = typeof document === "undefined" ? null : document.timeline?.currentTime;
  return typeof now === "number" ? now : 0;
};

const between = (tempo: Tempo, [low, high]: readonly [number, number]) => (low + tempo.random() * (high - low)) * tempo.rate;

export class AvatarRig {
  private readonly animations = new Map<RigLayer, Array<Animation>>();
  private visible = true;
  private beats: Beats | null = null;
  private tempo: Tempo | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private since = 0;
  private shut: (() => void) | null = null;
  private swapping = false;

  constructor(private readonly layer: (name: RigLayer) => HTMLElement | null) {}

  /** Starts a state. `first`: nothing played before (a mount), so loops start at the Bot's phase. */
  play(motion: { readonly clips: ReadonlyArray<Clip>; readonly beats: Beats | null }, tempo: Tempo, first: boolean) {
    playing.add(this);
    clearTimeout(this.timer);
    this.tempo = tempo;
    this.beats = motion.beats;
    this.since = Date.now();
    for (const name of MOTION_LAYERS) {
      if (EYES.has(name) && this.swapping) continue;
      this.enter(name, motion.clips.find((clip) => clip.layer === name), first);
    }
    if (motion.beats) this.schedule(MORPH + between(tempo, [0, motion.beats.gap[1]]));
  }

  private enter(name: MotionLayer, clip: Clip | undefined, first: boolean) {
    const element = this.layer(name);
    if (element === null || typeof element.animate !== "function") return;
    const from = first ? "none" : presentation(element);
    this.cancel(name);
    if (clip === undefined) {
      if (from !== "none") this.start(name, element, [{ transform: from }, { transform: "none" }], { duration: MORPH, easing: EASE.out });
      return;
    }
    const iterations = clip.iterations ?? 1;
    if (iterations === 1) {
      const frames = clip.keyframes.map((frame) => ({ ...frame }));
      if (frames.length === 1) frames.unshift({ transform: from, easing: EASE.out });
      else if (from !== "none") frames[0] = { ...frames[0], transform: from };
      this.start(name, element, frames, { duration: clip.duration, fill: clip.holds ? "forwards" : "none" });
      return;
    }
    const loop = (phase: boolean) => {
      const animation = this.start(name, element, clip.keyframes.map((frame) => ({ ...frame })), {
        duration: clip.duration,
        iterations,
        fill: Number.isFinite(iterations) ? "forwards" : "none",
      });
      // On a mount the loop is where the page's clock says it would be, so a remount (a sidebar
      // reorder, a new chat header) picks it up mid-stride instead of restarting it.
      if (phase && clip.phased !== undefined) animation.currentTime = (pageTime() * speed + clip.phased * clip.duration) % clip.duration;
    };
    if (from === "none") return loop(first);
    const target = String(clip.keyframes[0]?.transform ?? "none");
    const glide = this.start(name, element, [{ transform: from }, { transform: target }], { duration: MORPH, easing: EASE.out, fill: "forwards" });
    // The loop starts once the glide is over, never alongside it: Chrome runs two transform
    // animations that play on one element on the main thread ("incompatible animations").
    glide.addEventListener("finish", () => {
      this.cancel(name);
      loop(false);
    });
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.beat(), avatarTime(ms));
  }

  private beat() {
    const { beats, tempo } = this;
    if (beats === null || tempo === null) return;
    let length = 0;
    if (this.visible) {
      for (const clip of beats.next(tempo, (Date.now() - this.since) * speed)) {
        const element = this.layer(clip.layer);
        if (element === null || typeof element.animate !== "function" || (EYES.has(clip.layer) && this.swapping)) continue;
        this.cancel(clip.layer);
        this.start(clip.layer, element, clip.keyframes.map((frame) => ({ ...frame })), { duration: clip.duration });
        length = Math.max(length, clip.duration);
      }
    }
    this.schedule(length + between(tempo, beats.gap));
  }

  /** The eyes shut; `then` runs once they are (at once when nothing can play). */
  closeEyes(then: () => void) {
    this.shut = then;
    if (this.swapping) return;
    const element = this.layer("lids");
    if (element === null || typeof element.animate !== "function" || !this.visible) return this.opened();
    this.swapping = true;
    const from = presentation(element);
    this.cancel("lids");
    this.cancel("shut");
    const close = this.start("lids", element, [{ transform: from }, { transform: "scaleY(0.1)" }], { duration: CLOSE, easing: EASE.fall, fill: "forwards" });
    close.addEventListener("finish", () => this.opened());
  }

  private opened() {
    const then = this.shut;
    this.shut = null;
    then?.();
  }

  /** Opens eyes that `closeEyes` shut, past full and back; nothing when they are open. */
  openEyes() {
    if (!this.swapping) return;
    this.swapping = false;
    const element = this.layer("lids");
    if (element === null) return;
    this.cancel("lids");
    this.start(
      "lids",
      element,
      [
        { offset: 0, transform: "scaleY(0.1)", easing: EASE.out },
        { offset: 0.65, transform: "scaleY(1.06)", easing: EASE.sine },
        { offset: 1, transform: "scaleY(1)" },
      ],
      { duration: OPEN },
    );
  }

  /** A one-shot gesture over whatever the state is doing. */
  react(name: AvatarReaction) {
    const element = this.layer("react");
    if (element === null || typeof element.animate !== "function") return;
    playing.add(this);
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

  retime() {
    for (const list of this.animations.values()) for (const animation of list) animation.playbackRate = speed;
  }

  stop() {
    clearTimeout(this.timer);
    this.beats = null;
    this.shut = null;
    this.swapping = false;
    for (const name of [...this.animations.keys()]) this.cancel(name);
    playing.delete(this);
  }

  private start(name: RigLayer, element: HTMLElement, keyframes: Array<Keyframe>, timing: KeyframeAnimationOptions): Animation {
    const animation = element.animate(keyframes, timing);
    if (speed !== 1) animation.playbackRate = speed;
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
