// @vitest-environment jsdom
/**
 * On System, Settings › General's line follows the computer while the page is open (design-2: it
 * kept saying "Now Dark" after the computer turned light, because useTheme's snapshot was only the
 * stored preference, which a system switch doesn't change, and the subtitle read the system
 * afresh in a render the compiler memoized on that preference). Its own file: the theme module watches
 * the system once per page, so the media stub must be the first it sees.
 */
import { THEME_STORAGE_KEY } from "@open-bots/bot-ui/hooks/useTheme";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vite-plus/test";

import { useThemeSubtitle } from "./themeSubtitle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let prefersDark = true;
const changes = new Set<() => void>();
window.matchMedia = ((query: string) => ({
  get matches() {
    return prefersDark && query.includes("dark");
  },
  media: query,
  addEventListener: (_type: string, listener: () => void) => changes.add(listener),
  removeEventListener: (_type: string, listener: () => void) => changes.delete(listener),
})) as never;

function Subtitle() {
  return createElement("p", { "data-testid": "subtitle" }, useThemeSubtitle());
}

describe("Settings › General's subtitle on System", () => {
  it("says what the computer shows now after it switches", async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "system");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(Subtitle)));
    const text = () => host.querySelector("[data-testid=subtitle]")!.textContent;
    expect(text()).toBe("Light or Dark, as this computer is set. Now Dark.");
    expect(changes.size).toBeGreaterThan(0);
    prefersDark = false;
    await act(async () => {
      for (const change of changes) change();
    });
    expect(text()).toBe("Light or Dark, as this computer is set. Now Light.");
    await act(async () => root.unmount());
    host.remove();
  });
});
