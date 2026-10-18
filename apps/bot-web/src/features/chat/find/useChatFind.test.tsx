// @vitest-environment jsdom
/**
 * ⌘F for a word that isn't there, on a chat whose history never ends: it loads FIND_PAGE_BUDGET
 * older pages and then no more, while rows stream in and the DOM changes on every token (review
 * of feat/search: it used to restart and load the whole history).
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { createElement, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { FeedHandle } from "../Feed";
import { requestChatFind } from "./intent";
import { FIND_PAGE_BUDGET, useChatFind, type ChatFind } from "./useChatFind";

// The hook works from frames, timers and an observer, as in the app: no act(); the test waits instead.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
if (typeof globalThis.requestAnimationFrame !== "function") {
  globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 0) as unknown as number;
  globalThis.cancelAnimationFrame = (handle) => clearTimeout(handle);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const row = (index: number): BotFeedRow => ({ kind: "assistant", key: `assistant:${index}`, itemId: `i${index}`, runId: null, text: `token ${index}`, streaming: true, attachments: [], header: null, continues: false });

let root: Root | null = null;
afterEach(() => {
  root?.unmount();
  root = null;
  document.body.replaceChildren();
});

function mount() {
  const scroller = document.createElement("div");
  scroller.innerHTML = `<div data-row-key="assistant:0"><div data-find-text="">Nothing to see here</div></div>`;
  document.body.append(scroller);
  const loads = { count: 0 };
  const handle: FeedHandle = {
    scroller: scroller as HTMLDivElement,
    loadEarlier: async () => {
      loads.count += 1;
      await sleep(1);
      return "loaded";
    },
  };
  const latest: { current: ChatFind | null } = { current: null };
  function Probe(props: { readonly rows: ReadonlyArray<BotFeedRow> }) {
    const feed = useRef<FeedHandle | null>(handle);
    latest.current = useChatFind({ threadId: "thread-1", rows: props.rows, history: { hasMore: true, loading: false, error: null }, feed });
    return null;
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const render = async (rows: ReadonlyArray<BotFeedRow>) => {
    root!.render(createElement(Probe, { rows }));
    await sleep(5);
  };
  return { scroller, loads, latest, render };
}

describe("⌘F for an absent word", () => {
  it("loads at most FIND_PAGE_BUDGET pages, and none more while rows and tokens stream in", async () => {
    const { scroller, loads, latest, render } = mount();
    await render([row(0)]);
    requestChatFind({ threadId: "thread-1", query: "zephyr" });
    await vi.waitFor(() => expect(latest.current?.note).toBe("Not in recent messages · ↑ looks further back"), { timeout: 10_000, interval: 20 });
    expect(loads.count).toBe(FIND_PAGE_BUDGET);
    expect(latest.current).toMatchObject({ open: true, total: 0, searching: false });

    // A reply streams: new rows on every frame, the DOM changing under the observer.
    for (let index = 1; index <= 40; index += 1) {
      await render([row(0), row(index)]);
      scroller.firstElementChild!.firstElementChild!.textContent += ` more ${index}`;
    }
    await sleep(400);
    expect(loads.count).toBe(FIND_PAGE_BUDGET);

    // ↑ is the explicit "look further back": one more budget at most, then it stops again.
    latest.current!.older();
    await vi.waitFor(() => expect(loads.count).toBe(2 * FIND_PAGE_BUDGET), { timeout: 10_000, interval: 20 });
    await sleep(300);
    await render([row(0), row(99)]);
    await sleep(300);
    expect(loads.count).toBe(2 * FIND_PAGE_BUDGET);

    // Another word is a new search with its own budget.
    latest.current!.setQuery("quokka");
    await vi.waitFor(() => expect(loads.count).toBe(3 * FIND_PAGE_BUDGET), { timeout: 10_000, interval: 20 });
    await sleep(300);
    expect(loads.count).toBe(3 * FIND_PAGE_BUDGET);
  });
});
