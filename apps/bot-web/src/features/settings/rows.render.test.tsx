// @vitest-environment jsdom
/**
 * Settings' quiet "saved": a text field that saved shows a check for a moment (no toast), in a slot
 * that is always there, so the row never moves. And a fold reads like every other disclosure in the
 * app: its title first, its chevron last.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({ useLocation: () => "" }));

const { Fold, SavedMark, useSavedFlash } = await import("./rows");

let flash: () => void = () => {};
function Field() {
  const [shown, start] = useSavedFlash();
  flash = start;
  return createElement(SavedMark, { shown, testId: "saved" });
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(Field)));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const mark = () => host.querySelector<HTMLElement>("[data-testid=saved]");
const said = () => mark()?.textContent ?? "";
const visible = () => mark()?.querySelector("svg")?.classList.contains("opacity-100") === true;

describe("Settings › a text field's saved check", () => {
  it("is in the row before any save, showing nothing", () => {
    expect(mark()).not.toBeNull();
    expect(visible()).toBe(false);
    expect(said()).toBe("");
  });

  it("says Saved after a save, and goes after a moment", () => {
    act(() => flash());
    expect(visible()).toBe(true);
    expect(said()).toBe("Saved");
    act(() => vi.advanceTimersByTime(1_000));
    expect(visible()).toBe(true);
    act(() => vi.advanceTimersByTime(1_000));
    expect(visible()).toBe(false);
    expect(said()).toBe("");
  });

  it("stays for the full moment after a second save", () => {
    act(() => flash());
    act(() => vi.advanceTimersByTime(1_200));
    act(() => flash());
    act(() => vi.advanceTimersByTime(1_200));
    expect(visible()).toBe(true);
    act(() => vi.advanceTimersByTime(600));
    expect(visible()).toBe(false);
  });
});

describe("Settings › a fold", () => {
  it("puts the title and summary first and the chevron last, and opens on a press", () => {
    act(() => root.render(createElement(Fold, { id: "push-bots", title: "Per Bot", summary: "Every Bot", children: createElement("p", { "data-testid": "inside" }, "Muted Bots") })));
    const trigger = host.querySelector<HTMLButtonElement>("[data-testid=fold-push-bots] button")!;
    const parts = [...trigger.children].map((child) => (child.tagName.toLowerCase() === "svg" ? "chevron" : child.textContent));
    expect(parts).toEqual(["Per Bot", "Every Bot", "chevron"]);
    expect(host.querySelector("[data-testid=fold-push-bots]")!.hasAttribute("data-open")).toBe(false);
    act(() => trigger.click());
    expect(host.querySelector("[data-testid=fold-push-bots]")!.hasAttribute("data-open")).toBe(true);
  });
});
