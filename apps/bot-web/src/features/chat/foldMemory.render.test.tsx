// @vitest-environment jsdom
/**
 * A long reply's fold survives the chat's window (feedWindow.ts): a row far from the view loses
 * its content and mounts again when the view comes back, and the reply is then as it was: open if
 * it was opened (Show more, the chat's find), folded in the commit that mounts it otherwise, even
 * after hundreds of other replies mounted in between.
 */
import { AssistantBody } from "@open-bots/bot-ui/chat/FeedRows";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("a reply's fold across the window", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(2000);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });
  const show = (text: string | null) =>
    act(() => {
      root.render(text === null ? null : createElement(AssistantBody, { collapsible: true, streaming: false, text }));
    });

  it("stays open after its row empties and fills again, once find opened it", () => {
    const text = "A long reply find opened.";
    show(text);
    expect(host.querySelector("[data-folded]")).not.toBeNull();
    act(() => {
      host.querySelector("[data-folded]")!.dispatchEvent(new CustomEvent("openbots:expand"));
    });
    expect(host.querySelector("[data-folded]")).toBeNull();
    show(null);
    show(text);
    expect(host.querySelector("[data-folded]")).toBeNull();
    expect(host.querySelector("[data-testid=assistant-message-more]")?.textContent).toBe("Show less");
    // Show less is remembered too.
    act(() => host.querySelector<HTMLButtonElement>("[data-testid=assistant-message-more]")!.click());
    show(null);
    show(text);
    expect(host.querySelector("[data-folded]")).not.toBeNull();
  });

  it("mounts folded in its first commit after 1,000 other replies mounted", () => {
    const first = "The first long reply of a long chat.";
    show(first);
    for (let index = 0; index < 1000; index += 1) {
      show(null);
      show(`Another long reply, number ${index}.`);
    }
    // Server markup is the first render alone: no layout effect has measured it.
    expect(renderToStaticMarkup(createElement(AssistantBody, { collapsible: true, streaming: false, text: first }))).toContain("data-folded");
  });
});
