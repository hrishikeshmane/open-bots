// @vitest-environment jsdom
/**
 * A Bot panel's routine row (QA d-15): when it runs shows always, and today's marker after it, as
 * the mockup's "Morning scan · Weekdays · 7:30 AM · ✓ Today". The marker used to take the when's
 * place, so a routine that had run read only "Morning scan · Today". A paused routine is the one
 * exception: it won't run then, so it says "Paused" alone (D142.2).
 */
import type { RoutineMarker } from "@open-bots/bot-kit/routines";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("../../connection/client", () => ({ t3: {} }));

const { RoutineRowEnd, panelRowColumns } = await import("./RoutinesSection");

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
function end(marker: RoutineMarker | null, modelMissing = false) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(RoutineRowEnd, { line: "Weekdays · 9:00 AM", marker, modelMissing })));
  return {
    when: host.querySelector("[data-testid=routine-when]")?.textContent ?? null,
    marker: host.querySelector("[data-testid=routine-marker]")?.textContent ?? null,
    unavailable: host.querySelector("[data-testid=routine-model-unavailable]") !== null,
  };
}

describe("a panel routine row's end", () => {
  it("keeps the schedule beside today's marker once it has run", () => {
    expect(end({ kind: "today", label: "Today", tone: "ok", title: "Ran today" })).toEqual({ when: "Weekdays 9:00 AM", marker: "Today", unavailable: false });
    expect(end({ kind: "failed", label: "Failed", tone: "fail", title: "Failed last time" })).toEqual({ when: "Weekdays 9:00 AM", marker: "Failed", unavailable: false });
  });

  it("says only Paused for a paused routine, which won't run at that time, so its name is whole (D142.2)", () => {
    expect(end({ kind: "paused", label: "Paused", tone: "muted", title: "Paused" })).toEqual({ when: null, marker: "Paused", unavailable: false });
    // Its name takes every column but the word's; the when stays in the row's title.
    expect(panelRowColumns(true)).toBe("grid-cols-[1rem_minmax(0,1fr)_auto]");
  });

  it("shows the schedule alone with no marker, and only \"Model unavailable\" when its model is gone", () => {
    expect(end(null)).toEqual({ when: "Weekdays 9:00 AM", marker: null, unavailable: false });
    expect(end(null, true)).toEqual({ when: null, marker: null, unavailable: true });
  });

  it("never cuts the time: its words may wrap, and no ellipsis is ever drawn on them", () => {
    for (const marker of [null, { kind: "today", label: "Today", tone: "ok", title: "Ran today" }] as const) {
      end(marker);
      const when = host!.querySelector("[data-testid=routine-when]")!;
      expect(when.className).not.toMatch(/truncate|whitespace-nowrap|text-ellipsis|(?:^|\s)w-0/);
      act(() => root?.unmount());
      host?.remove();
    }
    // One column for the two: the row wraps them (RoutinesSection NAME_AND_WHEN), the name first.
    expect(panelRowColumns(false)).toBe("grid-cols-[1rem_minmax(0,1fr)]");
  });

  it("says today with the check alone beside the when, its word kept for a screen reader", () => {
    end({ kind: "today", label: "Today", tone: "ok", title: "Ran today" });
    const marker = host!.querySelector("[data-testid=routine-marker]")!;
    expect(marker.querySelector("svg")).not.toBeNull();
    expect(marker.querySelector(".sr-only")?.textContent).toBe("Today");
  });
});
