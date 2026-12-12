// @vitest-environment jsdom
/**
 * Voice tiles: a radiogroup (arrows move and choose), play beside each tile (never inside it),
 * the playing tile's bars move only under motion-safe, online voices marked, and "Same as
 * Settings" drawn as its own mark (the Bot panel's first choice).
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { voiceBars, VoiceTiles, type VoiceTileOption } from "./VoiceTiles";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPTIONS: ReadonlyArray<VoiceTileOption> = [
  { id: "same", name: "Same as Settings", detail: "Ava", kind: "same" },
  { id: "ava", name: "Ava", detail: "English (US)" },
  { id: "aria", name: "Aria", detail: "English (US)", online: true },
];

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

function render(props: Partial<Parameters<typeof VoiceTiles>[0]> = {}) {
  const onChoose = vi.fn();
  const onPlay = vi.fn();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(VoiceTiles, { options: OPTIONS, value: "ava", playing: null, onChoose, onPlay, ...props })));
  return { onChoose, onPlay, tiles: [...host.querySelectorAll<HTMLElement>("[role=radio]")] };
}

describe("VoiceTiles", () => {
  it("is a radiogroup: the chosen tile is the tab stop; arrows move and choose", () => {
    const { tiles, onChoose } = render();
    expect(tiles.map((tile) => tile.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(tiles.map((tile) => tile.tabIndex)).toEqual([-1, 0, -1]);
    act(() => tiles[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(onChoose).toHaveBeenLastCalledWith("aria");
    act(() => tiles[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    expect(onChoose).toHaveBeenLastCalledWith("aria");
  });

  it("play sits beside the tile, not inside it, and only the playing tile's bars move (motion-safe)", () => {
    const { onPlay, onChoose } = render({ playing: "aria" });
    const plays = [...host!.querySelectorAll<HTMLElement>("[data-testid=voice-tile-play]")];
    expect(plays.every((button) => button.closest("[role=radio]") === null)).toBe(true);
    act(() => plays[1]!.click());
    expect(onPlay).toHaveBeenCalledWith("ava");
    expect(onChoose).not.toHaveBeenCalled();
    expect(plays[2]!.getAttribute("aria-label")).toBe("Stop Aria");
    const moving = [...host!.querySelectorAll("i")].filter((bar) => bar.className.includes("animate-voice-talk"));
    expect(moving).toHaveLength(5);
    expect(moving.every((bar) => bar.className.includes("motion-safe:animate-voice-talk"))).toBe(true);
  });

  it("marks an online voice, and draws Same as Settings without bars", () => {
    render();
    const [same, , aria] = [...host!.querySelectorAll<HTMLElement>("[data-voice]")];
    expect(aria!.textContent).toContain("Online · English (US)");
    expect(same!.querySelectorAll("i")).toHaveLength(0);
  });

  it("a voice's mark is stable and in range", () => {
    expect(voiceBars("Ava")).toEqual(voiceBars("Ava"));
    // Every name, including ones whose hash sets the top bit (a signed shift drew them as nothing).
    for (const name of ["Ava", "Zuzana", "Microsoft Aleksandra Online (Natural)", "Google português do Brasil", "x".repeat(70)]) {
      expect(voiceBars(name).every((height) => height >= 10 && height <= 30), name).toBe(true);
    }
    expect(voiceBars("Ava")).not.toEqual(voiceBars("Daniel"));
  });
});
