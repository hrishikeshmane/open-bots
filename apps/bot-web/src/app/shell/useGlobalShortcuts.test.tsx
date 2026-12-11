// @vitest-environment jsdom
/**
 * Keys typed on the page: with a chat open a character is the start of a message (the message box
 * takes it), never the start of "g h"; off a chat "g h" still goes Home, and "?" still opens the sheet.
 * In the message box with a draft, ⌥↓ and ⌘1 belong to the field (`whileTyping: false`); from an empty
 * one (a chat focuses it when it opens) they still move between Bots.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const home = vi.fn();
const sheet = vi.fn();
const next = vi.fn();
const first = vi.fn();
vi.mock("../../features", () => ({
  registry: {
    commands: [
      { id: "go-home", title: "Go home", shortcut: "g h", palette: false, run: () => home() },
      { id: "sheet", title: "Keyboard shortcuts", shortcut: "?", palette: false, run: () => sheet() },
      { id: "next", title: "Next Bot", shortcut: "alt+arrowdown", palette: false, whileTyping: false, run: () => next() },
      { id: "bot-1", title: "Go to Bot 1", shortcut: "mod+1", palette: false, whileTyping: false, run: () => first() },
    ],
  },
}));

const { useGlobalShortcuts } = await import("./useGlobalShortcuts");
const { isMac } = await import("./shortcuts");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  home.mockClear();
  sheet.mockClear();
  next.mockClear();
  first.mockClear();
});

function Shortcuts() {
  useGlobalShortcuts({} as never);
  return null;
}

async function mount(chat: boolean) {
  document.body.innerHTML = chat ? '<div data-testid="main-pane"><textarea data-testid="composer-input"></textarea></div><div id="root"></div>' : '<div id="root"></div>';
  await act(async () => {
    root = createRoot(document.getElementById("root")!);
    root.render(<Shortcuts />);
  });
}

const CODES: Readonly<Record<string, string>> = { g: "KeyG", h: "KeyH", o: "KeyO", "?": "Slash" };
/** A key pressed where the focus is (the page when nothing has it), as the browser sends it. */
const type = (key: string) =>
  act(() => {
    const target = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
    target.dispatchEvent(new KeyboardEvent("keydown", { key, code: CODES[key] ?? "", shiftKey: key === "?", bubbles: true, cancelable: true }));
  });

describe("keys typed on the page", () => {
  it("with a chat open, the first character goes to the message box, and g then h never goes Home", async () => {
    await mount(true);
    expect(document.activeElement).toBe(document.body);
    await type("g");
    expect(document.activeElement).toBe(document.querySelector("[data-testid=composer-input]"));
    await type("h");
    expect(home).not.toHaveBeenCalled();
  });

  it("off a chat, g then h goes Home", async () => {
    await mount(false);
    await type("g");
    await type("h");
    expect(home).toHaveBeenCalledTimes(1);
  });

  it("with a chat open, ? still opens the shortcut sheet", async () => {
    await mount(true);
    await type("?");
    expect(sheet).toHaveBeenCalledTimes(1);
  });
});

/** ⌥↓ then ⌘1 (Ctrl+1 off a Mac) in the open chat's message box, as the browser sends them. */
const nextThenFirst = () =>
  act(() => {
    const field = document.querySelector<HTMLTextAreaElement>("[data-testid=composer-input]")!;
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", code: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "1", code: "Digit1", ...(isMac() ? { metaKey: true } : { ctrlKey: true }), bubbles: true, cancelable: true }));
  });

describe("keys in the message box", () => {
  it("with a draft, ⌥↓ and ⌘1 stay in the field: no other Bot opens", async () => {
    await mount(true);
    const field = document.querySelector<HTMLTextAreaElement>("[data-testid=composer-input]")!;
    field.value = "a draft";
    field.focus();
    await nextThenFirst();
    expect([next.mock.calls.length, first.mock.calls.length]).toEqual([0, 0]);
  });

  it("empty, ⌥↓ and ⌘1 still move between Bots", async () => {
    await mount(true);
    document.querySelector<HTMLTextAreaElement>("[data-testid=composer-input]")!.focus();
    await nextThenFirst();
    expect([next.mock.calls.length, first.mock.calls.length]).toEqual([1, 1]);
  });
});
