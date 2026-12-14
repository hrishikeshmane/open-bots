// @vitest-environment jsdom
/**
 * The player in a page, with the Lottie script stubbed: what it costs while nothing happens. A row
 * of idle pixel avatars asks for no display frame between their frames (perf-2: a frame loop ran
 * every refresh while any one of them was mid-blink), still draws every frame of its beats, and runs
 * nothing at all off screen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const drawn: Array<number> = [];
const drawnAt: Array<number> = [];
vi.mock("../vendor/lottie-light.js", () => ({
  default: {
    loadAnimation: () => ({
      goToAndStop: (frame: number) => {
        drawn.push(frame);
        drawnAt.push(performance.now());
      },
      destroy: () => undefined,
    }),
  },
}));

const { AvatarPlayer } = await import("./player");
// Loaded once ahead, as a page has them by the time its roster draws: the player's own loads then resolve at once.
await import("../vendor/lottie-light.js");
const { ANIMATIONS } = await import("./generated/index.ts");
await ANIMATIONS.bubble();

let frames = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  frames = 0;
  drawn.length = 0;
  drawnAt.length = 0;
  globalThis.requestAnimationFrame = ((run: FrameRequestCallback) => {
    frames += 1;
    return setTimeout(() => run(performance.now()), 16) as unknown as number;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((handle: number) => clearTimeout(handle)) as typeof cancelAnimationFrame;
});
afterEach(() => vi.useRealTimers());

/** A turn of the real event loop (only `setTimeout` is faked): what a module load needs to finish. */
const realTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** `count` row avatars at rest (the roster's `idle`), loaded and drawn once. */
async function roster(count: number) {
  let ready = 0;
  const players = Array.from({ length: count }, (_, index) => {
    const player = new AvatarPlayer(document.createElement("span"), "bubble", "row", `bot-${index}`, { grain: false, glint: false }, () => void (ready += 1));
    player.setState("idle", true);
    return player;
  });
  // The script and each animation load (real I/O: on a busy machine that outlasts any count of
  // fake ms), then mount a few per frame. Waits until every avatar has drawn, however long it takes.
  for (let turn = 0; ready < count && turn < 5_000; turn += 1) {
    await vi.advanceTimersByTimeAsync(20);
    await realTurn();
  }
  expect(ready).toBe(count);
  // The frames the mounts asked for have run.
  await vi.advanceTimersByTimeAsync(20);
  return players;
}

describe("the avatar player at rest", () => {
  it("asks for no display frame while a roster of idle avatars blinks and looks around, and draws their beats", async () => {
    const players = await roster(16);
    const [framesAfterLoad, drawnAfterLoad] = [frames, drawn.length];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(frames - framesAfterLoad).toBe(0);
    // Each avatar moved several times in the minute.
    expect(drawn.length - drawnAfterLoad).toBeGreaterThan(16 * 4);
    for (const player of players) player.destroy();
  });

  it("starts every beat on the page's 24 fps grid, so avatars that move in the same frame share its paint", async () => {
    const players = await roster(16);
    const from = drawnAt.length;
    await vi.advanceTimersByTimeAsync(60_000);
    const frame = 1000 / 24;
    // Woken at most a few ms early to share a timer (COALESCE_MS), and a timer's whole ms late.
    const offGrid = drawnAt.slice(from).filter((at) => {
      const off = at % frame;
      return Math.min(off, frame - off) > 9;
    });
    expect(drawnAt.length - from).toBeGreaterThan(16 * 4);
    expect(offGrid).toEqual([]);
    for (const player of players) player.destroy();
  });

  it("runs nothing while off screen or in a hidden tab, and goes on when back in view", async () => {
    const players = await roster(4);
    for (const player of players) player.setVisible(false);
    const [framesBefore, drawnBefore] = [frames, drawn.length];
    await vi.advanceTimersByTimeAsync(30_000);
    expect([frames - framesBefore, drawn.length - drawnBefore, vi.getTimerCount()]).toEqual([0, 0, 0]);
    for (const player of players) player.setVisible(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(drawn.length - drawnBefore).toBeGreaterThan(4);
    for (const player of players) player.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
