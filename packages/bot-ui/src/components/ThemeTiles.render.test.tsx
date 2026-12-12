// @vitest-environment jsdom
/**
 * Theme tiles: five radios in the spec's order, each drawn in its own palette's tokens (a pane per
 * palette, `data-palette`), System two panes; a tap and the arrow keys choose and apply at once
 * (the `.dark` class and `data-palette` on <html>), with the chosen tile the only tab stop.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ThemeTiles } from "./ThemeTiles";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => setTimeout(callback, 0));
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  vi.unstubAllGlobals();
  document.documentElement.className = "";
  delete document.documentElement.dataset.palette;
});

function render() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ThemeTiles)));
  const tiles = () => [...host!.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
  return { tiles, checked: () => tiles().filter((tile) => tile.getAttribute("aria-checked") === "true").map((tile) => tile.dataset.value) };
}

describe("ThemeTiles", () => {
  it("draws Light, Warm, System, Dark and Black, each in its own palette", () => {
    const view = render();
    expect(host!.querySelector('[role="radiogroup"]')?.getAttribute("aria-label")).toBe("Theme");
    expect(view.tiles().map((tile) => tile.textContent)).toEqual(["Light", "Warm", "System", "Dark", "Black"]);
    const panes = (value: string) => [...host!.querySelector(`[data-value="${value}"]`)!.querySelectorAll("[data-palette]")].map((pane) => pane.getAttribute("data-palette"));
    expect(["light", "warm", "dark", "black"].map(panes)).toEqual([["light"], ["warm"], ["dark"], ["black"]]);
    expect(panes("system")).toEqual(["light", "dark"]);
    expect(view.checked()).toEqual(["system"]);
  });

  it("applies a tapped look to the whole page at once and keeps it", () => {
    const view = render();
    act(() => view.tiles()[4]!.click());
    expect(view.checked()).toEqual(["black"]);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.dataset.palette).toBe("black");
    expect(localStorage.getItem("openbots:theme")).toBe("black");
    act(() => view.tiles()[1]!.click());
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.dataset.palette).toBe("warm");
  });

  it("moves and chooses with the arrows, Home and End, as radios do; the chosen tile is the one tab stop", () => {
    const view = render();
    const key = (key: string) => act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    view.tiles()[2]!.focus();
    key("ArrowRight");
    expect(view.checked()).toEqual(["dark"]);
    expect((document.activeElement as HTMLElement).dataset.value).toBe("dark");
    key("End");
    expect(view.checked()).toEqual(["black"]);
    key("ArrowRight");
    expect(view.checked()).toEqual(["light"]);
    key("ArrowLeft");
    expect(view.checked()).toEqual(["black"]);
    key("Home");
    expect(view.checked()).toEqual(["light"]);
    expect(view.tiles().map((tile) => tile.tabIndex)).toEqual([0, -1, -1, -1, -1]);
  });
});
