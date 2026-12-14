import { describe, expect, it } from "vite-plus/test";

import { AvatarClock, COALESCE_MS, type ClockHost, type Sleeper } from "./clock";
import { Performer } from "./performer";
import { heldFrom } from "./player";
import bubble from "./generated/bubble.json";

/** A page's timers and frames, run by hand: what the clock asked for, and when. */
function fakeHost() {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { readonly at: number; readonly run: () => void }>();
  const frames = new Map<number, () => void>();
  const asked = { timers: 0, frames: 0 };
  const host: ClockHost = {
    now: () => now,
    setTimer: (run, ms) => {
      asked.timers += 1;
      timers.set(++id, { at: now + ms, run });
      return id;
    },
    clearTimer: (handle) => void timers.delete(handle as number),
    frame: (run) => {
      asked.frames += 1;
      frames.set(++id, run);
      return id;
    },
    cancelFrame: (handle) => void frames.delete(handle as number),
  };
  /** Moves time on to `until`, firing each timer at its time and a display frame every 1000/60 ms. */
  const advance = (until: number) => {
    let nextFrame = Math.ceil(now / (1000 / 60) + 1e-9) * (1000 / 60);
    for (;;) {
      const timer = [...timers].toSorted(([, a], [, b]) => a.at - b.at)[0];
      const frameDue = frames.size > 0 ? nextFrame : Infinity;
      const at = Math.min(timer?.[1].at ?? Infinity, frameDue);
      if (at > until) break;
      now = Math.max(now, at);
      if (timer !== undefined && timer[1].at === at) {
        timers.delete(timer[0]);
        timer[1].run();
      } else {
        const due = [...frames.values()];
        frames.clear();
        nextFrame += 1000 / 60;
        for (const run of due) run();
      }
    }
    now = until;
  };
  return { host, asked, advance, pending: () => ({ timers: timers.size, frames: frames.size }) };
}

/** A pixel avatar on the clock the way the player runs one: draws what changed, then sleeps until the next change or beat. */
function pixelSleeper(clock: AvatarClock, seed: string, changes: ReadonlyArray<number>, drawn: Array<readonly [number, number]>) {
  const performer = new Performer("pixel", "row", seed);
  let resting = false;
  let shown = -1;
  const sleeper: Sleeper = {
    wake: (now) => {
      if (resting) performer.beat(now);
      resting = false;
      const { frame, busy } = performer.step(now);
      const held = heldFrom(changes, frame);
      if (held !== shown) drawn.push([now, (shown = held)]);
      const next = busy ? performer.nextChange(now, changes) : null;
      if (next !== null) return clock.at(sleeper, next);
      const rest = busy ? null : performer.nextBeat();
      if (rest === null) return clock.cancel(sleeper);
      resting = true;
      clock.at(sleeper, now + rest);
    },
  };
  return { performer, sleeper };
}

const changes = (bubble as { readonly changes: ReadonlyArray<number> }).changes;

describe("the avatars' clock", () => {
  it("asks for no display frame while nothing is due: a resting avatar has one timer, for its beat", () => {
    const { host, asked, advance, pending } = fakeHost();
    const clock = new AvatarClock(host);
    const woken: Array<number> = [];
    clock.at({ wake: (now) => void woken.push(now) }, 3000);
    advance(2999);
    expect(woken).toEqual([]);
    expect(asked).toEqual({ timers: 1, frames: 0 });
    advance(3001);
    expect(woken).toEqual([3000]);
    expect(pending()).toEqual({ timers: 0, frames: 0 });
  });

  it("keeps one timer for many avatars, for the earliest of them", () => {
    const { host, advance, pending } = fakeHost();
    const clock = new AvatarClock(host);
    const order: Array<number> = [];
    for (const at of [900, 300, 600, 1200]) clock.at({ wake: () => void order.push(at) }, at);
    expect(pending()).toEqual({ timers: 1, frames: 0 });
    advance(2000);
    expect(order).toEqual([300, 600, 900, 1200]);
  });

  it("wakes avatars due within a few ms together, each at its own time", () => {
    const { host, asked, advance } = fakeHost();
    const clock = new AvatarClock(host);
    const woken: Array<number> = [];
    clock.at({ wake: (now) => void woken.push(now) }, 1000);
    clock.at({ wake: (now) => void woken.push(now) }, 1000 + COALESCE_MS - 1);
    advance(1100);
    expect(woken).toEqual([1000, 1000 + COALESCE_MS - 1]);
    expect(asked.timers).toBe(1);
  });

  it("asks for a display frame only for an avatar that wants one, and stops when it no longer does", () => {
    const { host, asked, advance, pending } = fakeHost();
    const clock = new AvatarClock(host);
    let left = 3;
    const sleeper: Sleeper = { wake: () => (--left > 0 ? clock.nextFrame(sleeper) : clock.cancel(sleeper)) };
    clock.nextFrame(sleeper);
    advance(1000);
    expect(asked.frames).toBe(3);
    expect(pending()).toEqual({ timers: 0, frames: 0 });
    expect(clock.waiting).toBe(0);
  });

  it("drives a roster of idle pixel avatars with no display frame, and shows each frame it would have shown on every frame", () => {
    const { host, asked, advance } = fakeHost();
    const clock = new AvatarClock(host);
    const seeds = Array.from({ length: 16 }, (_, index) => `bot-${index}`);
    const runs = seeds.map((seed) => {
      const drawn: Array<readonly [number, number]> = [];
      const { performer, sleeper } = pixelSleeper(clock, seed, changes, drawn);
      performer.setState("idle", 0, true);
      clock.nextFrame(sleeper);
      return { seed, drawn };
    });
    advance(60_000);
    // Only the first draw of each took a display frame.
    expect(asked.frames).toBe(1);
    // Far fewer wakes than a frame loop: well under one per avatar per second.
    expect(asked.timers).toBeLessThan(16 * 60);
    for (const { drawn } of runs) expect(new Set(drawn.map(([, frame]) => frame)).size).toBeGreaterThan(3);
  });
});

describe("when a pixel avatar's drawing next changes", () => {
  /** Every change of the drawn frame, sampled every 0.1 ms, against waking only at `nextChange`. */
  function compare(setup: (performer: Performer) => void, from: number, ms: number) {
    const dense = new Performer("pixel", "row", "ana");
    const sparse = new Performer("pixel", "row", "ana");
    setup(dense);
    setup(sparse);
    const seen: Array<readonly [number, number]> = [];
    let last = -1;
    for (let now = from; now < from + ms; now += 0.1) {
      const held = heldFrom(changes, dense.step(now).frame);
      if (held !== last) seen.push([now, (last = held)]);
    }
    const woken: Array<readonly [number, number]> = [];
    let shown = -1;
    for (let now: number | null = from; now !== null && now < from + ms; ) {
      const held = heldFrom(changes, sparse.step(now).frame);
      if (held !== shown) woken.push([now, (shown = held)]);
      const next = sparse.nextChange(now, changes);
      expect(next === null || next > now).toBe(true);
      now = next;
    }
    expect(woken.map(([, frame]) => frame)).toEqual(seen.map(([, frame]) => frame));
    woken.forEach(([at], index) => expect(Math.abs(at - seen[index]![0])).toBeLessThan(0.2));
    return woken.length;
  }

  it("wakes on exactly the frames a working loop's drawing changes, on time", () => {
    expect(compare((performer) => performer.setState("working", 0, true), 0, 6000)).toBeGreaterThan(4);
  });

  it("wakes on exactly the frames of a change of state, its intro and a reaction", () => {
    compare((performer) => {
      performer.setState("asleep", 0, true);
      performer.setState("needs-you", 100);
    }, 100, 3000);
    compare((performer) => {
      performer.setState("idle", 0, true);
      performer.react("pop", 50);
    }, 50, 2000);
    compare((performer) => performer.setState("done", 0, true), 0, 3000);
  });

  it("is null once nothing plays: the avatar rests until its next beat", () => {
    const performer = new Performer("pixel", "row", "ana");
    performer.setState("idle", 0, true);
    expect(performer.step(0).busy).toBe(false);
    expect(performer.nextChange(0, changes)).toBeNull();
  });
});

describe("one avatar that fails", () => {
  it("stops only itself: the others are still woken on time, the clock keeps running, and the error is still thrown", () => {
    const { host, advance } = fakeHost();
    const clock = new AvatarClock(host);
    const woke: Array<number> = [];
    const broken: Sleeper = {
      wake: () => {
        throw new Error("draw failed");
      },
    };
    const fine: Sleeper = {
      wake: (now) => {
        woke.push(now);
        clock.at(fine, now + 100);
      },
    };
    clock.at(broken, 10);
    clock.at(fine, 12);
    expect(() => advance(20)).toThrow("draw failed");
    expect(woke).toEqual([12]);
    advance(250);
    expect(woke).toEqual([12, 112, 212]);
    expect(clock.waiting).toBe(1);
  });
});
