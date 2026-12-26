// @vitest-environment jsdom
/** The dev page's decisions dock draws under every dataset, the real dock over the page's stand-in for useChat. */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

import { DATA_MODES, HELD_EDITS } from "./fixtures";

vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", openPalette: () => {} }) }));
vi.mock("../../connection/hooks", async (actual) => ({ ...(await actual<object>()), useActiveEnvironment: () => null }));

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
globalThis.IntersectionObserver ??= Observer as never;
globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
Element.prototype.getAnimations ??= () => [];
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

window.history.replaceState(null, "", "/dev/worst-case?only=dock");
const { WorstCasePage } = await import("./WorstCasePage");

describe("the worst-case page's surfaces", () => {
  it("each have a column that may be narrower than what is in it, so a row that cuts its own text never widens the page", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(createElement(WorstCasePage)));
    const surfaces = [...host.querySelectorAll("[data-surface]")];
    expect(surfaces.length).toBeGreaterThan(0);
    for (const surface of surfaces) expect(surface.className).toContain("grid-cols-[minmax(0,1fr)]");
    await act(async () => root.unmount());
    host.remove();
  });
});

describe("the worst-case page's dock", () => {
  it.each(DATA_MODES)("%s draws", async (mode) => {
    window.history.replaceState(null, "", `/dev/worst-case?only=dock&data=${mode}`);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(createElement(WorstCasePage)));
    const dock = host.querySelector("[data-surface=dock]")!;
    expect(dock.querySelector("h2")!.textContent).toMatch(/^Decisions dock · \d+$/);
    const waiting = Number(dock.querySelector("h2")!.textContent!.split(" · ")[1]);
    expect(waiting > 0).toBe(mode === "worst");
    expect(dock.querySelector("[data-decision=accept]") !== null).toBe(waiting > 0);
    await act(async () => root.unmount());
    host.remove();
  });

  it("worst holds an edit that waits for a command and one that didn't go through, each a card of its own", async () => {
    window.history.replaceState(null, "", "/dev/worst-case?only=dock&data=worst");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(createElement(WorstCasePage)));
    const seen: Array<string> = [];
    const cards = Number(host.querySelector("h2")!.textContent!.split(" · ")[1]);
    for (let card = 0; card < cards; card += 1) {
      const line = host.querySelector("[data-testid=held-edit]");
      if (line !== null) seen.push(line.getAttribute("data-held")!);
      if (line?.getAttribute("data-held") === "waiting") expect(line.querySelector("[data-testid=held-edit-command]")!.textContent).toContain("rsync");
      if (line?.getAttribute("data-held") === "moved") expect(host.querySelector("[data-testid=approval-leads-to]")!.textContent).toContain("/shared/");
      await act(async () => host.querySelector<HTMLElement>("[data-testid=dock-also-waiting-show]")!.click());
    }
    expect(seen.sort()).toEqual([...HELD_EDITS].sort());
    await act(async () => root.unmount());
    host.remove();
  });
});
