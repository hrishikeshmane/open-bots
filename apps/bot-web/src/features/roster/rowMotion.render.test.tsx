// @vitest-environment jsdom
/**
 * The sidebar's rows glide to their new places when the list re-sorts (T3's FLIP, bot-ui
 * lib/Sidebar.motion.ts, a verbatim copy that reads only the computer's reduced-motion setting).
 * Settings › Motion › Reduced (`<html data-motion="reduced">`) must stop the glide too: the rows
 * take their new places at once.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const updates = vi.hoisted(() => [] as Array<boolean>);
vi.mock("@open-bots/bot-ui/lib/Sidebar.motion", () => ({
  createSidebarListMotion: () => ({ update: (animate: boolean) => void updates.push(animate), dispose: () => undefined }),
}));

const { useRowMotion } = await import("./RosterSection");

function List(props: { readonly order: string }) {
  return createElement("div", { ref: useRowMotion(props.order) });
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  updates.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete document.documentElement.dataset.motion;
});

describe("the sidebar's rows re-sorting", () => {
  it("glide with motion on", () => {
    act(() => root.render(createElement(List, { order: "a\0b" })));
    act(() => root.render(createElement(List, { order: "b\0a" })));
    expect(updates.at(-1)).toBe(true);
  });

  it("take their places at once under Settings › Motion › Reduced", () => {
    document.documentElement.dataset.motion = "reduced";
    act(() => root.render(createElement(List, { order: "a\0b" })));
    act(() => root.render(createElement(List, { order: "b\0a" })));
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.every((animate) => !animate)).toBe(true);
  });
});
