// @vitest-environment jsdom
/**
 * A link to a Settings row (./reveal): the row is found and kept in view however long the launcher
 * takes to answer (it was given 2 s to be drawn, then 2.5 s to settle, so a slow answer left the
 * page at its top), and nothing moves once the reader does something.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { revealRow } from "./reveal";

let resized: Array<() => void> = [];
let scrolled: Array<string> = [];
let content: HTMLElement;

const add = (id: string) => {
  const row = document.createElement("div");
  row.id = id;
  row.tabIndex = -1;
  content.append(row);
  return row;
};
/** Long enough for any time limit, and for the page's own observers. */
const later = () => vi.advanceTimersByTimeAsync(60_000);

beforeEach(() => {
  vi.useFakeTimers();
  resized = [];
  scrolled = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly run: () => void;
      constructor(run: () => void) {
        this.run = run;
      }
      observe() {
        resized.push(this.run);
      }
      disconnect() {
        resized = resized.filter((run) => run !== this.run);
      }
    },
  );
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled.push(this.id);
  };
  document.body.innerHTML = `<input id="elsewhere"><div data-settings-scroll=""><div id="content"></div></div>`;
  content = document.getElementById("content")!;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("a link to a Settings row", () => {
  it("lands on a row drawn long after the page: in view, focused and lit, once", async () => {
    const stop = revealRow("sandbox");
    await later();
    expect(scrolled).toEqual([]);
    const row = add("sandbox");
    await vi.advanceTimersByTimeAsync(0);
    expect(scrolled).toEqual(["sandbox"]);
    expect(document.activeElement).toBe(row);
    expect(row.hasAttribute("data-settings-target")).toBe(true);
    add("another");
    await vi.advanceTimersByTimeAsync(0);
    expect(scrolled).toEqual(["sandbox"]);
    stop();
  });

  it("lands again when another element takes the row's place (its loading state, then its data)", async () => {
    const loading = add("voice-all");
    const stop = revealRow("voice-all");
    await later();
    loading.remove();
    const drawn = add("voice-all");
    await vi.advanceTimersByTimeAsync(0);
    expect(document.activeElement).toBe(drawn);
    expect(scrolled).toEqual(["voice-all", "voice-all"]);
    expect(resized).toHaveLength(1);
    stop();
  });

  it("keeps it in view when what is above it is drawn late", async () => {
    add("handoff-limits");
    const stop = revealRow("handoff-limits");
    await later();
    expect(scrolled).toEqual(["handoff-limits"]);
    for (const run of resized) run();
    expect(scrolled).toEqual(["handoff-limits", "handoff-limits"]);
    stop();
    expect(resized).toEqual([]);
  });

  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    it(`leaves the page and the focus alone once the reader does something (${type}), before the row is drawn or after`, async () => {
      revealRow("sandbox");
      await later();
      const field = document.getElementById("elsewhere")!;
      field.focus();
      field.dispatchEvent(new Event(type, { bubbles: true }));
      add("sandbox");
      await later();
      expect(scrolled).toEqual([]);
      expect(document.activeElement).toBe(field);

      revealRow("sandbox");
      await later();
      expect(scrolled).toEqual(["sandbox"]);
      field.dispatchEvent(new Event(type, { bubbles: true }));
      expect(resized).toEqual([]);
    });
  }

  it("a newer link ends the one still waiting", async () => {
    revealRow("sandbox");
    const stop = revealRow("mcp");
    await later();
    add("sandbox");
    add("mcp");
    await later();
    expect(scrolled).toEqual(["mcp"]);
    stop();
  });
});
