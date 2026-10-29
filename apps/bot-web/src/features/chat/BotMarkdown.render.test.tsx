// @vitest-environment jsdom
/** bot-ui BotMarkdown in a document (bot-ui has no jsdom): what a double-click and a shown image do (T3 #26639, #19923, #26308). */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { BotMarkdown } from "@open-bots/bot-ui/markdown/BotMarkdown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});
const mount = (text: string) => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<BotMarkdown text={text} />));
  return host;
};

describe("inline code", () => {
  it("a double-click selects the whole pill, not one word of it", () => {
    const view = mount("Run `migration-gate.check` first.");
    const code = view.querySelector("code")!;
    act(() => {
      code.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(window.getSelection()?.toString()).toBe("migration-gate.check");
  });
});

describe("a remote image, once asked for", () => {
  it("decodes asynchronously on its own layer", () => {
    const view = mount("![chart](https://example.com/chart.png)");
    act(() => view.querySelector<HTMLButtonElement>("[data-testid=markdown-image-gate]")!.click());
    const image = view.querySelector("img")!;
    expect(image.getAttribute("decoding")).toBe("async");
    expect(image.classList.contains("transform-gpu")).toBe(true);
  });
});
