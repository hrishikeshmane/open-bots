// @vitest-environment jsdom
/**
 * Settings › General's line under its title (polish-2): a sentence about the theme showing, in the
 * voice of the other pages' lines, never "Warm, always.". Rendered through the real theme hook.
 */
import { setThemePreference, THEME_STORAGE_KEY } from "@open-bots/bot-ui/hooks/useTheme";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { useThemeSubtitle } from "./themeSubtitle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
let prefersDark = true;

beforeEach(() => {
  prefersDark = true;
  window.matchMedia = ((query: string) => ({ matches: prefersDark && query.includes("dark"), media: query, addEventListener: () => {}, removeEventListener: () => {} })) as never;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  window.localStorage.removeItem(THEME_STORAGE_KEY);
});

function Subtitle() {
  return createElement("p", { "data-testid": "subtitle" }, useThemeSubtitle());
}
async function render() {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(Subtitle)));
  return () => host!.querySelector("[data-testid=subtitle]")!.textContent;
}

describe("Settings › General's subtitle", () => {
  it("says a fixed theme holds whatever the computer is set to", async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "warm");
    const text = await render();
    expect(text()).toBe("Warm theme, whatever this computer is set to.");
    await act(async () => setThemePreference("black"));
    expect(text()).toBe("Black theme, whatever this computer is set to.");
    expect(text()).not.toMatch(/always/);
  });

  it("says System follows the computer, and what it is now", async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "system");
    const text = await render();
    expect(text()).toBe("Light or Dark, as this computer is set. Now Dark.");
    await act(async () => root?.unmount());
    host?.remove();
    prefersDark = false;
    expect((await render())()).toBe("Light or Dark, as this computer is set. Now Light.");
  });
});
