// @vitest-environment jsdom
/**
 * A group chat's header on a computer: at a 20 px text size on a phone held sideways the pill cut
 * the group's name ("Offsi…") inside a centred box that kept 12rem free for the controls on both
 * sides, though only the end holds any. Three columns now: centred while it fits, and the pill
 * takes the empty start column's room before its name is cut; Share keeps its own.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop", detailsOpen: false, toggleDetails: () => undefined }) }));
vi.mock("../../app/shell/PageHeader", () => ({ DetailsToggle: () => null }));
vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
const toasts: Array<{ readonly id?: string; readonly title?: unknown }> = [];
vi.mock("../../lib/toast", () => ({ toast: (options: { readonly id?: string }) => (toasts.push(options), "") }));
vi.mock("./RoomFaces", () => ({ RoomFaces: () => null }));

const { RoomHeader } = await import("./RoomHeader");

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const classes = (element: Element | null) => (element?.getAttribute("class") ?? "").split(/\s+/u);

describe("a group chat's header on a computer", () => {
  it("Share pressed twice is one toast (one id: the second takes the first's place)", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => undefined } });
    act(() => root.render(createElement(RoomHeader, { name: "Offsite", faces: [], badge: null })));
    for (let press = 0; press < 2; press += 1) await act(async () => host.querySelector<HTMLElement>("[data-testid=room-share]")!.click());
    expect(toasts.map((entry) => [entry.id, entry.title])).toEqual([["share-link", "Link copied"], ["share-link", "Link copied"]]);
  });

  it("lays the pill in the middle of three columns (start empty, Share at the end), not in a centred box with 12rem kept on both sides", () => {
    act(() => root.render(createElement(RoomHeader, { name: "Offsite", faces: [], badge: null })));
    const header = host.querySelector("[data-testid=room-header]")!;
    expect(classes(header)).toContain("grid");
    expect(classes(header)).toContain("grid-cols-[minmax(0,1fr)_auto_1fr]");
    const pill = host.querySelector("[data-testid=room-header-pill]")!;
    expect(pill.parentElement).toBe(header);
    expect([...header.children].indexOf(pill)).toBe(1);
    expect(classes(pill).some((name) => name.startsWith("max-w-") || name === "absolute")).toBe(false);
    expect(header.children[2]!.contains(host.querySelector("[data-testid=room-share]"))).toBe(true);
    expect(host.querySelector("[data-testid=room-header-name]")?.getAttribute("title")).toBe("Offsite");
  });
});
