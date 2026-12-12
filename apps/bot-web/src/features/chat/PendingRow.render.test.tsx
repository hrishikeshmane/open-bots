// @vitest-environment jsdom
/**
 * The pending row's label swap (H6): the old phrase fades out over --duration-typing-swap while the
 * new one fades in, and then it is gone from the row. It used to stay in the row, invisible, for the
 * rest of the run: the row read "WorkingWriting 3s" to find-in-page, a text selection and
 * chat-claude-fixes' "the pending row says Writing" check.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { LivePendingRow } from "./PendingRow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BOT = { name: "Stop QA", color: "#7c6cf2", shape: "squircle" };

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  vi.useRealTimers();
});

const render = (label: string) => act(() => root!.render(createElement(LivePendingRow, { bot: BOT, label, startedAt: null })));
const row = () => host!.querySelector("[data-testid=pending-row]")!;

describe("the pending row's label", () => {
  it("says only the new phrase once the swap is over", () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    render("Working");
    expect(row().textContent).toBe("Working");
    render("Writing");
    // "Working" stays its dwell (the words' delay and --duration-typing-dwell), then cross-fades out.
    act(() => vi.advanceTimersByTime(4_400));
    expect([...row().querySelectorAll("[aria-hidden=true]")].map((node) => node.textContent)).toContain("Working");
    act(() => vi.advanceTimersByTime(1_000));
    expect(row().textContent).toBe("Writing");
    // And again for the next phrase (each step in its own act: React runs the effects that set the next timer as an act ends).
    render("Working");
    act(() => vi.advanceTimersByTime(2_400));
    act(() => vi.advanceTimersByTime(1_000));
    expect(row().textContent).toBe("Working");
  });
});
