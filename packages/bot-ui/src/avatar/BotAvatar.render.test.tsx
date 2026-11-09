// @vitest-environment jsdom
/**
 * The avatar in a live page: a chat that re-renders on every streamed token must not restart its
 * motion, a state change morphs instead of snapping, a face changes behind shut eyes, and a big
 * avatar answers a click.
 */
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { BotAvatar } from "./BotAvatar";
import { MORPH } from "./motion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface Played {
  readonly layer: Element;
  readonly keyframes: ReadonlyArray<Keyframe>;
  readonly timing: KeyframeAnimationOptions;
  readonly animation: EventTarget & { playState: AnimationPlayState; finish: () => void };
}

let played: Array<Played> = [];
let root: Root | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  played = [];
  Element.prototype.animate = function (this: Element, keyframes: Keyframe[], timing: KeyframeAnimationOptions) {
    const animation = Object.assign(new EventTarget(), {
      playState: "running" as AnimationPlayState,
      currentTime: 0 as number | null,
      playbackRate: 1,
      effect: { getTiming: () => timing },
      finish() {
        if (animation.playState === "idle") return;
        animation.playState = "finished";
        animation.dispatchEvent(new Event("finish"));
      },
      cancel() {
        animation.playState = "idle";
      },
      pause() {
        animation.playState = "paused";
      },
      play() {
        animation.playState = "running";
      },
    });
    played.push({ layer: this, keyframes, timing, animation });
    return animation as unknown as Animation;
  } as Element["animate"];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  vi.useRealTimers();
  Reflect.deleteProperty(Element.prototype, "animate");
});

const render = (props: ComponentProps<typeof BotAvatar>) => act(() => root!.render(createElement(BotAvatar, props)));
const avatar = () => host!.querySelector<HTMLElement>("[data-avatar-state]")!;
const eyes = () => avatar().querySelectorAll("path");
const lids = () => avatar().firstElementChild!.firstElementChild!.firstElementChild!.lastElementChild!.firstElementChild!;
const ana = { seed: "ana", shape: "kit", size: 36 } as const;

describe("BotAvatar in a live page", () => {
  it("never restarts its motion when the page re-renders with the same state", () => {
    for (const state of ["idle", "working"] as const) {
      render({ ...ana, state });
      act(() => vi.advanceTimersByTime(20_000));
      const before = played.length;
      expect(before, "it moved meanwhile").toBeGreaterThan(0);
      for (let token = 0; token < 50; token += 1) render({ ...ana, state, className: `token-${token}` });
      expect(played.length, state).toBe(before);
    }
  });

  it("morphs to a new state over the morph time, with ease-out, and shuts its eyes for the new face", () => {
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ transform: "matrix(1, 0, 0, 1, 0, 1)" } as CSSStyleDeclaration);
    render({ ...ana, state: "working" });
    played = [];
    render({ ...ana, state: "needs-you" });
    const glides = played.filter((entry) => entry.layer !== lids());
    expect(glides.length).toBeGreaterThan(0);
    for (const glide of glides) {
      expect(glide.timing.duration).toBe(MORPH);
      expect(glide.timing.easing).toBe("cubic-bezier(0.23, 1, 0.32, 1)");
    }
    const shut = played.filter((entry) => entry.layer === lids());
    expect(shut.map((entry) => entry.keyframes.at(-1)!.transform)).toEqual(["scaleY(0.1)"]);
  });

  it("swaps the face only once the eyes are shut, then opens them on the new face", () => {
    render({ ...ana, state: "idle" });
    const resting = [...eyes()].map((path) => path.getAttribute("d")).join();
    render({ ...ana, state: "working" });
    expect([...eyes()].map((path) => path.getAttribute("d")).join(), "still the old face while they close").toBe(resting);
    const close = played.findLast((entry) => entry.layer === lids())!;
    act(() => close.animation.finish());
    expect([...eyes()].map((path) => path.getAttribute("d")).join()).not.toBe(resting);
    const open = played.findLast((entry) => entry.layer === lids())!;
    expect(open.keyframes.map((frame) => frame.transform)).toEqual(["scaleY(0.1)", "scaleY(1.06)", "scaleY(1)"]);
  });

  it("hops when a run ends and settles back to idle", () => {
    render({ ...ana, state: "working" });
    render({ ...ana, state: "idle" });
    expect(avatar().dataset.avatarState).toBe("done");
    act(() => vi.advanceTimersByTime(2_000));
    expect(avatar().dataset.avatarState).toBe("idle");
  });

  it("answers a click on a large avatar with a poke, and ignores one on a row avatar", () => {
    render({ ...ana, size: 72 });
    played = [];
    act(() => avatar().click());
    expect(played.some((entry) => entry.layer === avatar().firstElementChild)).toBe(true);
    render({ ...ana, size: 36, state: "idle" });
    played = [];
    act(() => avatar().click());
    expect(played.some((entry) => entry.layer === avatar().firstElementChild)).toBe(false);
  });
});
