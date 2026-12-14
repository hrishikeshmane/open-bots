/**
 * The one clock every avatar sleeps on. An avatar asks to be woken at a time (its next drawn frame
 * or its next beat, in avatar ms) or on the next display frame (a family drawn on a curve, which
 * changes every frame while it moves). The clock keeps one timer, for the earliest time asked, and
 * asks for a display frame only while an avatar wants one: a page of resting or holding avatars
 * runs nothing between their frames.
 */
export interface Sleeper {
  readonly wake: (now: number) => void;
}

/** What the clock runs on: the page's timers and frames, or a test's. Times and delays are avatar ms. */
export interface ClockHost {
  readonly now: () => number;
  readonly setTimer: (run: () => void, ms: number) => unknown;
  readonly clearTimer: (handle: unknown) => void;
  readonly frame: (run: () => void) => unknown;
  readonly cancelFrame: (handle: unknown) => void;
}

/** Sleepers due this close after the earliest are woken with it: one task, one paint, instead of several. */
export const COALESCE_MS = 8;

export class AvatarClock {
  private readonly due = new Map<Sleeper, number>();
  private readonly everyFrame = new Set<Sleeper>();
  private timer: { readonly handle: unknown; readonly at: number } | null = null;
  private frameHandle: unknown = null;
  /** While sleepers wake they ask again; the clock arms once, after them. */
  private waking = false;

  constructor(private readonly host: ClockHost) {}

  /** Wakes `sleeper` at `time` (avatar ms), replacing whatever it had asked for. */
  at(sleeper: Sleeper, time: number) {
    this.everyFrame.delete(sleeper);
    this.due.set(sleeper, time);
    this.arm();
  }

  /** Wakes `sleeper` on the next display frame, once. */
  nextFrame(sleeper: Sleeper) {
    this.due.delete(sleeper);
    this.everyFrame.add(sleeper);
    this.arm();
  }

  cancel(sleeper: Sleeper) {
    this.due.delete(sleeper);
    this.everyFrame.delete(sleeper);
    this.arm();
  }

  /** How many avatars wait on the clock (a test's view). */
  get waiting(): number {
    return this.due.size + this.everyFrame.size;
  }

  private arm() {
    if (this.waking) return;
    if (this.everyFrame.size > 0) {
      if (this.frameHandle === null) this.frameHandle = this.host.frame(this.onFrame);
    } else if (this.frameHandle !== null) {
      this.host.cancelFrame(this.frameHandle);
      this.frameHandle = null;
    }
    let earliest = Infinity;
    for (const time of this.due.values()) earliest = Math.min(earliest, time);
    if (this.timer !== null && this.timer.at === earliest) return;
    if (this.timer !== null) this.host.clearTimer(this.timer.handle);
    this.timer = earliest === Infinity ? null : { handle: this.host.setTimer(this.onTimer, Math.max(0, earliest - this.host.now())), at: earliest };
  }

  private readonly onTimer = () => {
    this.timer = null;
    this.run(this.host.now() + COALESCE_MS, []);
  };

  private readonly onFrame = () => {
    this.frameHandle = null;
    const framed = [...this.everyFrame];
    this.everyFrame.clear();
    this.run(this.host.now() + COALESCE_MS, framed);
  };

  /**
   * Wakes the frame's sleepers and every one due by `until`; each asks again for what it wants next.
   * One woken a little early is woken at its own time, so it draws the frame it asked for.
   */
  private run(until: number, framed: Array<Sleeper>) {
    const now = this.host.now();
    const woken: Array<readonly [Sleeper, number]> = framed.map((sleeper) => [sleeper, now]);
    for (const [sleeper, time] of this.due) {
      if (time > until) continue;
      this.due.delete(sleeper);
      woken.push([sleeper, Math.max(now, time)]);
    }
    this.waking = true;
    // One avatar whose draw throws stops only itself: the rest are still woken and the clock is
    // armed again (every avatar shares this one timer, so a throw here used to freeze them all).
    // The first error is still thrown, after that, so it is reported as before.
    const failures: Array<unknown> = [];
    try {
      for (const [sleeper, time] of woken) {
        try {
          sleeper.wake(time);
        } catch (error) {
          failures.push(error);
        }
      }
    } finally {
      this.waking = false;
      this.arm();
    }
    if (failures.length > 0) throw failures[0];
  }
}
