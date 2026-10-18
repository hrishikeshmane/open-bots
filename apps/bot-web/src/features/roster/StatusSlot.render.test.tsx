// @vitest-environment jsdom
/**
 * The desktop roster row's status slot (docs/design/simplify-v04.md change 4, T3's P3): a word when
 * the row needs a glance, else its time, on the name line; a dot only for unread; never colour alone.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { rowDot, StatusDot, StatusSlot } from "./parts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

type Row = Parameters<typeof StatusSlot>[0]["row"] & { readonly unread: boolean };

function render(row: Row, time: string | null) {
  act(() => root?.unmount());
  host?.remove();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement("div", {}, createElement(StatusSlot, { row, time }), createElement(StatusDot, { status: rowDot(row) }))));
  return {
    word: host.querySelector("[data-testid=roster-status-word]")?.textContent ?? null,
    time: host.querySelector("time")?.textContent ?? null,
    dot: host.querySelector("[data-status-dot]")?.getAttribute("data-status-dot") ?? null,
  };
}

describe("StatusSlot and rowDot", () => {
  it("says the word for a row that needs you, with no coloured dot", () => {
    expect(render({ status: "needs-you", statusWord: "Approval", unread: true }, "9:14 AM")).toEqual({ word: "Approval", time: null, dot: null });
  });

  it("says Working and Failed as words", () => {
    expect(render({ status: "working", statusWord: "Working", unread: false }, null).word).toBe("Working");
    expect(render({ status: "error", statusWord: "Failed", unread: false }, null)).toEqual({ word: "Failed", time: null, dot: null });
  });

  it("shows the time at rest, and the dot only while unread", () => {
    expect(render({ status: "unread", statusWord: null, unread: true }, "9:14 AM")).toEqual({ word: null, time: "9:14 AM", dot: "unread" });
    expect(render({ status: "idle", statusWord: null, unread: false }, "Yesterday")).toEqual({ word: null, time: "Yesterday", dot: null });
  });
});
