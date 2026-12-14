// @vitest-environment jsdom
/**
 * Settings' quiet "saved": a text field that saved shows a check for a moment (no toast), in a slot
 * that is always there, so the row never moves. And a fold reads like every other disclosure in the
 * app: its title first, its chevron last. A row's fields beside its switch (quiet hours) share one
 * row with it where the row is wide, and drop under the text where it isn't: decided by the row's own
 * width (a container query), so a wide window with a narrow dialog still stacks.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({ useLocation: () => "" }));

const { Fold, PILL, Row, SavedMark, SECONDARY, useSavedFlash } = await import("./rows");
const { Button } = await import("@open-bots/bot-ui/components/button");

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

describe("Settings › a fold's summary on a phone (QA e-08)", () => {
  it("wraps under 768px instead of cutting off with \"…\"; one cut line from md up", () => {
    act(() => root.render(createElement(Fold, { id: "builtins", title: "Built-in providers", summary: "Off, so nothing here uses your own Claude or Codex", children: null })));
    const summary = host.querySelector("[data-testid=fold-builtins-summary]")!;
    expect(summary.className).toMatch(/md:truncate/);
    expect(summary.className.split(/\s+/)).not.toContain("truncate");
  });
});

describe("Settings › fields beside a row's switch", () => {
  const draw = (beside: unknown) =>
    act(() =>
      root.render(
        createElement(Row, {
          beside: beside as never,
          control: createElement("button", { "data-testid": "switch", type: "button" }),
          description: "22:30–07:00",
          inline: true,
          testId: "row",
          title: "Quiet hours",
        }),
      ),
    );
  const grid = () => host.querySelector<HTMLElement>("[data-testid=row] > div")!;
  const parts = () => [...grid().children].map((child) => (child.querySelector("[data-testid=switch]") ? "switch" : child.querySelector("[data-testid=fields]") ? "fields" : "text"));

  it("puts the fields between the text and the switch, one row from 36rem of the row's own width, under the text below it", () => {
    draw(createElement("div", { "data-testid": "fields" }, "07:00 AM"));
    // Text, fields, switch: the order a keyboard takes, and the wide row's order left to right.
    expect(parts()).toEqual(["text", "fields", "switch"]);
    expect(host.querySelector("[data-testid=row]")!.className).toContain("@container/settings-row");
    // Narrow: two columns, the fields on a line of their own across both.
    expect(grid().className).toContain("grid-cols-[minmax(0,1fr)_auto]");
    const fields = grid().children[1] as HTMLElement;
    expect(fields.className).toContain("col-span-2");
    expect(fields.className).toContain("row-start-2");
    // Wide (a container query on the row, not the window): three columns on one line.
    expect(grid().className).toContain("@min-[36rem]/settings-row:grid-cols-[minmax(0,1fr)_auto_auto]");
    expect(fields.className).toContain("@min-[36rem]/settings-row:row-start-1");
    expect((grid().children[2] as HTMLElement).className).toContain("@min-[36rem]/settings-row:col-start-3");
    expect(grid().className).not.toMatch(/(^|\s)(sm|md|lg|xl|max-md|max-sm):grid-cols/);
  });

  it("without fields (quiet hours off) is the plain switch row", () => {
    draw(null);
    expect(parts()).toEqual(["text", "switch"]);
    expect(grid().className).toBe("min-h-[30px] grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4");
  });
});

describe("a row's pill button", () => {
  it("draws its focus ring outside the pill, where a filled pill can't hide it (QA a-08: Yes, brief me)", () => {
    act(() =>
      root.render(
        createElement("div", null, createElement(Button, { className: PILL, id: "filled" }, "Yes, brief me"), createElement(Button, { className: SECONDARY, variant: "ghost", id: "quiet" }, "Not now")),
      ),
    );
    for (const id of ["filled", "quiet"]) {
      const classes = host.querySelector(`#${id}`)!.classList;
      for (const name of ["focus-visible:outline-solid", "focus-visible:outline-2", "focus-visible:outline-offset-2", "focus-visible:outline-ring"]) expect(classes.contains(name), `${id} ${name}`).toBe(true);
    }
  });
});
