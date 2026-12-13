import { describe, expect, it } from "vite-plus/test";

import { AvatarActor, AvatarClock, type ClockHost } from "./clock";
import { frameOf, poseFrameOf, type AvatarFrame } from "./evaluate";
import type { AvatarState, Tier } from "./motion.ts";
import { reducedMotionStore } from "./preference";
import { FAMILY_TRACKS } from "./tracks";
import { viewportStore } from "./viewport";

/** A host whose frames and timers run only when the test says. */
function fakeHost() {
  let now = 1_000;
  let ids = 0;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, { readonly at: number; readonly run: () => void }>();
  const host: ClockHost = {
    now: () => now,
    frame: (callback) => {
      frames.set(++ids, callback);
      return ids;
    },
    cancelFrame: (handle) => void frames.delete(handle as number),
    later: (callback, ms) => {
      timers.set(++ids, { at: now + ms, run: callback });
      return ids;
    },
    cancelLater: (handle) => void timers.delete(handle as number),
  };
  return {
    host,
    frames,
    timers,
    get now() {
      return now;
    },
    /** One display frame: time moves on and the pending frame callbacks run. */
    tick(ms = 1000 / 60) {
      now += ms;
      const due = [...frames.values()];
      frames.clear();
      for (const run of due) run();
    },
    /** Time moves to the earliest timer and it runs. */
    fireTimer() {
      const [id, timer] = [...timers].toSorted(([, a], [, b]) => a.at - b.at)[0]!;
      timers.delete(id);
      now = timer.at;
      timer.run();
    },
  };
}

/** Two drawings are the same to within a hair (a flat pose frame sits a fraction before its ease ends). */
function expectSameDrawing(a: AvatarFrame, b: AvatarFrame) {
  const flat = (frame: AvatarFrame) => [...frame.spin, ...frame.rig, ...frame.eyes, ...frame.rects.flatMap((rect) => [rect.x, rect.y, rect.w, rect.h, rect.r]), frame.open, frame.happy, frame.glint];
  const [x, y] = [flat(a), flat(b)];
  x.forEach((value, index) => expect(value).toBeCloseTo(y[index]!, 2));
}

function actorOn(clock: AvatarClock, host: { readonly now: number }, options: { readonly family?: "pixel" | "flat"; readonly tier?: Tier; readonly seed?: string; readonly state?: AvatarState | null } = {}) {
  const family = options.family ?? "pixel";
  const drawn: Array<number> = [];
  const actor = new AvatarActor(clock, family, options.tier ?? "row", options.seed ?? "scout", FAMILY_TRACKS[family].changes, (frame) => drawn.push(frame));
  actor.setState(options.state === undefined ? "idle" : options.state, host.now, true);
  return { actor, drawn };
}

describe("the avatars' clock", () => {
  it("draws a new avatar's pose once, then rests on one timer and no frame callback", () => {
    const fake = fakeHost();
    const clock = new AvatarClock(fake.host);
    const { drawn } = actorOn(clock, fake);
    expect(clock.pending().frame).toBe(true);
    fake.tick();
    expect(drawn).toHaveLength(1);
    // The frame its hold began on: the same drawing as the pose frame.
    expect(frameOf("bubble", drawn[0]!)).toEqual(frameOf("bubble", poseFrameOf("pixel", "idle")));
    const { frame, timerAt } = clock.pending();
    expect(frame).toBe(false);
    // A row's idle rests 2.6 to 5.2 s, times the Bot's own rate (0.9 to 1.1).
    expect(timerAt! - fake.now).toBeGreaterThanOrEqual(2600 * 0.9);
    expect(timerAt! - fake.now).toBeLessThanOrEqual(5200 * 1.1);
    expect(fake.timers.size).toBe(1);
  });

  it("keeps one timer for every resting avatar: the earliest rest", () => {
    const fake = fakeHost();
    const clock = new AvatarClock(fake.host);
    for (const seed of ["a", "b", "c", "d", "e"]) actorOn(clock, fake, { seed });
    fake.tick();
    expect(fake.frames.size).toBe(0);
    expect(fake.timers.size).toBe(1);
  });

  it("plays a beat when the rest ends, drawing only the frames where something changes, then rests again", () => {
    const fake = fakeHost();
    const clock = new AvatarClock(fake.host);
    const { drawn } = actorOn(clock, fake);
    fake.tick();
    drawn.length = 0;
    fake.fireTimer();
    let ticks = 0;
    while (clock.pending().frame) {
      fake.tick();
      ticks += 1;
      expect(ticks).toBeLessThan(200);
    }
    // A beat plays at 24 frames a second, drawn at 60: each drawn frame is a new hold, never one twice in a row.
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.length).toBeLessThan(ticks);
    for (const [index, frame] of drawn.entries()) {
      expect(FAMILY_TRACKS.pixel.changes).toContain(frame);
      if (index > 0) expect(frame).not.toBe(drawn[index - 1]);
    }
    expect(frameOf("bubble", drawn.at(-1)!)).toEqual(frameOf("bubble", poseFrameOf("pixel", "idle")));
    expect(clock.pending().timerAt).not.toBeNull();
  });

  it("runs nothing while the app is away, and carries on when it is back", () => {
    const fake = fakeHost();
    const clock = new AvatarClock(fake.host);
    actorOn(clock, fake, { state: "working" });
    fake.tick();
    // Working loops: it wants every frame.
    expect(clock.pending().frame).toBe(true);
    clock.setRunning(false);
    expect(clock.pending()).toEqual({ frame: false, timerAt: null });
    expect(fake.frames.size + fake.timers.size).toBe(0);
    clock.setRunning(true);
    expect(clock.pending().frame).toBe(true);
  });

  it("forgets an avatar out of view, and wakes it when it is back", () => {
    const fake = fakeHost();
    const clock = new AvatarClock(fake.host);
    const { actor, drawn } = actorOn(clock, fake, { state: "working" });
    fake.tick();
    actor.setVisible(false);
    expect(clock.pending()).toEqual({ frame: false, timerAt: null });
    const before = drawn.length;
    fake.tick();
    expect(drawn.length).toBe(before);
    actor.setVisible(true);
    expect(clock.pending().frame).toBe(true);
    actor.destroy();
    expect(clock.pending()).toEqual({ frame: false, timerAt: null });
  });

  it("plays a change of state, then holds the new pose", () => {
    const fake = fakeHost();
    const clock = new AvatarClock(fake.host);
    const { actor, drawn } = actorOn(clock, fake, { family: "flat", tier: "full" });
    fake.tick();
    actor.setState("failed", fake.now, false);
    for (let tick = 0; tick < 200 && clock.pending().frame; tick += 1) fake.tick();
    expect(drawn.length).toBeGreaterThan(5);
    expectSameDrawing(frameOf("circle", drawn.at(-1)!), frameOf("circle", poseFrameOf("flat", "failed")));
  });
});

describe("reduced motion", () => {
  const source = () => {
    let listener: ((reduced: boolean) => void) | null = null;
    let answer: (value: boolean) => void = () => undefined;
    return {
      read: () => new Promise<boolean>((resolve) => (answer = resolve)),
      listen: (onChange: (reduced: boolean) => void) => {
        listener = onChange;
        return () => (listener = null);
      },
      answer: (value: boolean) => answer(value),
      change: (value: boolean) => listener?.(value),
    };
  };

  it("is still until the phone answers, then follows the setting and its changes", async () => {
    const phone = source();
    const store = reducedMotionStore(phone);
    let changes = 0;
    store.subscribe(() => (changes += 1));
    expect(store.get()).toBe(true);
    phone.answer(false);
    await Promise.resolve();
    expect(store.get()).toBe(false);
    phone.change(true);
    expect(store.get()).toBe(true);
    expect(changes).toBe(2);
  });

  it("takes a change that came before the first answer over the answer", async () => {
    const phone = source();
    const store = reducedMotionStore(phone);
    phone.change(false);
    phone.answer(true);
    await Promise.resolve();
    expect(store.get()).toBe(false);
  });
});

describe("the list's viewport", () => {
  it("is everything until the list reports, then only what it reports", () => {
    const viewport = viewportStore();
    let changes = 0;
    viewport.subscribe(() => (changes += 1));
    expect(viewport.inView("scout")).toBe(true);
    viewport.set(new Set(["ada"]));
    expect(viewport.inView("scout")).toBe(false);
    expect(viewport.inView("ada")).toBe(true);
    viewport.set(new Set(["ada"]));
    expect(changes).toBe(1);
  });
});
