// @vitest-environment jsdom
/** The word fade is one switch (pacedReply `WORD_FADE`): off, a streamed reply still shows its words and has no veils. */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ReplyMessage } from "./MessageRows";

// The switch read through a getter, so each test flips it on the one loaded MessageRows: a fresh
// import per test re-evaluated the whole message graph inside the test's time (15 to 30 s on a
// loaded machine, past the limit).
const fade = vi.hoisted(() => ({ on: true }));
vi.mock("./pacedReply", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pacedReply")>();
  return {
    ...actual,
    get WORD_FADE() {
      return fade.on;
    },
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;

const reply = (text: string): Extract<BotFeedRow, { kind: "assistant" }> =>
  ({ kind: "assistant", key: "assistant:r", itemId: "r", runId: "run", text, streaming: true, attachments: [], header: { at: null }, continues: false }) as never;

async function mountReply(on: boolean) {
  fade.on = on;
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  await act(async () => root.render(createElement(ReplyMessage, { row: reply("The review is on Thursday at ten "), environmentId: "env" as never, newest: true })));
  return { element, unmount: () => act(async () => root.unmount()) };
}

describe("the word fade switch", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("off: the reply's words show, and no veil layer exists", async () => {
    const view = await mountReply(false);
    expect(view.element.querySelector("[data-find-text]")?.textContent).toContain("The review");
    expect(view.element.querySelectorAll("[data-message-target] > span[aria-hidden]").length).toBe(0);
    await view.unmount();
  });

  it("on: a streaming reply carries its five reused veils", async () => {
    const view = await mountReply(true);
    expect(view.element.querySelector("[data-find-text]")?.textContent).toContain("The review");
    expect(view.element.querySelector("[data-message-target] > span[aria-hidden]")?.children.length).toBe(5);
    await view.unmount();
  });
});
