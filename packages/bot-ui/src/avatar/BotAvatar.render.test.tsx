// @vitest-environment jsdom
/**
 * The avatar in a live page: it shows its still drawing until the player has drawn a frame, makes
 * a player only once it is in view, keeps it through re-renders (a chat re-renders on every
 * streamed token), and drops it for reduced motion.
 */
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AVATAR_SHAPES } from "@open-bots/bot-kit/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const made: Array<{ shape: string; tier: string; fixedColor: boolean; recolors: number; states: Array<readonly [string | null, boolean]>; reactions: Array<string>; visible: Array<boolean>; destroyed: boolean; ready: () => void }> = [];
let seen: Array<(visible: boolean) => void> = [];
let inView = true;

vi.mock("./player", () => ({
  avatarTime: (ms: number) => ms,
  setAvatarSpeed: () => undefined,
  watchVisibility: (_element: Element, notify: (visible: boolean) => void) => {
    seen.push(notify);
    if (inView) notify(true);
    return () => undefined;
  },
  AvatarPlayer: class {
    private readonly record;
    constructor(_stage: HTMLElement, shape: string, tier: string, _seed: string, _detail: unknown, onReady: () => void, fixedColor = true) {
      this.record = { shape, tier, fixedColor, recolors: 0, states: [] as Array<readonly [string | null, boolean]>, reactions: [] as Array<string>, visible: [] as Array<boolean>, destroyed: false, ready: onReady };
      made.push(this.record);
    }
    setState(state: string | null, first: boolean) {
      this.record.states.push([state, first]);
    }
    react(name: string) {
      this.record.reactions.push(name);
    }
    setVisible(visible: boolean) {
      this.record.visible.push(visible);
    }
    recolor() {
      this.record.recolors += 1;
    }
    destroy() {
      this.record.destroyed = true;
    }
  },
}));

import type { BotAvatarHandle } from "./BotAvatar";

const { BotAvatar } = await import("./BotAvatar");

let root: Root | null = null;
let host: HTMLElement | null = null;
let reduced = false;

beforeEach(() => {
  made.length = 0;
  seen = [];
  inView = true;
  reduced = false;
  window.matchMedia = ((query: string) => ({ matches: reduced && query.includes("reduce"), addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  vi.useRealTimers();
});

/** The states a player was shown, in order, without repeats (showing the state it already shows does nothing). */
const shownBy = (index: number) => made[index]!.states.map(([state]) => state).filter((state, at, all) => at === 0 || state !== all[at - 1]);

const render = (props: ComponentProps<typeof BotAvatar>) => act(() => root!.render(createElement(BotAvatar, props)));
const stills = () => host!.querySelectorAll("svg").length;

describe("BotAvatar in a page", () => {
  it("shows its still drawing until the player has drawn, then hands over", () => {
    render({ seed: "ana", shape: "kit", size: 36, state: "working" });
    expect(made).toHaveLength(1);
    expect(made[0]!.states[0]).toEqual(["working", true]);
    expect(shownBy(0)).toEqual(["working"]);
    expect(stills()).toBe(1);
    act(() => made[0]!.ready());
    expect(stills()).toBe(0);
  });

  it("tells its player when the Bot's colour changes, so a copied drawing never keeps the old one", () => {
    render({ seed: "ana", shape: "kit", size: 72, state: "idle", color: "#e5484d" });
    const before = made[0]!.recolors;
    render({ seed: "ana", shape: "kit", size: 72, state: "idle", color: "#3e63dd" });
    expect(made).toHaveLength(1);
    expect(made[0]!.recolors).toBe(before + 1);
  });

  it("says whether its colour is its own: a Bot's colour is, an inherited var(--bot) is not", () => {
    render({ seed: "ana", shape: "kit", size: 72, state: "idle", color: "#e5484d" });
    render({ shape: "kit", size: 72, state: "idle" });
    expect(made.map((player) => player.fixedColor)).toEqual([true, false]);
  });

  it("makes no player for a resting row avatar, under 20px, or with reduced motion", () => {
    render({ seed: "ana", shape: "kit", size: 36 });
    render({ seed: "ana", shape: "kit", size: 16, state: "working" });
    reduced = true;
    render({ seed: "ana", shape: "kit", size: 72, state: "working" });
    expect(made).toHaveLength(0);
    expect(stills()).toBe(1);
    // Reduced motion still wears the state: its still frame.
    expect(host!.querySelector("[data-avatar-state]")!.getAttribute("data-avatar-state")).toBe("working");
  });

  it("holds still under Settings › Motion › Reduced, and plays again when it is turned back", () => {
    document.documentElement.dataset.motion = "reduced";
    try {
      render({ seed: "ana", shape: "kit", size: 72, state: "working" });
      expect(made).toHaveLength(0);
      expect(stills()).toBe(1);
    } finally {
      delete document.documentElement.dataset.motion;
    }
    // The attribute's change reaches the avatar through a MutationObserver: let it run.
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        act(() => undefined);
        expect(made).toHaveLength(1);
        resolve();
      }, 0),
    );
  });

  it("makes its player only once it comes into view, then tells it when it leaves", () => {
    inView = false;
    render({ seed: "ana", shape: "kit", size: 36, state: "idle" });
    expect(made).toHaveLength(0);
    act(() => seen[0]!(true));
    expect(made).toHaveLength(1);
    act(() => seen[0]!(false));
    expect(made[0]!.visible).toEqual([false]);
  });

  it("keeps one player through re-renders and state changes, and acts each change out", () => {
    render({ seed: "ana", shape: "kit", size: 36, state: "idle" });
    for (let token = 0; token < 5; token += 1) render({ seed: "ana", shape: "kit", size: 36, state: "idle" });
    render({ seed: "ana", shape: "kit", size: 36, state: "working" });
    expect(made).toHaveLength(1);
    expect(shownBy(0)).toEqual(["idle", "working"]);
    // Only the first is worn at once; a change is acted out.
    expect(made[0]!.states.filter(([, first]) => first)).toEqual([["idle", true]]);
  });

  it("celebrates a finished run, then rests", () => {
    vi.useFakeTimers();
    render({ seed: "ana", shape: "kit", size: 36, state: "working" });
    render({ seed: "ana", shape: "kit", size: 36, state: "idle" });
    expect(made[0]!.states.at(-1)).toEqual(["done", false]);
    act(() => vi.advanceTimersByTime(2000));
    expect(made[0]!.states.at(-1)).toEqual(["idle", false]);
  });

  it("answers a click from 48px, in turn: a hop, a nod, a hop, a spin", () => {
    render({ seed: "ana", shape: "kit", size: 72 });
    const avatar = host!.querySelector<HTMLElement>("[data-avatar-shape]")!;
    for (let click = 0; click < 4; click += 1) act(() => avatar.click());
    expect(made[0]!.reactions).toEqual(["hop", "nod", "hop", "spin"]);
  });

  it("does not answer a click below 48px, but plays a reaction asked of it by ref, bringing a player in", () => {
    const handle: { current: BotAvatarHandle | null } = { current: null };
    render({ seed: "ana", shape: "kit", size: 44, ref: handle });
    act(() => host!.querySelector<HTMLElement>("[data-avatar-shape]")!.click());
    expect(made).toHaveLength(0);
    act(() => handle.current!.react("hop"));
    expect(made).toHaveLength(1);
    expect(made[0]!.reactions).toEqual(["hop"]);
  });

  it("makes a new player for a new character, and destroys the old one", () => {
    // Two characters of the shipped family, whichever it is.
    const [first, second] = [AVATAR_SHAPES[0]!, AVATAR_SHAPES[1]!];
    render({ seed: "ana", shape: first, size: 36, state: "idle" });
    render({ seed: "ana", shape: second, size: 36, state: "idle" });
    expect(made.map((player) => [player.shape, player.destroyed])).toEqual([[first, true], [second, false]]);
  });
});
