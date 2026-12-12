// @vitest-environment jsdom
/** Allow once on a Tasks row shows exactly what it allows, whole (docs/design/tasks.md; layout at 390 is tasks-e2e's). */
import { ALLOW_IN_PLACE_MAX } from "@open-bots/bot-kit/tasks";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { AllowTarget } from "./AllowTarget";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe("AllowTarget", () => {
  it("puts every character of every line in the page, with nothing that cuts it", () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const lines = ["x".repeat(ALLOW_IN_PLACE_MAX), "src/a.ts", "src/b.ts"];
    act(() => root!.render(createElement(AllowTarget, { lines })));
    const shown = [...host.querySelectorAll<HTMLElement>("[data-testid=task-target]")];
    expect(shown.map((node) => node.textContent)).toEqual(lines);
    for (const node of shown) {
      expect(node.className).not.toMatch(/\b(truncate|line-clamp-\d|overflow-hidden|text-ellipsis)\b/);
      expect(node.className).toMatch(/whitespace-pre-wrap/);
      expect(node.title).toBe("");
    }
    expect(host.querySelector(".truncate")).toBeNull();
  });
});
