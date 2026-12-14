// @vitest-environment jsdom
/**
 * A box of far rows is drawn as ONE spacer of its measured height (feedWindow `spacerLayout`): those
 * rows have no element. Everything that finds a row by its key goes through the window's model
 * (lib/feedRows, FeedHandle `rows`, the window's `topOf`), so each lookup here is made for a row
 * inside a spacer, and fails if the code still looks only in the DOM. jsdom has no layout, so it is
 * laid out here: a row is 100px tall (or its own style height), a box the sum of its rows, a spacer
 * its style height; the view is 500px.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement, useImperativeHandle, useLayoutEffect, useRef, type RefObject } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { feedRow } from "../../lib/feedRows";
import { matchIdsInFeed } from "./find/domFind";
import { lastInFeed } from "./FirstRun";
import { CHUNK_ATTR, SPACER_ATTR, useFeedWindow, type FeedWindow } from "./useFeedWindow";

const { Feed } = await import("./Feed");
const { scrollToLinkedMessage, scrollToMessage } = await import("../../lib/cards");

const ROW_PX = 100;
const VIEW_PX = 500;
type Resized = (entries: Array<{ target: Element; borderBoxSize: Array<{ blockSize: number }> }>) => void;
const observers = new Set<RowObserver>();
class RowObserver {
  readonly observed = new Set<Element>();
  constructor(readonly callback: Resized) {
    observers.add(this);
  }
  observe(target: Element) {
    this.observed.add(target);
  }
  unobserve(target: Element) {
    this.observed.delete(target);
  }
  disconnect() {
    observers.delete(this);
  }
}
class Quiet {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const isRow = (element: Element) => element.hasAttribute("data-row-key");
const isBox = (element: Element) => element.hasAttribute(CHUNK_ATTR);
const heightOf = (element: Element): number => {
  const style = (element as HTMLElement).style;
  if (element.hasAttribute(SPACER_ATTR)) return Number.parseFloat(style.height) || 0;
  if (isBox(element)) return [...element.children].reduce((sum, child) => sum + heightOf(child), 0);
  if (isRow(element)) return style.height ? Number.parseFloat(style.height) : ROW_PX;
  return 0;
};
/** A row's or box's top in the feed's content: the rows and boxes before it, in its box and in the root. */
const topOf = (element: Element): number => {
  const parent = element.parentElement;
  if (parent === null) return 0;
  let top = isBox(parent) ? topOf(parent) : 0;
  for (const sibling of parent.children) {
    if (sibling === element) break;
    top += heightOf(sibling);
  }
  return top;
};
let scrolled = 0;
/** Layout reads of a box (a measure of its rows): counted. */
let boxReads = 0;
const descriptors: Array<[object, string, PropertyDescriptor | undefined]> = [];
const stub = (target: object, name: string, descriptor: PropertyDescriptor) => {
  descriptors.push([target, name, Object.getOwnPropertyDescriptor(target, name)]);
  Object.defineProperty(target, name, { configurable: true, ...descriptor });
};
const laidOut = (element: Element) => isRow(element) || isBox(element);
beforeAll(() => {
  globalThis.ResizeObserver = RowObserver as never;
  globalThis.IntersectionObserver ??= Quiet as never;
  Element.prototype.scrollTo ??= function scrollTo() {};
  globalThis.matchMedia ??= (() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as never;
  globalThis.CSS ??= { escape: (value: string) => value, supports: () => false } as never;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  stub(HTMLElement.prototype, "offsetTop", {
    get(this: HTMLElement) {
      return laidOut(this) ? topOf(this) : 0;
    },
  });
  stub(HTMLElement.prototype, "offsetHeight", {
    get(this: HTMLElement) {
      return laidOut(this) ? heightOf(this) : 0;
    },
  });
  stub(HTMLElement.prototype, "clientHeight", {
    get(this: HTMLElement) {
      return this.dataset.testid === "chat-feed" ? VIEW_PX : 0;
    },
  });
  stub(Element.prototype, "getBoundingClientRect", {
    value(this: Element) {
      if (isBox(this)) boxReads += 1;
      const top = laidOut(this) ? topOf(this) - scrolled : 0;
      const height = laidOut(this) ? heightOf(this) : (this as HTMLElement).dataset?.testid === "chat-feed" ? VIEW_PX : 0;
      return { top, bottom: top + height, height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON() {} };
    },
  });
  stub(HTMLElement.prototype, "scrollTop", {
    get(this: HTMLElement) {
      return this.dataset.testid === "chat-feed" ? scrolled : 0;
    },
    set(this: HTMLElement, value: number) {
      if (this.dataset.testid === "chat-feed") scrolled = value;
    },
  });
  stub(HTMLElement.prototype, "scrollHeight", {
    get(this: HTMLElement) {
      if (this.dataset.testid !== "chat-feed") return 0;
      return [...(this.firstElementChild?.children ?? [])].reduce((sum, child) => sum + heightOf(child), 0);
    },
  });
  // scrollIntoView({ block: "center" }): the row's middle in the view's middle.
  stub(Element.prototype, "scrollIntoView", {
    value(this: Element) {
      if (laidOut(this)) scrolled = Math.max(0, topOf(this) + heightOf(this) / 2 - VIEW_PX / 2);
    },
  });
});
afterAll(() => {
  for (const [target, name, descriptor] of descriptors.reverse()) {
    if (descriptor) Object.defineProperty(target, name, descriptor);
    else delete (target as Record<string, unknown>)[name];
  }
});

const user = (index: number): BotFeedRow =>
  ({ kind: "user", key: `user:${index}`, messageId: `m${index}`, text: `Message number ${index}`, attachments: [], local: null, attribution: null, steered: false, createdAt: "2026-12-01T10:00:00.000Z" }) as never;
const caption = (index: number): BotFeedRow => ({ kind: "caption", key: `caption:${index}`, text: "Monday" }) as never;
/** Messages under day captions: no two rows join, so older rows go into boxes. 400 rows: measured once on arrival. */
const ROWS = Array.from({ length: 200 }, (_, index) => [caption(index), user(index)]).flat();

const noop = async () => null;
const controller = {
  chat: { history: { hasMore: false, loading: false, error: null }, sync: { status: "live", error: null } },
  respond: noop,
  answer: noop,
  dismiss: noop,
  answerSecret: noop,
  toggleRun: () => {},
  loadWork: async () => null,
  retryLocal: () => {},
  discardLocal: () => {},
  sentAt: null,
  sentHere: new Set<string>(),
  fullFetch: new Map(),
  retryFullInput: () => {},
  stop: noop,
  loadEarlier: async () => "noop",
};

/** Stable across renders, as ChatView's are: a new one would make every row's element again. */
const FEED_ACTIONS = { onEditDraft: () => {}, onRetryRun: () => {} };
const FEED_BOT = { name: "Chief", shape: "squircle", color: null };

const frames = () => act(async () => new Promise((resolve) => setTimeout(resolve, 40)));
async function settle() {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => {
      for (const observer of observers) {
        const rows = [...observer.observed].filter((row) => isRow(row) && !row.hasAttribute("data-row-empty"));
        if (rows.length > 0) observer.callback(rows.map((target) => ({ target, borderBoxSize: [{ blockSize: ROW_PX }] })));
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

/** The feed with ROWS, scrolled to the bottom: most older rows sit in spacers. */
async function mountFeed() {
  scrolled = 0;
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  const handle = { current: null } as RefObject<import("./Feed").FeedHandle | null>;
  await act(async () =>
    root.render(createElement(Feed, { actions: { onEditDraft: () => {}, onRetryRun: () => {} }, bot: { name: "Chief", shape: "squircle", color: null }, bottomInset: 0, controller: { ...controller, rows: ROWS } as never, empty: null, environmentId: "env" as never, handle })),
  );
  await settle();
  const feed = element.querySelector<HTMLElement>("[data-testid=chat-feed]")!;
  const scrollTo = async (top: number) => {
    feed.scrollTop = top;
    await act(async () => feed.dispatchEvent(new Event("scroll")));
    await settle();
  };
  await scrollTo(ROWS.length * ROW_PX - VIEW_PX);
  const row = (key: string) => feed.querySelector<HTMLElement>(`[data-row-key="${key}"]`);
  return { feed, handle, row, scrollTo, unmount: () => act(async () => root.unmount()) };
}

describe("far rows drawn as spacers", () => {
  it("draws each box of empty far rows as one spacer of the rows' height; the window's model still has every row, in order", async () => {
    const feed = await mountFeed();
    const spacers = [...feed.feed.querySelectorAll<HTMLElement>(`[${SPACER_ATTR}]`)];
    expect(spacers.length).toBeGreaterThanOrEqual(4);
    for (const spacer of spacers) expect(spacer.childElementCount).toBe(0);
    // A few dozen row elements for 400 rows.
    expect(feed.feed.querySelectorAll("[data-row-key]").length).toBeLessThan(120);
    expect(feed.row("user:50")).toBeNull();
    // Nothing moved: the content is as tall as 400 rows.
    expect(feed.feed.scrollHeight).toBe(ROWS.length * ROW_PX);
    const shown = feed.handle.current!.rows();
    expect(shown.map((row) => row.key)).toEqual(ROWS.map((row) => row.key));
    expect(shown.find((row) => row.key === "user:50")?.filled).toBe(false);
    expect(shown.find((row) => row.key === "user:199")?.filled).toBe(true);
    await feed.unmount();
  });

  it("turns a spacer back into rows when the view reaches it, with nothing above the fold moving", async () => {
    const feed = await mountFeed();
    // Rows 100 to 104 (index 200 on), deep inside a spacer.
    expect(feed.row("user:100")).toBeNull();
    await feed.scrollTo(200 * ROW_PX);
    const reached = feed.row("user:100")!;
    expect(reached.hasAttribute("data-row-empty")).toBe(false);
    expect(reached.closest(`[${SPACER_ATTR}]`)).toBeNull();
    expect(topOf(reached)).toBe(201 * ROW_PX);
    expect(feed.feed.scrollTop).toBe(200 * ROW_PX);
    expect(feed.feed.scrollHeight).toBe(ROWS.length * ROW_PX);
    await feed.unmount();
  });

  it("a quote's jump (lib/cards scrollToMessage) draws a message in a spacer, then scrolls to it", async () => {
    const feed = await mountFeed();
    expect(feed.row("user:60")).toBeNull();
    expect(scrollToMessage("user:60")).toBe(true);
    await frames();
    await settle();
    const row = feed.row("user:60")!;
    expect(row).not.toBeNull();
    expect(row.hasAttribute("data-row-empty")).toBe(false);
    // In the middle of the view.
    expect(Math.abs(topOf(row) + ROW_PX / 2 - (feed.feed.scrollTop + VIEW_PX / 2))).toBeLessThan(ROW_PX);
    expect(scrollToMessage("user:not-loaded")).toBe(false);
    await feed.unmount();
  });

  it("a message link (lib/cards scrollToLinkedMessage) finds a message in a spacer", async () => {
    const feed = await mountFeed();
    expect(feed.row("user:40")).toBeNull();
    let found: boolean | null = null;
    void scrollToLinkedMessage("user:40").then((value) => (found = value));
    for (let round = 0; round < 10 && found === null; round += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(found).toBe(true);
    const row = feed.row("user:40")!;
    expect(row.hasAttribute("data-linked")).toBe(true);
    expect(row.hasAttribute("data-row-empty")).toBe(false);
    await feed.unmount();
  });

  it("feedRow says a row in a spacer is being drawn, and the feed draws it", async () => {
    const feed = await mountFeed();
    expect(feedRow("user:70")).toEqual({ element: null, drawing: true });
    await frames();
    expect(feedRow("user:70").element).not.toBeNull();
    expect(feedRow("user:nowhere")).toEqual({ element: null, drawing: false });
    await feed.unmount();
  });

  it("find counts the matches in rows inside spacers (by their text), in order", async () => {
    const feed = await mountFeed();
    const rows = feed.handle.current!.rows();
    const text = new Map(ROWS.flatMap((row) => (row.kind === "user" ? [[row.key, (row as { text: string }).text] as const] : [])));
    // "number 5" is in messages 5 and 50 to 59: 50 to 59 sit in spacers, with no element to search.
    const ids = matchIdsInFeed(rows, [], "number 5", (key) => (rows.find((row) => row.key === key)?.filled ? null : (text.get(key) ?? null)));
    expect(ids.map((id) => id.rowKey)).toEqual(["user:5", ...Array.from({ length: 10 }, (_, index) => `user:${50 + index}`)]);
    await feed.unmount();
  });

  it("the first-run card is not last when rows in a spacer come after it", () => {
    const root = document.createElement("div");
    root.innerHTML = `<div ${CHUNK_ATTR}><div data-row-key="first-run:card"><div data-card></div></div></div><div ${CHUNK_ATTR} ${SPACER_ATTR}></div><div data-row-key="first-run:mine"></div>`;
    document.body.append(root);
    expect(lastInFeed(root.querySelector<HTMLElement>("[data-card]")!)).toBe(false);
    root.querySelector(`[${SPACER_ATTR}]`)!.remove();
    expect(lastInFeed(root.querySelector<HTMLElement>("[data-card]")!)).toBe(true);
    root.remove();
  });
});

/** The window alone, to read its model: `topOf` for a row with no element. */
function Harness(props: { readonly view: RefObject<FeedWindow | null>; readonly rows?: ReadonlyArray<BotFeedRow>; readonly keyed?: ReadonlyArray<{ readonly key: string }> }) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const keyed = props.keyed ?? (props.rows ?? ROWS).map((row) => ({ key: row.key }));
  const view = useFeedWindow({ rows: keyed, scroller, content, anchored: () => false });
  useImperativeHandle(props.view, () => view);
  const elements = keyed.map((row, index) => {
    const key = row.key;
    return view.mounted[index] === 1
      ? createElement("div", { key, "data-row-key": key, ref: view.rowRef }, createElement("span", null, key))
      : createElement("div", { key, "data-row-key": key, "data-row-empty": "", ref: view.rowRef, style: { height: view.heightOf(key) } });
  });
  useLayoutEffect(() => view.afterCommit());
  return createElement("div", { "data-testid": "chat-feed", ref: scroller, onScroll: view.onScroll }, createElement("div", { ref: content }, view.group(elements)));
}

describe("the window's model", () => {
  it("knows where a row inside a spacer is (a held row, a prepend's anchor: holdAt)", async () => {
    scrolled = 0;
    const element = document.createElement("div");
    document.body.append(element);
    const root = createRoot(element);
    const view = { current: null } as RefObject<FeedWindow | null>;
    await act(async () => root.render(createElement(Harness, { view })));
    await settle();
    const feed = element.querySelector<HTMLElement>("[data-testid=chat-feed]")!;
    feed.scrollTop = ROWS.length * ROW_PX - VIEW_PX;
    await act(async () => feed.dispatchEvent(new Event("scroll")));
    await settle();
    expect(feed.querySelector('[data-row-key="user:80"]')).toBeNull();
    expect(feed.querySelector(`[${SPACER_ATTR}]`)).not.toBeNull();
    expect(view.current!.topOf("user:80")).toBe(161 * ROW_PX);
    expect(view.current!.topOf("user:199")).toBe(399 * ROW_PX);
    await act(async () => root.unmount());
  });
});

describe("a page of older rows", () => {
  it("turns into spacers from its rows' own measurements: no layout read of a box, never drawn as empty rows first", async () => {
    scrolled = 0;
    const element = document.createElement("div");
    document.body.append(element);
    const root = createRoot(element);
    const view = { current: null } as RefObject<FeedWindow | null>;
    const newest = ROWS.slice(300);
    await act(async () => root.render(createElement(Harness, { view, rows: newest })));
    await settle();
    const feed = element.querySelector<HTMLElement>("[data-testid=chat-feed]")!;
    feed.scrollTop = newest.length * ROW_PX - VIEW_PX;
    await act(async () => feed.dispatchEvent(new Event("scroll")));
    await settle();
    // A page of 300 older rows lands above (the view held where it was).
    const page = new Set(ROWS.slice(0, 300).map((row) => row.key));
    const drawnEmpty: Array<string> = [];
    const watch = new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) if (node instanceof HTMLElement && node.hasAttribute("data-row-empty") && page.has(node.dataset.rowKey!)) drawnEmpty.push(node.dataset.rowKey!);
    });
    watch.observe(feed, { subtree: true, childList: true });
    boxReads = 0;
    feed.scrollTop += 300 * ROW_PX;
    await act(async () => root.render(createElement(Harness, { view, rows: ROWS })));
    await settle();
    watch.disconnect();
    expect(feed.querySelectorAll(`[${SPACER_ATTR}]`).length).toBeGreaterThanOrEqual(3);
    expect(boxReads).toBe(0);
    expect(drawnEmpty).toEqual([]);
    // Where they are, by the model: exactly where the rows stood.
    expect(view.current!.topOf("user:50")).toBe(101 * ROW_PX);
    await act(async () => root.unmount());
  });
});

describe("a streamed chunk in a long chat", () => {
  /** Rows whose keys count their reads: what the window walks for one streamed chunk. */
  const counted = (count: number, reads: { n: number }) =>
    Array.from({ length: count }, (_, index) => {
      const key = index % 2 === 0 ? `caption:${index}` : `user:${index}`;
      return { get key() {
        reads.n += 1;
        return key;
      } };
    });
  const readsPerChunk = async (count: number) => {
    scrolled = 0;
    const reads = { n: 0 };
    const element = document.createElement("div");
    document.body.append(element);
    const root = createRoot(element);
    const view = { current: null } as RefObject<FeedWindow | null>;
    let rows = counted(count, reads);
    await act(async () => root.render(createElement(Harness, { view, keyed: rows })));
    await settle();
    const feed = element.querySelector<HTMLElement>("[data-testid=chat-feed]")!;
    feed.scrollTop = count * ROW_PX - VIEW_PX;
    await act(async () => feed.dispatchEvent(new Event("scroll")));
    await settle();
    // A streamed chunk: a new list, every row the same but the last (bot-kit keeps the others).
    rows = [...rows.slice(0, -1), counted(1, reads).map(() => ({ get key() { reads.n += 1; return `user:${count - 1}`; } }))[0]!];
    reads.n = 0;
    await act(async () => root.render(createElement(Harness, { view, keyed: rows })));
    const n = reads.n;
    await act(async () => root.unmount());
    return n;
  };

  it("reads each row's key a bounded number of times: no pass of the window walks the rows twice over", async () => {
    const short = await readsPerChunk(200);
    const long = await readsPerChunk(1000);
    // What grows with the rows per chunk: the new-row check, which rows have content, the boxes,
    // and the harness's own map (5 reads a row, measured). A pass over every row coming back (the
    // window's span by key, a map of every row's content per commit, a copy of each box's keys)
    // adds one or two reads a row.
    const perRow = (long - short) / 800;
    expect(perRow).toBeLessThan(5.5);
  });
});

describe("a streamed chunk in a long chat, through the whole feed", () => {
  /** Rows whose every field read is counted: what the feed's passes read of the rows for one streamed chunk. */
  const counting = (row: BotFeedRow, reads: { n: number }): BotFeedRow =>
    new Proxy(row, {
      get(target, name, receiver) {
        reads.n += 1;
        return Reflect.get(target, name, receiver);
      },
    });
  const readsPerChunk = async (pairs: number) => {
    scrolled = 0;
    const reads = { n: 0 };
    let rows = Array.from({ length: pairs }, (_, index) => [caption(index), user(index)]).flat().map((row) => counting(row, reads));
    const element = document.createElement("div");
    document.body.append(element);
    const root = createRoot(element);
    const render = () =>
      act(async () => root.render(createElement(Feed, { actions: FEED_ACTIONS, bot: FEED_BOT, bottomInset: 0, controller: { ...controller, rows } as never, empty: null, environmentId: "env" as never })));
    await render();
    await settle();
    const feed = element.querySelector<HTMLElement>("[data-testid=chat-feed]")!;
    feed.scrollTop = rows.length * ROW_PX - VIEW_PX;
    await act(async () => feed.dispatchEvent(new Event("scroll")));
    await settle();
    // A streamed chunk: a new list, every row the same object but the last (bot-kit keeps the others).
    const last = rows.length - 1;
    rows = [...rows.slice(0, last), counting({ ...user(pairs - 1), text: "Message number, a few words longer" } as BotFeedRow, reads)];
    reads.n = 0;
    await render();
    const n = reads.n;
    expect(element.querySelectorAll(`[${SPACER_ATTR}]`).length).toBeGreaterThanOrEqual(2);
    await act(async () => root.unmount());
    element.remove();
    return n;
  };

  it("reads only the rows it draws: a far row in a spacer costs the chunk nothing", async () => {
    const short = await readsPerChunk(100);
    const long = await readsPerChunk(500);
    // Field reads per extra row loaded (800 more rows): 20.5 when every pass of the feed went over
    // every row (its elements, placeholders, joins, the typing hold, the last-of-a-kind scans, the
    // entrance snapshot, the window's arrivals, flags and boxes, the file links); about 0 now.
    const perRow = (long - short) / 800;
    expect(perRow).toBeLessThan(0.25);
  });
});
