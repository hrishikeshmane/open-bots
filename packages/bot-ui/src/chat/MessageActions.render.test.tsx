// @vitest-environment jsdom
/**
 * The message tray's ⋯ menu and where focus goes when it closes: back to ⋯ after Copy (the
 * default), but left in the composer after "Edit as a new message" puts the text there, so the
 * next key you type lands in the box.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { MessageToolbar } from "./MessageActions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});
const settle = (ms = 50) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const q = (selector: string) => document.querySelector<HTMLElement>(selector);

async function renderTray() {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const composer = { current: null as HTMLTextAreaElement | null };
  await act(async () =>
    root!.render(
      createElement(
        "div",
        null,
        createElement(MessageToolbar, {
          onCopy: () => true,
          onEdit: () => {
            composer.current!.value = "edit me please";
            composer.current!.focus();
          },
          onQuote: () => undefined,
          onReact: () => undefined,
          reaction: null,
          reactions: ["👍"],
          time: null,
        }),
        createElement("textarea", { "aria-label": "Message", ref: (node: HTMLTextAreaElement | null) => void (composer.current = node) }),
      ),
    ),
  );
  return composer;
}
async function choose(testId: string) {
  const more = q("[data-testid=message-more]")!;
  await act(async () => {
    more.focus();
    more.click();
  });
  await settle();
  await act(async () => q(`[data-testid=${testId}]`)!.click());
  await settle(100);
}

describe("the message tray's ⋯ menu", () => {
  it("leaves the caret in the composer after Edit as a new message", async () => {
    const composer = await renderTray();
    await choose("message-edit");
    expect(q("[data-testid=message-menu]")).toBeNull();
    expect(composer.current!.value).toBe("edit me please");
    expect(document.activeElement).toBe(composer.current);
  });

  it("still hands focus back to ⋯ after Copy", async () => {
    await renderTray();
    await choose("message-copy");
    expect(q("[data-testid=message-menu]")).toBeNull();
    expect(document.activeElement).toBe(q("[data-testid=message-more]"));
  });
});
