// @vitest-environment jsdom
/**
 * The day line (settings-plus §1.5) as a person uses it: a handle dragged, the band dragged, each
 * key, what a screen reader is told, and the two states with no handles (a phone; quiet hours off).
 * jsdom has no layout, so the track is 600px wide from x=0 (DayLine's fallback width).
 */
import { clockWords, DAY, NOON, type QuietSpan } from "@open-bots/bot-kit/notify";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { DayLine, type DayLineProps } from "./DayLine";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A time as the app writes it on this computer. */
const said = (hh: number, mm = 0) => clockWords(hh * 60 + mm);
const WIDTH = 600;
/** The pixel of a clock time on a line that starts at noon. */
const px = (hh: number, mm = 0) => ((((hh * 60 + mm - NOON) % DAY) + DAY) % DAY) * (WIDTH / DAY);

let root: Root;
let host: HTMLDivElement;
let commits: Array<{ readonly next: QuietSpan; readonly via: string }>;
let previews: Array<QuietSpan | null>;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  commits = [];
  previews = [];
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function draw(overrides: Partial<DayLineProps> = {}) {
  act(() => {
    root.render(
      createElement(DayLine, {
        start: 22 * 60 + 30,
        end: 7 * 60,
        enabled: true,
        editable: true,
        onCommit: (next, via) => commits.push({ next, via }),
        onPreview: (next) => previews.push(next),
        ...overrides,
      }),
    );
  });
}

const $ = (selector: string) => host.querySelector<HTMLElement>(selector);
const pointer = (type: string, target: Element, clientX: number) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
  Object.defineProperty(event, "pointerId", { value: 7 });
  act(() => {
    target.dispatchEvent(event);
  });
};
const key = (target: Element, name: string) => {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
  });
};

describe("DayLine", () => {
  it("names each handle and its time for a screen reader", () => {
    draw();
    const start = $("[data-testid=day-line-start]")!;
    const end = $("[data-testid=day-line-end]")!;
    expect(start.getAttribute("role")).toBe("slider");
    expect(start.getAttribute("aria-label")).toBe("Quiet hours start");
    expect(start.getAttribute("aria-valuetext")).toBe(said(22, 30));
    expect(end.getAttribute("aria-label")).toBe("Quiet hours end");
    expect(end.getAttribute("aria-valuetext")).toBe(said(7));
    expect($("[role=group]")!.getAttribute("aria-label")).toBe(`Your day, from ${said(12)}`);
    expect($("[data-testid=day-line-time-start]")!.textContent).toBe(said(22, 30));
    expect($("[data-testid=day-line-time-end]")!.textContent).toBe(said(7));
  });

  it("follows a dragged handle 1:1 and saves it on the 15-minute step on release", () => {
    draw();
    const track = $("[role=group]")!;
    pointer("pointerdown", $("[data-testid=day-line-start]")!, px(22, 30));
    pointer("pointermove", track, px(23, 7));
    // 1:1 while it moves (no step), the words on the step.
    expect(Number.parseFloat($("[data-testid=day-line-start]")!.style.left)).toBeCloseTo((px(23, 7) / WIDTH) * 100, 3);
    expect($("[data-testid=day-line-start]")!.getAttribute("aria-valuetext")).toBe(said(23));
    expect(previews.at(-1)).toEqual({ start: 23 * 60, end: 7 * 60 });
    expect(commits).toEqual([]);
    pointer("pointerup", track, px(23, 7));
    expect(commits).toEqual([{ next: { start: 23 * 60, end: 7 * 60 }, via: "pointer" }]);
    expect(previews.at(-1)).toBeNull();
  });

  it("moves both ends when the band is dragged, keeping its length", () => {
    draw();
    const track = $("[role=group]")!;
    const band = $("[data-testid=day-line-band]")!;
    pointer("pointerdown", band, px(2));
    pointer("pointermove", track, px(3));
    pointer("pointerup", track, px(3));
    expect(commits).toEqual([{ next: { start: 23 * 60 + 30, end: 8 * 60 }, via: "pointer" }]);
  });

  it("writes nothing for a tap that doesn't move", () => {
    draw();
    const track = $("[role=group]")!;
    pointer("pointerdown", $("[data-testid=day-line-band]")!, px(2));
    pointer("pointerup", track, px(2));
    expect(commits).toEqual([]);
  });

  it("steps with arrows, Page Up / Down, Home and End", () => {
    draw();
    const start = $("[data-testid=day-line-start]")!;
    const end = $("[data-testid=day-line-end]")!;
    for (const name of ["ArrowRight", "ArrowLeft", "PageUp", "PageDown", "Home"]) key(start, name);
    key(end, "End");
    key(end, "ArrowUp");
    key(end, "ArrowDown");
    key(start, "Tab");
    expect(commits).toEqual([
      { next: { start: 22 * 60 + 45, end: 7 * 60 }, via: "key" },
      { next: { start: 22 * 60 + 15, end: 7 * 60 }, via: "key" },
      { next: { start: 23 * 60 + 30, end: 7 * 60 }, via: "key" },
      { next: { start: 21 * 60 + 30, end: 7 * 60 }, via: "key" },
      { next: { start: NOON, end: 7 * 60 }, via: "key" },
      { next: { start: 22 * 60 + 30, end: NOON }, via: "key" },
      { next: { start: 22 * 60 + 30, end: 7 * 60 + 15 }, via: "key" },
      { next: { start: 22 * 60 + 30, end: 6 * 60 + 45 }, via: "key" },
    ]);
  });

  it("shows a phone the band and no handles, and a drag does nothing", () => {
    draw({ editable: false });
    expect(host.querySelectorAll("[role=slider]")).toHaveLength(0);
    const band = $("[data-testid=day-line-band]")!;
    expect(band.hasAttribute("data-part")).toBe(false);
    pointer("pointerdown", band, px(2));
    pointer("pointerup", $("[role=group]")!, px(5));
    expect(commits).toEqual([]);
    expect($("[data-testid=day-line-time-start]")!.textContent).toBe(said(22, 30));
  });

  it("is all day with no handles when quiet hours are off", () => {
    draw({ enabled: false });
    expect(host.querySelectorAll("[role=slider]")).toHaveLength(0);
    expect($("[data-testid=day-line-band]")).toBeNull();
    expect($("[data-testid=day-line-off]")!.textContent).toBe("Quiet hours are off. Pushes arrive any time.");
    // Read to a screen reader, not shown: the page's line under the title says the same words.
    expect($("[data-testid=day-line-off]")!.className).toContain("sr-only");
  });

  it("merges two close times into one label, and starts the line at midnight for a span over noon", () => {
    draw({ start: 11 * 60 + 30, end: 13 * 60 + 30 });
    expect($("[role=group]")!.getAttribute("aria-label")).toBe(`Your day, from ${said(0)}`);
    expect($("[data-testid=day-line-time-both]")!.textContent).toBe(`${said(11, 30)}–${said(13, 30)}`);
    expect($("[data-testid=day-line-time-start]")).toBeNull();
  });

  it("draws the Brief chip and the Check-ins label when they are on", () => {
    draw({ brief: true, checkIns: true });
    expect($("[data-testid=day-line-brief]")!.textContent).toBe("Brief");
    expect($("[data-testid=day-line-check-ins]")!.textContent).toBe("Check-ins");
  });
});
