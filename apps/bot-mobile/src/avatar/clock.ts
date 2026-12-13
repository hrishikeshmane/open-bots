/**
 * One clock for every avatar on screen (bot-ui player.ts, without the Lottie player): a single
 * frame loop that runs only while some avatar is in the middle of a clip, and a single timer for
 * the earliest of the resting avatars' next beats. Pure: the host (frames, timers, time) is passed
 * in, so the tests drive it by hand; ./runtime.ts gives it React Native's.
 *
 * What it costs:
 * - A resting avatar has no frame callback and no timer of its own: the clock keeps one timer, for
 *   whichever rest ends first.
 * - An avatar draws only when the frame to show differs from the one shown; a snapped character's
 *   frame is the one its hold began on (the animation's `changes`), so it draws 24 times a second
 *   at most, and only while it moves.
 * - Paused (the app in the background) nothing runs: every avatar holds its state's pose. Hidden
 *   (off screen) an avatar leaves the clock and holds its pose; shown, it rests a beat first.
 */
import { heldFrom } from "./evaluate";
import type { AvatarReaction, AvatarState, Tier } from "./motion.ts";
import { Performer } from "./performer.ts";

export interface ClockHost {
  readonly now: () => number;
  readonly frame: (callback: () => void) => unknown;
  readonly cancelFrame: (handle: unknown) => void;
  readonly later: (callback: () => void, ms: number) => unknown;
  readonly cancelLater: (handle: unknown) => void;
}

export interface Actor {
  /** Draws the frame for `now`. `busy`: it needs the next frame too; else `rest` ms until its next beat, or null for none. */
  tick(now: number): { readonly busy: boolean; readonly rest: number | null };
  /** Its rest is over: start the next beat. */
  beat(now: number): void;
  /** Drop what is playing and hold the pose. */
  settle(): void;
}

export class AvatarClock {
  private readonly members = new Set<Actor>();
  private readonly active = new Set<Actor>();
  /** A resting actor and when its rest ends. */
  private readonly sleeping = new Map<Actor, number>();
  private frameHandle: unknown = null;
  private timerHandle: unknown = null;
  private timerAt = Number.POSITIVE_INFINITY;
  private running = true;

  constructor(private readonly host: ClockHost) {}

  /** Puts `actor` on the clock (or back to work after a change): it ticks from the next frame. */
  wake(actor: Actor) {
    this.members.add(actor);
    this.sleeping.delete(actor);
    this.active.add(actor);
    this.schedule();
  }

  /** Takes `actor` off the clock: no frames, no beat. */
  remove(actor: Actor) {
    this.members.delete(actor);
    this.active.delete(actor);
    this.sleeping.delete(actor);
    this.schedule();
  }

  /** false holds every avatar in its pose and runs nothing; true carries on. */
  setRunning(running: boolean) {
    if (running === this.running) return;
    this.running = running;
    if (!running) {
      this.active.clear();
      this.sleeping.clear();
      for (const actor of this.members) actor.settle();
      this.schedule();
      return;
    }
    for (const actor of this.members) this.active.add(actor);
    this.schedule();
  }

  /** What is pending, for tests: a frame callback, and when the one timer fires. */
  pending(): { readonly frame: boolean; readonly timerAt: number | null } {
    return { frame: this.frameHandle !== null, timerAt: this.timerHandle === null ? null : this.timerAt };
  }

  private onFrame = () => {
    this.frameHandle = null;
    const now = this.host.now();
    for (const actor of [...this.active]) {
      const { busy, rest } = actor.tick(now);
      if (busy) continue;
      this.active.delete(actor);
      if (rest !== null) this.sleeping.set(actor, now + rest);
    }
    this.schedule();
  };

  private onTimer = () => {
    this.timerHandle = null;
    this.timerAt = Number.POSITIVE_INFINITY;
    const now = this.host.now();
    for (const [actor, at] of [...this.sleeping]) {
      // A timer may fire a hair early.
      if (at > now + 1) continue;
      this.sleeping.delete(actor);
      actor.beat(now);
      this.active.add(actor);
    }
    this.schedule();
  };

  private schedule() {
    const wantFrame = this.running && this.active.size > 0;
    if (wantFrame && this.frameHandle === null) this.frameHandle = this.host.frame(this.onFrame);
    if (!wantFrame && this.frameHandle !== null) {
      this.host.cancelFrame(this.frameHandle);
      this.frameHandle = null;
    }
    const earliest = this.running ? Math.min(...this.sleeping.values()) : Number.POSITIVE_INFINITY;
    if (earliest === this.timerAt && this.timerHandle !== null) return;
    if (this.timerHandle !== null) this.host.cancelLater(this.timerHandle);
    this.timerHandle = null;
    this.timerAt = earliest;
    if (Number.isFinite(earliest)) this.timerHandle = this.host.later(this.onTimer, Math.max(0, earliest - this.host.now()));
  }
}

/**
 * One avatar's performance on a clock (bot-ui player.ts `AvatarPlayer`): its Performer, the frame
 * it shows, and whether it is in view. `onFrame` is called with each new frame to draw.
 */
export class AvatarActor implements Actor {
  private readonly performer: Performer;
  private shown = -1;
  private visible = true;

  constructor(
    private readonly clock: AvatarClock,
    family: "pixel" | "flat",
    tier: Tier,
    seed: string,
    /** The animation's frames where anything changes (a snapped family), else null. */
    private readonly changes: ReadonlyArray<number> | null,
    private readonly onFrame: (frame: number) => void,
  ) {
    this.performer = new Performer(family, tier, seed);
  }

  /** `first`: the avatar has just appeared, so it wears the state without acting out the change. */
  setState(state: AvatarState | null, now: number, first: boolean) {
    this.performer.setState(state, now, first);
    this.wake();
  }

  react(name: AvatarReaction, now: number) {
    this.performer.react(name, now);
    this.wake();
  }

  /** Out of view it holds its pose and leaves the clock. */
  setVisible(visible: boolean) {
    if (visible === this.visible) return;
    this.visible = visible;
    if (visible) return this.wake();
    this.clock.remove(this);
    this.settle();
  }

  destroy() {
    this.visible = false;
    this.clock.remove(this);
  }

  tick(now: number) {
    const { frame, busy } = this.performer.step(now);
    this.show(frame);
    return { busy, rest: busy ? null : this.performer.nextBeat() };
  }

  beat(now: number) {
    this.performer.beat(now);
  }

  settle() {
    // Nothing draws while it is out of view or the app is away; the next tick shows the pose.
    this.performer.settle();
  }

  private show(frame: number) {
    const drawn = this.changes === null ? frame : heldFrom(this.changes, frame);
    if (drawn === this.shown) return;
    this.shown = drawn;
    this.onFrame(drawn);
  }

  private wake() {
    if (this.visible) this.clock.wake(this);
  }
}
