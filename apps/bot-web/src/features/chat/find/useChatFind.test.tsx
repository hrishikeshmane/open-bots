// @vitest-environment jsdom
/**
 * ⌘F through the server: the count is every match in the chat, loaded or not; stepping to one
 * that isn't loaded loads older pages until its message is on the page; a word the chat doesn't
 * have loads nothing.
 */
import { findOccurrences } from "@open-bots/bot-kit/search";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import type { ChatFindState } from "@open-bots/t3-adapter";
import { createElement, useImperativeHandle, useRef, useState, type RefObject } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import type { FeedHandle } from "../Feed";
import { requestChatFind } from "./intent";
import { useChatFind, type ChatFind } from "./useChatFind";

/** The chat on the server, oldest first: what T3's searchThread searches. */
const THREAD = [
  { id: "m1", text: "Zephyr was the first plan" },
  { id: "m2", text: "Nothing here" },
  { id: "m3", text: "Then a second zephyr, and a zephyr again" },
  { id: "m4", text: "Latest: zephyr" },
];

vi.mock("../../../lib/chatFind", async (actual) => ({
  ...(await actual<typeof import("../../../lib/chatFind")>()),
  useChatFind: (threadId: string | null, query: string, index: number): ChatFindState => {
    const q = query.trim();
    if (threadId === null || q === "") return { status: "idle", query: q, total: 0, activeIndex: 0, match: null, error: null };
    const all = THREAD.flatMap((message) => findOccurrences(message.text, q).map((_, occurrence) => ({ entryId: message.id, runId: null, occurrence })));
    const activeIndex = Math.min(index, Math.max(0, all.length - 1));
    return { status: "ready", query: q, total: all.length, activeIndex, match: all[activeIndex] ?? null, error: null };
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
beforeAll(() => {
  if (typeof globalThis.requestAnimationFrame !== "function") {
    globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 0) as unknown as number;
    globalThis.cancelAnimationFrame = (handle) => clearTimeout(handle);
  }
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    scrolledTo.push(this.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey ?? null);
  };
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

/** The rows brought into view, in order. */
const scrolledTo: Array<string | null> = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const rowOf = (message: (typeof THREAD)[number]) => ({ kind: "user", key: `user:${message.id}`, messageId: message.id, text: message.text }) as unknown as BotFeedRow;

let root: Root | null = null;
afterEach(() => {
  root?.unmount();
  root = null;
  document.body.replaceChildren();
});

/** The chat with its newest `shown` messages loaded; each page loads one older message. */
function mount(shown: number) {
  const loads = { count: 0 };
  const latest: { current: ChatFind | null } = { current: null };
  function Probe() {
    const [loaded, setLoaded] = useState(shown);
    const scroller = useRef<HTMLDivElement>(null);
    const feed = useRef<FeedHandle | null>(null) as RefObject<FeedHandle | null>;
    useImperativeHandle(feed, () => ({
      get scroller() {
        return scroller.current;
      },
      loadEarlier: async () => {
        loads.count += 1;
        await sleep(1);
        setLoaded((count) => Math.min(THREAD.length, count + 1));
        return "loaded";
      },
      rows: () => THREAD.slice(THREAD.length - loaded).map((message) => ({ key: rowOf(message).key, filled: true })),
    }));
    const rows = THREAD.slice(THREAD.length - loaded).map(rowOf);
    latest.current = useChatFind({ threadId: "thread-1", rows, history: { hasMore: loaded < THREAD.length, loading: false, error: null }, feed });
    return createElement(
      "div",
      { ref: scroller },
      rows.map((row) => createElement("div", { key: row.key, "data-row-key": row.key }, createElement("div", { "data-find-text": "" }, (row as unknown as { text: string }).text))),
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  root.render(createElement(Probe));
  return { loads, latest, row: (id: string) => container.querySelector<HTMLElement>(`[data-row-key="user:${id}"]`) };
}

describe("⌘F through the server", () => {
  it("counts every match in the chat, the newest first, with only the latest message loaded", async () => {
    const { loads, latest } = mount(1);
    await sleep(5);
    requestChatFind({ threadId: "thread-1", query: "zephyr" });
    await vi.waitFor(() => expect(latest.current).toMatchObject({ open: true, total: 4, position: 1, searching: false }), { timeout: 5_000, interval: 20 });
    expect(loads.count).toBe(0);
  });

  it("steps older to a match that isn't loaded: loads pages until its message is on the page", async () => {
    const { loads, latest, row } = mount(1);
    await sleep(5);
    requestChatFind({ threadId: "thread-1", query: "zephyr" });
    await vi.waitFor(() => expect(latest.current?.position).toBe(1), { timeout: 5_000, interval: 20 });
    latest.current!.older();
    await vi.waitFor(() => expect(row("m3")).not.toBeNull(), { timeout: 5_000, interval: 20 });
    expect(latest.current).toMatchObject({ total: 4, position: 2 });
    expect(loads.count).toBe(1);
    await vi.waitFor(() => expect(scrolledTo.at(-1)).toBe("user:m3"), { timeout: 5_000, interval: 20 });
    // The other match in that message, then the oldest: two more pages (past "Nothing here").
    latest.current!.older();
    await vi.waitFor(() => expect(latest.current?.position).toBe(3), { timeout: 5_000, interval: 20 });
    expect(loads.count).toBe(1);
    latest.current!.older();
    await vi.waitFor(() => expect(row("m1")).not.toBeNull(), { timeout: 5_000, interval: 20 });
    await vi.waitFor(() => expect(latest.current?.position).toBe(4), { timeout: 5_000, interval: 20 });
    expect(loads.count).toBe(3);
    await vi.waitFor(() => expect(scrolledTo.at(-1)).toBe("user:m1"), { timeout: 5_000, interval: 20 });
    // Past the oldest it wraps round to the newest, with nothing more to load.
    latest.current!.older();
    await vi.waitFor(() => expect(latest.current?.position).toBe(1), { timeout: 5_000, interval: 20 });
    expect(loads.count).toBe(3);
    await vi.waitFor(() => expect(scrolledTo.at(-1)).toBe("user:m4"), { timeout: 5_000, interval: 20 });
  });

  it("loads nothing for a word the chat doesn't have, however the rows change", async () => {
    const { loads, latest } = mount(1);
    await sleep(5);
    requestChatFind({ threadId: "thread-1", query: "quokka" });
    await vi.waitFor(() => expect(latest.current).toMatchObject({ open: true, total: 0, searching: false }), { timeout: 5_000, interval: 20 });
    await sleep(300);
    expect(loads.count).toBe(0);
    expect(latest.current?.note).toBeNull();
  });
});
