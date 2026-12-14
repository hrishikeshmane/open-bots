// @vitest-environment jsdom
/**
 * The player and the painter, with Lottie and the painter stood in: which avatars get a painter,
 * and that one going off screen lets go of its sheets (a long roster holds sheets only for the
 * rows in view).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const made: Array<{ forgets: number; destroyed: boolean }> = [];
const asked: Array<number> = [];
vi.mock("../vendor/lottie-light.js", () => ({
  default: { loadAnimation: () => ({ goToAndStop: () => undefined, destroy: () => undefined }) },
}));
vi.mock("./painter.ts", async (original) => ({
  ...(await original<typeof import("./painter.ts")>()),
  paintHost: (dpr: number) => {
    asked.push(dpr);
    return {};
  },
  Painter: class {
    private readonly record = { forgets: 0, destroyed: false };
    constructor() {
      made.push(this.record);
    }
    show() {}
    prepare() {}
    forget() {
      this.record.forgets += 1;
    }
    destroy() {
      this.record.destroyed = true;
    }
  },
}));

const { AvatarPlayer } = await import("./player");
await import("../vendor/lottie-light.js");
const { ANIMATIONS } = await import("./generated/index.ts");
await ANIMATIONS.bubble();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  made.length = 0;
  asked.length = 0;
  globalThis.requestAnimationFrame = ((run: FrameRequestCallback) => setTimeout(() => run(performance.now()), 16) as unknown as number) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((handle: number) => clearTimeout(handle)) as typeof cancelAnimationFrame;
});
afterEach(() => vi.useRealTimers());

/** One idle row avatar, loaded and mounted (the load is real I/O: wait for the mount itself). */
async function mounted(fixedColor: boolean) {
  const stage = document.createElement("span");
  stage.append(document.createElementNS("http://www.w3.org/2000/svg", "svg"));
  let ready = false;
  const player = new AvatarPlayer(stage, "bubble", "row", "bot-1", { grain: false, glint: false }, () => (ready = true), fixedColor);
  player.setState("idle", true);
  for (let tries = 0; !ready && tries < 200; tries += 1) await vi.advanceTimersByTimeAsync(20);
  if (!ready) throw new Error("the avatar never mounted");
  return player;
}

describe("the player and its painter", () => {
  it("asks for a painter at the screen's own density, lets go of its sheets on a new colour, and of its canvas off screen", async () => {
    const player = await mounted(true);
    expect([asked, made.length]).toEqual([[window.devicePixelRatio], 1]);
    player.recolor();
    expect(made[0]!.forgets).toBe(1);
    // Out of view its painter goes (canvas and sheets); back in view it gets a new one.
    player.setVisible(false);
    expect(made[0]!.destroyed).toBe(true);
    player.setVisible(true);
    expect(made).toHaveLength(2);
    player.destroy();
    expect(made[1]!.destroyed).toBe(true);
  });

  it("never paints an avatar whose colour it inherits (var(--bot)): its sheets would go stale under it", async () => {
    const player = await mounted(false);
    expect([asked, made.length]).toEqual([[], 0]);
    player.destroy();
  });
});
