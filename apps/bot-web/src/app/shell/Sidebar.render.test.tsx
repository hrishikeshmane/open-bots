// @vitest-environment jsdom
/**
 * The sidebar's list (QA b-16): its scrolling box is never a Tab stop of its own. Chrome makes a
 * scroller focusable when nothing in it takes Tab, and this one would show no ring; its rows take
 * the focus and scroll it.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const shell = vi.hoisted(() => ({ value: { mode: "desktop", sidebarForm: "open" } }));
vi.mock("./ShellContext", () => ({ useShell: () => shell.value }));
vi.mock("./Toolbar", () => ({ SidebarHeader: () => null }));
vi.mock("../../features", () => ({
  registry: { sidebar: { top: [], main: [{ id: "rows", component: () => createElement("a", { href: "/bots/ana" }, "Ana") }], footer: [] } },
}));

const { Sidebar } = await import("./Sidebar");

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe("the sidebar's list", () => {
  it("is never a Tab stop of its own", () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(createElement(Sidebar)));
    const scroller = host.querySelector<HTMLElement>(".overflow-y-auto")!;
    expect(scroller.textContent).toBe("Ana");
    expect(scroller.getAttribute("tabindex")).toBe("-1");
  });
});
