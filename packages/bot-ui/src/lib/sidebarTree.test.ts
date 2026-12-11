// @vitest-environment jsdom
/**
 * The rail and the roster are one tree (roving focus): plain arrows move between its rows, while a
 * chord with ⌥, ⌘ or ⌃ is left to the page, so ⌥↓ (next Bot) and ⌘1 still work from a focused row.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";

import { installSidebarTree } from "./sidebarTree.ts";

// jsdom lays nothing out; the tree reveals a row before it focuses it.
Element.prototype.scrollIntoView ??= () => {};

let uninstall: (() => void) | undefined;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  document.body.innerHTML = "";
});

function rail() {
  document.body.innerHTML = '<div id="rail"><a href="/bots/a" data-sidebar-row="bot:a">A</a><a href="/bots/b" data-sidebar-row="bot:b">B</a></div>';
  const root = document.getElementById("rail")!;
  uninstall = installSidebarTree(root);
  const [first, second] = root.querySelectorAll<HTMLElement>("[data-sidebar-row]");
  first!.focus();
  return { first: first!, second: second! };
}

/** Presses a key on the focused row; what the page's own keydown listener saw. */
function press(init: KeyboardEventInit) {
  const seen: Array<KeyboardEvent> = [];
  const listener = (event: KeyboardEvent) => seen.push(event);
  window.addEventListener("keydown", listener);
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  document.activeElement!.dispatchEvent(event);
  window.removeEventListener("keydown", listener);
  return { reachedPage: seen.length === 1, prevented: event.defaultPrevented };
}

describe("installSidebarTree", () => {
  it("moves the focus down the tree on ↓, and keeps the key from the page", () => {
    const { second } = rail();
    expect(press({ key: "ArrowDown" })).toEqual({ reachedPage: false, prevented: true });
    expect(document.activeElement).toBe(second);
  });

  it("leaves ⌥↓, ⌥↑ and ⌘1 to the page, the focus where it was", () => {
    const { first } = rail();
    expect(press({ key: "ArrowDown", altKey: true })).toEqual({ reachedPage: true, prevented: false });
    expect(press({ key: "ArrowUp", altKey: true })).toEqual({ reachedPage: true, prevented: false });
    expect(press({ key: "1", code: "Digit1", metaKey: true })).toEqual({ reachedPage: true, prevented: false });
    expect(document.activeElement).toBe(first);
  });
});
