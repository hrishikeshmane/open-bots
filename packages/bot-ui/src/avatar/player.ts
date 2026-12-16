/**
 * Plays a character's Lottie animation in the page. The player script (../vendor/lottie-light.js)
 * and each character's animation (./generated) load on first use, after the page has painted; until
 * then, and whenever motion is off, the avatar is its still drawing.
 *
 * What it costs:
 * - Every avatar sleeps on one clock (./clock.ts) with one timer, set for the earliest time any of
 *   them next draws something. A snapped character (the pixel family) wakes only on a frame whose
 *   drawing differs from the one shown (`Performer.nextChange`), never on the frames between, and a
 *   resting one only for its next beat; a family drawn on a curve asks for display frames while it moves.
 * - Beats start on a shared frame grid, so avatars that move in the same frame share its paint.
 * - The player touches only the attributes that changed. The body's form (shade, light, grain) is
 *   static art laid in once (lottie.ts `dressAnimation`).
 * - An avatar that is off screen or in a hidden tab holds its pose: no frames, no timers. One that
 *   has never been in view has no player at all (BotAvatar makes it when it first comes into view).
 */
import { AVATAR_FAMILIES, type AvatarFamily, type AvatarShapeId } from "@open-bots/bot-kit/domain";

import type { LottieAnimation } from "../vendor/lottie-light.js";
import { ANIMATIONS } from "./generated/index.ts";
import { CHARACTER } from "./characters.ts";
import { AvatarClock, type Sleeper } from "./clock.ts";
import { dressAnimation } from "./lottie.ts";
import type { AvatarReaction, AvatarState, Tier } from "./motion.ts";
import { Performer } from "./performer.ts";
import { paintLayers, type Detail } from "./still.ts";

let speed = 1;
let base = 0;
let mark = 0;
const realNow = () => (typeof performance === "undefined" ? 0 : performance.now());

/** Avatar time in ms: real time at the current speed. */
export const avatarNow = () => base + (realNow() - mark) * speed;

/** Every avatar at `next` times its speed (the gallery's slow motion); rests and holds stretch too. */
export function setAvatarSpeed(next: number) {
  base = avatarNow();
  mark = realNow();
  speed = next;
}

/** `ms` of avatar time in real ms, at the current speed. */
export const avatarTime = (ms: number) => ms / speed;

const familyOf = (shape: AvatarShapeId): AvatarFamily => ((AVATAR_FAMILIES.pixel as ReadonlyArray<string>).includes(shape) ? "pixel" : "flat");

let script: Promise<typeof import("../vendor/lottie-light.js")> | null = null;
const data = new Map<AvatarShapeId, Promise<unknown>>();
const loadScript = () => (script ??= import("../vendor/lottie-light.js"));
const loadData = (shape: AvatarShapeId) => {
  let loading = data.get(shape);
  if (loading === undefined) {
    loading = ANIMATIONS[shape]().then((module) => module.default);
    data.set(shape, loading);
  }
  return loading;
};

/**
 * Building an animation's svg takes a millisecond or two, and a roster's worth of avatars finish
 * loading in the same instant. They are built a few per frame, so no frame is held up by them.
 */
const MOUNT_BUDGET = 4;
const mounts: Array<() => void> = [];
let mounting = 0;
function runMounts() {
  mounting = 0;
  const until = realNow() + MOUNT_BUDGET;
  do mounts.shift()?.();
  while (mounts.length > 0 && realNow() < until);
  if (mounts.length > 0) mounting = requestAnimationFrame(runMounts);
}
function enqueueMount(mount: () => void) {
  mounts.push(mount);
  if (mounting === 0) mounting = requestAnimationFrame(runMounts);
}

/** The page's avatar clock: its delays are avatar time, so the gallery's slow motion stretches them too. */
let pageClock: AvatarClock | null = null;
const clock = () =>
  (pageClock ??= new AvatarClock({
    now: avatarNow,
    setTimer: (run, ms) => setTimeout(run, avatarTime(ms)),
    clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    frame: (run) => requestAnimationFrame(run),
    cancelFrame: (handle) => cancelAnimationFrame(handle as number),
  }));

export class AvatarPlayer implements Sleeper {
  private readonly performer: Performer;
  private animation: LottieAnimation | null = null;
  private shown = -1;
  /** A snapped character's frames where anything changes (lottie.ts writes them): the rest repeat one of these. */
  private changes: ReadonlyArray<number> | null = null;
  /** Asleep until its next beat (else until its next frame, or not on the clock at all). */
  private resting = false;
  private visible = true;
  private destroyed = false;
  /** A reaction asked for before the animation had loaded: it plays once it has. */
  private waiting: AvatarReaction | null = null;

  /** `stage` is the element the animation is drawn into; `detail` what its size keeps; `onReady` runs once it shows its first frame. */
  constructor(
    private readonly stage: HTMLElement,
    shape: AvatarShapeId,
    tier: Tier,
    seed: string,
    detail: Detail,
    onReady: () => void,
  ) {
    this.performer = new Performer(familyOf(shape), tier, seed);
    // Without a frame clock (a test, a server) nothing plays. A load that fails (offline, a stale
    // build) leaves the still drawing in place.
    if (typeof requestAnimationFrame !== "function") return;
    Promise.all([loadScript(), loadData(shape)]).then(
      ([lottie, animationData]) =>
        enqueueMount(() => {
          if (this.destroyed) return;
          const animation = lottie.default.loadAnimation({
            container: stage,
            renderer: "svg",
            loop: false,
            autoplay: false,
            // The player completes the data in place, so each avatar gets its own copy; one too
            // small for glints drops them, so a blink writes nothing for them.
            animationData: detail.glint ? structuredClone(animationData) : withoutGlints(structuredClone(animationData)),
            // size-full and text-current: lists that size and tint their icons leave the art alone.
            rendererSettings: { viewBoxOnly: true, className: "block size-full overflow-visible text-current" },
          });
          // (Whether its edges snap to pixels is inherited from the avatar: BotAvatar sets `shape-rendering`.)
          stage.querySelector("svg")?.setAttribute("aria-hidden", "true");
          // The body wears the Bot's colour and its form: one animation serves every colour.
          dressAnimation(stage, paintLayers(CHARACTER[shape].paint).filter((layer) => detail.grain || !layer.grain));
          this.animation = animation;
          this.changes = (animationData as { readonly changes?: ReadonlyArray<number> }).changes ?? null;
          if (this.waiting !== null) this.performer.react(this.waiting, avatarNow());
          this.waiting = null;
          this.draw(avatarNow());
          onReady();
          this.rouse();
        }),
      () => undefined,
    );
  }

  setState(state: AvatarState | null, first: boolean) {
    this.performer.setState(state, avatarNow(), first);
    this.rouse();
  }

  react(name: AvatarReaction) {
    if (this.animation === null) this.waiting = name;
    else this.performer.react(name, avatarNow());
    this.rouse();
  }

  /** Off screen or in a hidden tab the avatar holds its pose and runs nothing. */
  setVisible(visible: boolean) {
    if (visible === this.visible) return;
    this.visible = visible;
    if (visible) return this.rouse();
    clock().cancel(this);
    this.resting = false;
    this.performer.settle();
  }

  destroy() {
    this.destroyed = true;
    clock().cancel(this);
    this.animation?.destroy();
    this.animation = null;
    this.stage.replaceChildren();
  }

  /** Something changed (a state, a reaction, back in view): draw on the next display frame. */
  private rouse() {
    if (this.animation === null || !this.visible || this.destroyed) return;
    this.resting = false;
    clock().nextFrame(this);
  }

  /** The clock's call: a rest that ends starts the next beat; then the frame for `now`. */
  readonly wake = (now: number) => {
    if (this.animation === null || this.destroyed) return;
    if (this.resting) this.performer.beat(now);
    this.resting = false;
    this.draw(now);
  };

  /** Draws the frame for `now`, then sleeps until the drawing next changes, or rests until the next beat. */
  draw(now: number) {
    if (this.animation === null) return;
    const { frame, busy } = this.performer.step(now);
    // A held frame draws nothing new: show the frame where its hold began, and skip it if shown.
    const drawn = this.changes === null ? frame : heldFrom(this.changes, frame);
    if (drawn !== this.shown) {
      this.shown = drawn;
      this.animation.goToAndStop(drawn, true);
    }
    if (!this.visible || this.destroyed) return;
    const next = busy ? this.performer.nextChange(now, this.changes) : null;
    if (next !== null) return this.performer.smooth ? clock().nextFrame(this) : clock().at(this, next);
    const rest = busy ? null : this.performer.nextBeat();
    if (rest === null) return clock().cancel(this);
    // The beat starts on the page's frame grid, so avatars whose beats fall in the same frame repaint
    // together: one paint instead of two, and the rest ends at most a frame later.
    const grid = this.performer.frameMs;
    this.resting = true;
    clock().at(this, Math.ceil((now + rest) / grid) * grid);
  }
}

/** An animation's data with its glint group taken out (lottie.ts names it "glint"). */
export function withoutGlints<T>(data: T): T {
  const strip = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (let index = node.length - 1; index >= 0; index -= 1) {
        const item = node[index] as { readonly ty?: string; readonly nm?: string } | null;
        if (item?.ty === "gr" && item.nm === "glint") node.splice(index, 1);
        else strip(item);
      }
    } else if (node !== null && typeof node === "object") for (const value of Object.values(node)) strip(value);
  };
  strip(data);
  return data;
}

/** The last frame in `changes` (sorted) at or before `frame`: the frame whose drawing `frame` holds. */
export function heldFrom(changes: ReadonlyArray<number>, frame: number): number {
  let [low, high] = [0, changes.length - 1];
  if (high < 0 || frame < changes[0]!) return frame;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (changes[mid]! <= frame) low = mid;
    else high = mid - 1;
  }
  return changes[low]!;
}

/**
 * How long the page goes without a scroll before an avatar that came into view gets its player.
 * A fling passes rows nobody reads, and making a player costs a few ms each (the animation's svg
 * and a copy of its data): a list that moves keeps its rows' still drawings, the same pose.
 */
export const STILL_MS = 150;
let lastScroll = -Infinity;
let scrollWatched = false;
const noteScroll = () => {
  lastScroll = Date.now();
};
/** From the first avatar that watches the view, the page's scrolls are noted (one passive listener, kept). */
function watchScrolls() {
  if (scrollWatched || typeof document === "undefined") return;
  scrollWatched = true;
  document.addEventListener("scroll", noteScroll, { capture: true, passive: true });
}

/**
 * Runs `run` now if nothing on the page has scrolled for STILL_MS, else once it has; the returned
 * function cancels it. Any scroll counts (a scroll event reaches a document listener that captures).
 */
export function whenStill(run: () => void): () => void {
  watchScrolls();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    timer = undefined;
    const since = Date.now() - lastScroll;
    // A clock set back since the last scroll (since < 0) counts as still: never a face held for good.
    if (since < 0 || since >= STILL_MS) run();
    else timer = setTimeout(check, STILL_MS - since);
  };
  check();
  return () => clearTimeout(timer);
}

type Watcher = (visible: boolean) => void;
const watchers = new Map<Element, { readonly notify: Watcher; intersecting: boolean }>();
let observer: IntersectionObserver | null = null;

const shownTab = () => typeof document === "undefined" || document.visibilityState === "visible";
const notifyAll = () => {
  for (const watcher of watchers.values()) watcher.notify(watcher.intersecting && shownTab());
};

/**
 * Calls `notify` with whether the element is in view (on screen and in a shown tab): once when that
 * is first known, then on every change. Where the browser cannot tell, it is in view.
 */
export function watchVisibility(element: Element, notify: Watcher): () => void {
  watchScrolls();
  if (typeof IntersectionObserver === "undefined") {
    notify(true);
    return () => undefined;
  }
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
  // Not in view until the observer says so: its first report comes within a frame.
  watchers.set(element, { notify, intersecting: false });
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
