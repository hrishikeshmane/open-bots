// @vitest-environment jsdom
/**
 * A form's foot (QA a-10): a note too long to sit beside Cancel and Save takes a line of its own
 * above them (the row wraps), instead of a column one word wide.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { ActionBar } from "./parts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe("ActionBar", () => {
  it("wraps a long note onto its own line, the buttons kept at the end", () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const start = createElement("span", { "data-testid": "saved" }, "Saved · applies from its next turn");
    act(() => root!.render(createElement(ActionBar, { plain: true, start, children: createElement("button", null, "Save") })));
    const row = host.querySelector("[data-testid=action-bar-row]")!;
    expect(row.className).toMatch(/\bflex-wrap\b/);
    expect(row.firstElementChild?.getAttribute("data-testid")).toBe("saved");
    expect(row.lastElementChild?.className).toMatch(/\bms-auto\b/);
  });
});
