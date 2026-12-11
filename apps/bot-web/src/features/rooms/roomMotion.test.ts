import { describe, expect, it } from "vite-plus/test";

import type { RowMotion } from "../chat/rowMotion";
import { animateRoomRow, enteringKeys } from "./roomMotion";

describe("which group chat rows rise in", () => {
  it("only rows new since the last live commit, while you are at the bottom", () => {
    expect(enteringKeys(new Set(["a", "b"]), ["a", "b", "c"], true)).toEqual(["c"]);
    expect(enteringKeys(new Set(["a", "b"]), ["a", "b", "c"], false)).toEqual([]);
  });

  it("nothing on the first render, or in a burst of more than four", () => {
    expect(enteringKeys(null, ["a", "b"], true)).toEqual([]);
    expect(enteringKeys(new Set(["a"]), ["a", "b", "c", "d", "e", "f"], true)).toEqual([]);
  });
});

describe("how a group chat row enters", () => {
  const motion = (reduced: boolean): RowMotion => ({ reduced, rtl: false, enterMs: 200, revealMs: 150, easeOut: "ease-out", rise: 4, riseLg: 8, springMs: 440, spring: "ease-out", popFrom: 0.8, arriveMs: 280, sendRise: 16, sendFrom: 0.9, replyFrom: 0.94 });
  const entrance = (kind: Parameters<typeof animateRoomRow>[1], reduced = false) => {
    const calls: Array<{ readonly frames: ReadonlyArray<Keyframe>; readonly timing: KeyframeAnimationOptions }> = [];
    animateRoomRow({ animate: (frames: ReadonlyArray<Keyframe>, timing: KeyframeAnimationOptions) => calls.push({ frames, timing }) } as unknown as HTMLElement, kind, motion(reduced));
    return calls;
  };

  it("your bubble rises 8px and a reply 4px, over the enter duration", () => {
    expect(entrance("owner")).toEqual([{ frames: [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "translateY(0)" }], timing: { duration: 200, easing: "ease-out" } }]);
    expect(entrance("reply")[0]?.frames[0]).toEqual({ opacity: 0, transform: "translateY(4px)" });
  });

  it("the working row, and anything under reduced motion, only fades", () => {
    expect(entrance("pending")[0]?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(entrance("owner", true)[0]?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });
});
