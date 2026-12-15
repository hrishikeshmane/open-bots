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

const render = (label: string, extra: { readonly placeholder?: boolean; readonly stepCount?: number } = {}) =>
  act(() => root!.render(createElement(LivePendingRow, { bot: BOT, label, startedAt: null, onToggle: () => undefined, stepCount: 0, ...extra })));
const current = () => [...row().querySelectorAll<HTMLElement>("[data-pending-words] span.inline-block span.inline-block")].at(-1)!;
const words = () => row().querySelector<HTMLElement>("[data-pending-words]")!;
const row = () => host!.querySelector("[data-testid=pending-row]")!;
/** The label the row says, without the one fading out. */
const says = () => [...row().querySelectorAll("[data-pending-words] span.inline-block:not([aria-hidden])")].map((node) => node.textContent).at(-1);
const fading = () => [...row().querySelectorAll("[data-pending-words] [aria-hidden=true]")].map((node) => node.textContent);
/** A live chat (ChatView's data-chat-ready): a row arriving there shows its words after --duration-typing-words. */
const mount = (ready = true) => {
  host = document.createElement("div");
  if (ready) host.setAttribute("data-chat-ready", "");
  document.body.append(host);
  root = createRoot(host);
};

describe("the pending row's label", () => {
  it("says only the new phrase once the swap is over", () => {
    mount();
    render("Working");
    expect(row().textContent).toBe("Working");
    // The words show (--duration-typing-words), then "Writing" comes.
    act(() => vi.advanceTimersByTime(2_000));
    render("Writing");
    // "Working" stays its dwell (--duration-typing-dwell), then cross-fades out.
    act(() => vi.advanceTimersByTime(2_400));
    expect(fading()).toContain("Working");
    // The new label fades in over the old one.
    expect(current().className).toContain("starting:opacity-0");
    act(() => vi.advanceTimersByTime(1_000));
    expect(row().textContent).toBe("Writing");
    // And again for the next phrase (each step in its own act: React runs the effects that set the next timer as an act ends).
    render("Working");
    act(() => vi.advanceTimersByTime(2_400));
    act(() => vi.advanceTimersByTime(1_000));
    expect(row().textContent).toBe("Working");
  });

  // design-2 and taste-3: "Starting 2s" under the reply's first words. The run said "Starting" for
  // 50 ms, then "Comparing offsite venues" (a fake "/script slow" traced every 150 ms); the row held
  // the label it arrived with until 4.4 s, its words' delay plus a dwell, though nobody had read it.
  it("never shows a label replaced before its words showed", () => {
    mount();
    render("Starting", { placeholder: true });
    act(() => vi.advanceTimersByTime(50));
    render("Working", { placeholder: true });
    act(() => vi.advanceTimersByTime(400));
    render("Comparing offsite venues");
    act(() => vi.advanceTimersByTime(0));
    expect(says()).toBe("Comparing offsite venues");
    expect(fading()).toEqual([]);
    // Its own time starts when the words show (at 2 s): a step at 3 s waits out the dwell, to 4.4 s.
    act(() => vi.advanceTimersByTime(2_550));
    render("Writing");
    act(() => vi.advanceTimersByTime(1_000));
    expect(says()).toBe("Comparing offsite venues");
    act(() => vi.advanceTimersByTime(500));
    expect(says()).toBe("Writing");
  });

  it("lets a label that names no step go as soon as there is more, even once read", () => {
    mount();
    render("Starting", { placeholder: true });
    // A slow start (2.2 s in "starting" on a restarted stack): the words have shown.
    act(() => vi.advanceTimersByTime(2_500));
    expect(says()).toBe("Starting");
    render("Working", { placeholder: true });
    act(() => vi.advanceTimersByTime(0));
    expect(says()).toBe("Working");
    // 0.4 s later the step under way: it no longer waits out Working's dwell.
    act(() => vi.advanceTimersByTime(400));
    render("Comparing offsite venues");
    act(() => vi.advanceTimersByTime(0));
    expect(says()).toBe("Comparing offsite venues");
    // A step's label is still held to be read.
    render("Writing");
    act(() => vi.advanceTimersByTime(2_000));
    expect(says()).toBe("Comparing offsite venues");
  });

  // The probe: the words vanished 2.7 s → 4.6 s as the row became a toggle (its content made again
  // inside a button) and replayed the words' whole 2 s wait.
  it("keeps the words up when the row becomes a toggle, and only the wait left when it is early", () => {
    mount();
    render("Working", { placeholder: true });
    expect(words().className).toContain("starting:opacity-0");
    expect(words().style.transitionDelay).toBe("2000ms");
    act(() => vi.advanceTimersByTime(500));
    render("Comparing offsite venues", { stepCount: 1 });
    expect(row().querySelector("button [data-pending-words]")).not.toBeNull();
    expect(words().style.transitionDelay).toBe("1500ms");
    act(() => vi.advanceTimersByTime(2_000));
    render("Comparing offsite venues", { stepCount: 0 });
    render("Comparing offsite venues", { stepCount: 2 });
    expect(row().querySelector("button [data-pending-words]")).not.toBeNull();
    expect(words().className).not.toContain("starting:opacity-0");
    expect(words().style.transitionDelay).toBe("");
    // Nor does the label fade in again: it replaces nothing.
    expect(current().className).not.toContain("starting:opacity-0");
  });

  it("counts the first label's time from the start when the row was there as the chat opened", () => {
    // Not a live chat yet: the words show with the row, so they have been up the dwell by 2.4 s.
    mount(false);
    render("Working");
    act(() => vi.advanceTimersByTime(2_400));
    render("Writing");
    act(() => vi.advanceTimersByTime(0));
    expect(says()).toBe("Writing");
  });
});
