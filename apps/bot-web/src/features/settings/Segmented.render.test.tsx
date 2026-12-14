// @vitest-environment jsdom
/**
 * A segmented control is one Tab stop, and Tab lands on the chosen segment (qa-2 e-10: Chat width's
 * Tab stop was "Narrow" while "Medium" was chosen); arrows still move between segments.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({ useLocation: () => "" }));

const { Segmented } = await import("./rows");

let root: Root;
let host: HTMLDivElement;
let outside: HTMLButtonElement;
beforeEach(() => {
  outside = document.createElement("button");
  document.body.append(outside);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  outside.remove();
});

const OPTIONS = [["narrow", "Narrow"], ["medium", "Medium"], ["wide", "Wide"]] as const;
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>("button")];

describe("Segmented: Tab lands on the chosen segment (qa-2 e-10)", () => {
  it("focus coming into the group from outside goes to the pressed segment", () => {
    act(() => root.render(createElement(Segmented<"narrow" | "medium" | "wide">, { label: "Chat width", value: "medium", options: OPTIONS, onChange: () => {}, testId: "chat-width" })));
    outside.focus();
    // What Tab from the row before does: the group's one tab stop takes focus.
    const stop = buttons().find((button) => button.tabIndex === 0)!;
    act(() => stop.focus());
    expect(document.activeElement?.textContent).toBe("Medium");
  });

  it("moving inside the group is left alone", () => {
    act(() => root.render(createElement(Segmented<"narrow" | "medium" | "wide">, { label: "Chat width", value: "medium", options: OPTIONS, onChange: () => {}, testId: "chat-width" })));
    const [narrow, medium] = buttons();
    act(() => medium!.focus());
    act(() => narrow!.focus());
    expect(document.activeElement?.textContent).toBe("Narrow");
  });
});
