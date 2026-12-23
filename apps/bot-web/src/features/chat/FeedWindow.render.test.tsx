// @vitest-environment jsdom
/**
 * A long chat renders only the rows near the view (feedWindow.ts): every row keeps its wrapper, in
 * order, at its height; the far ones are empty. jsdom has no layout, so rows are laid out here: each
 * row wrapper is 100px tall, stacked, in a 500px view.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, describe, expect } from "vite-plus/test";

import { oneTestAtATime } from "../../lib/oneTest.testing";

const { Feed } = await import("./Feed");

const ROW_PX = 100;
const printMedia = { on: false };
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
/** How many rows stand before this one in its parent (every place the feed asks for comes through here: no list of all rows per ask). */
const rowsBefore = (element: Element) => {
  let count = 0;
  for (let at = element.previousElementSibling; at !== null; at = at.previousElementSibling) if (at.hasAttribute("data-row-key")) count += 1;
  return count;
};
const descriptors: Array<[object, string, PropertyDescriptor | undefined]> = [];
const stub = (target: object, name: string, descriptor: PropertyDescriptor) => {
  descriptors.push([target, name, Object.getOwnPropertyDescriptor(target, name)]);
  Object.defineProperty(target, name, { configurable: true, ...descriptor });
};
beforeAll(() => {
  globalThis.ResizeObserver = RowObserver as never;
  globalThis.IntersectionObserver ??= Quiet as never;
  Element.prototype.scrollTo ??= function scrollTo() {};
  // Print media matches only while a test says the page prints (beforeprint to afterprint).
  globalThis.matchMedia ??= ((query: string) => ({ get matches() { return query === "print" ? printMedia.on : true; }, addEventListener() {}, removeEventListener() {} })) as never;
  globalThis.CSS ??= { escape: (value: string) => value, supports: () => false } as never;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  stub(HTMLElement.prototype, "offsetTop", {
    get(this: HTMLElement) {
      return this.hasAttribute("data-row-key") ? rowsBefore(this) * ROW_PX : 0;
    },
  });
  stub(HTMLElement.prototype, "offsetHeight", {
    get(this: HTMLElement) {
      return this.hasAttribute("data-row-key") ? ROW_PX : 0;
    },
  });
  stub(HTMLElement.prototype, "clientHeight", {
    get(this: HTMLElement) {
      return this.dataset.testid === "chat-feed" ? VIEW_PX : 0;
    },
  });
  // Rows have no margins here; jsdom would work out every style of each to say so.
  const computed = window.getComputedStyle.bind(window);
  stub(window, "getComputedStyle", { value: (element: Element, pseudo?: string) => (element.hasAttribute("data-row-key") ? { marginTop: "", marginBottom: "" } : computed(element, pseudo)) });
  let scrolled = 0;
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
      return this.dataset.testid === "chat-feed" ? this.querySelectorAll("[data-row-key]").length * ROW_PX : 0;
    },
  });
});
afterAll(() => {
  for (const [target, name, descriptor] of descriptors.reverse()) {
    if (descriptor) Object.defineProperty(target, name, descriptor);
    else delete (target as Record<string, unknown>)[name];
  }
});

/** Every feed a test opened, closed after it however it ended. */
const opened: Array<{ readonly root: Root; readonly element: HTMLElement }> = [];
const open = () => {
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  opened.push({ root, element });
  return { root, element };
};
const pageObserver = globalThis.IntersectionObserver ?? (Quiet as never);
afterEach(async () => {
  for (const page of opened.splice(0)) {
    await act(async () => page.root.unmount());
    page.element.remove();
  }
  observers.clear();
  printMedia.on = false;
  globalThis.IntersectionObserver = pageObserver;
  document.getSelection()?.removeAllRanges();
});
// After the hook above, so that it runs before it (afterEach hooks run last first).
const { test, step } = oneTestAtATime();

const user = (index: number): BotFeedRow => ({
  kind: "user",
  key: `user:${index}`,
  messageId: `m${index}`,
  text: `Message number ${index}`,
  attachments: [],
  local: null,
  attribution: null,
  steered: false,
  createdAt: "2026-12-01T10:00:00.000Z",
}) as never;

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

/** Lets the window settle: measures every row with content, runs the frame callbacks it asked for. */
async function settle() {
  for (let round = 0; round < 4; round += 1) {
    await step(async () => {
      for (const observer of observers) {
        const rows = [...observer.observed].filter((row) => row.hasAttribute("data-row-key") && !row.hasAttribute("data-row-empty"));
        if (rows.length > 0) observer.callback(rows.map((target) => ({ target, borderBoxSize: [{ blockSize: ROW_PX }] })));
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

describe("the feed's window", () => {
  const rows = Array.from({ length: 300 }, (_, index) => user(index));
  const mount = async (keep?: ReadonlyArray<string>, list: ReadonlyArray<BotFeedRow> = rows) => {
    const { root, element } = open();
    const render = (next?: ReadonlyArray<string>) =>
      step(async () =>
        root.render(createElement(Feed, { actions: { onEditDraft: () => {}, onRetryRun: () => {} }, bot: { name: "Chief", shape: "squircle", color: null }, bottomInset: 0, controller: { ...controller, rows: list } as never, empty: null, environmentId: "env" as never, keep: next })),
      );
    await render(keep);
    await settle();
    const feed = element.querySelector<HTMLElement>("[data-testid=chat-feed]")!;
    const wrappers = () => [...feed.querySelectorAll<HTMLElement>("[data-row-key]")];
    const filled = () => wrappers().filter((row) => !row.hasAttribute("data-row-empty")).map((row) => row.dataset.rowKey!);
    const scrollTo = async (top: number) => {
      feed.scrollTop = top;
      await step(async () => feed.dispatchEvent(new Event("scroll")));
      await settle();
    };
    return { feed, wrappers, filled, scrollTo, render };
  };

  test("keeps every row's wrapper in order, with content only near the view", async () => {
    const feed = await mount();
    await feed.scrollTo(300 * ROW_PX - VIEW_PX);
    expect(feed.wrappers().map((row) => row.dataset.rowKey)).toEqual(rows.map((row) => row.key));
    const filled = feed.filled();
    // The view, 1.5 screens either side, and the newest rows: about 25 rows of 300.
    expect(filled.length).toBeLessThanOrEqual(30);
    expect(filled).toContain("user:299");
    expect(filled).toContain("user:0");
    expect(filled).not.toContain("user:50");
    const far = feed.feed.querySelector<HTMLElement>('[data-row-key="user:50"]')!;
    expect(far.hasAttribute("data-row-empty")).toBe(true);
    // Opened with 300 rows at once (more than a page), it was never measured: its height is a guess, fixed once drawn.
    expect(Number.parseFloat(far.style.height)).toBeGreaterThan(0);
    expect(far.childElementCount).toBe(0);
  });

  test("fills the rows the view scrolls to and empties those it left; the newest rows keep theirs", async () => {
    const feed = await mount();
    await feed.scrollTo(300 * ROW_PX - VIEW_PX);
    await feed.scrollTo(100 * ROW_PX);
    const filled = feed.filled();
    expect(filled).toContain("user:100");
    expect(filled).toContain("user:104");
    expect(filled).not.toContain("user:250");
    expect(filled).toContain("user:299");
  });

  test("never empties the row with the focus or its neighbours, or a row whose button you used", async () => {
    const feed = await mount();
    await feed.scrollTo(100 * ROW_PX);
    const pressed = feed.feed.querySelector<HTMLElement>('[data-row-key="user:101"]')!;
    // A click on something with its own state (Show more, a step group): a button in the row.
    const button = document.createElement("button");
    pressed.firstElementChild!.append(button);
    await step(async () => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    // A press that only starts a scroll (a touch on the text) keeps nothing.
    const touched = feed.feed.querySelector<HTMLElement>('[data-row-key="user:105"]')!;
    await step(async () => touched.firstElementChild!.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    const focused = feed.feed.querySelector<HTMLElement>('[data-row-key="user:103"] [data-message-row]') ?? feed.feed.querySelector<HTMLElement>('[data-row-key="user:103"]')!.firstElementChild as HTMLElement;
    focused.tabIndex = -1;
    await step(async () => focused.focus());
    await feed.scrollTo(200 * ROW_PX);
    const filled = feed.filled();
    expect(filled).toContain("user:101");
    expect(filled).toContain("user:103");
    expect(filled).not.toContain("user:105");
    // The focused row's neighbours (where ↑ and ↓ go next) and the first rows (Home) are filled too.
    expect(filled).toContain("user:102");
    expect(filled).toContain("user:104");
    expect(filled).toContain("user:0");
    expect(filled).not.toContain("user:106");
    expect(document.activeElement).toBe(focused);
  });

  test("commits a streamed update to the growing row alone, in a long chat", async () => {
    // What React writes for one streamed chunk: the reply's own row, never a box of older rows, a
    // placeholder or another row (a 2,000-row chat pays for the one row that changed).
    // Messages under day captions: no two rows join, so older rows go into boxes.
    const long = rows.flatMap((row, index): Array<BotFeedRow> => [{ kind: "caption", key: `caption:${index}`, text: "Monday" }, row]);
    const reply = (text: string): BotFeedRow => ({ kind: "assistant", key: "assistant:live", itemId: "live", runId: "r1", text, streaming: true, attachments: [], header: null, continues: false }) as never;
    const { root, element } = open();
    const render = (list: ReadonlyArray<BotFeedRow>) =>
      step(async () => root.render(createElement(Feed, { actions: { onEditDraft: () => {}, onRetryRun: () => {} }, bot: { name: "Chief", shape: "squircle", color: null }, bottomInset: 0, controller: { ...controller, rows: list } as never, empty: null, environmentId: "env" as never })));
    await render([...long, reply("Looking")]);
    await settle();
    const feed = element.querySelector<HTMLElement>("[data-testid=chat-feed]")!;
    feed.scrollTop = 601 * ROW_PX - VIEW_PX;
    await step(async () => feed.dispatchEvent(new Event("scroll")));
    await settle();
    expect(feed.querySelectorAll("[data-feed-chunk]").length).toBeGreaterThan(0);
    const live = feed.querySelector<HTMLElement>('[data-row-key="assistant:live"]')!;
    const changed: Array<Node> = [];
    const watch = new MutationObserver((records) => changed.push(...records.map((record) => record.target)));
    watch.observe(feed, { subtree: true, childList: true, attributes: true, characterData: true });
    for (const text of ["Looking at", "Looking at the", "Looking at the inbox now."]) await render([...long, reply(text)]);
    await step(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    watch.disconnect();
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.filter((node) => !live.contains(node))).toEqual([]);
  });

  test("draws every row while the page prints, and only those near the view again after", async () => {
    const feed = await mount();
    await feed.scrollTo(300 * ROW_PX - VIEW_PX);
    expect(feed.filled().length).toBeLessThanOrEqual(30);
    // Drawn before the browser lays the page out, in the event itself (no act, no settle).
    window.dispatchEvent(new Event("beforeprint"));
    expect(feed.filled()).toEqual(rows.map((row) => row.key));
    await step(async () => undefined);
    // A print to PDF sends afterprint while the page still matches print: still laid out for paper.
    printMedia.on = true;
    await step(async () => window.dispatchEvent(new Event("afterprint")));
    await settle();
    expect(feed.filled()).toEqual(rows.map((row) => row.key));
    printMedia.on = false;
    await step(async () => window.dispatchEvent(new Event("afterprint")));
    await settle();
    expect(feed.filled().length).toBeLessThanOrEqual(30);
  });

  test("keeps the reader's place across a print, and pages no history in while printing", async () => {
    // The top sentinel's observer, driven by hand: it fires as paper layout puts every row in view.
    const fired: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
    globalThis.IntersectionObserver = class {
      constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
        fired.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as never;
    let earlier = 0;
    const { root, element } = open();
    const paging = { ...controller, chat: { ...controller.chat, history: { hasMore: true, loading: false, error: null } }, loadEarlier: async () => ((earlier += 1), "noop"), rows };
    await step(async () => root.render(createElement(Feed, { actions: { onEditDraft: () => {}, onRetryRun: () => {} }, bot: { name: "Chief", shape: "squircle", color: null }, bottomInset: 0, controller: paging as never, empty: null, environmentId: "env" as never })));
    await settle();
    const feed = element.querySelector<HTMLElement>("[data-testid=chat-feed]")!;
    feed.scrollTop = 120 * ROW_PX;
    await step(async () => feed.dispatchEvent(new Event("scroll")));
    await settle();
    window.dispatchEvent(new Event("beforeprint"));
    // Paper: the feed no longer scrolls, so its scroll is 0, and the sentinel is in view.
    feed.scrollTop = 0;
    await step(async () => feed.dispatchEvent(new Event("scroll")));
    await step(async () => fired.at(-1)?.([{ isIntersecting: true }]));
    expect(earlier).toBe(0);
    await step(async () => window.dispatchEvent(new Event("afterprint")));
    await settle();
    expect(feed.scrollTop).toBe(120 * ROW_PX);
    // Not printing, the sentinel pages history in as before.
    await step(async () => fired.at(-1)?.([{ isIntersecting: true }]));
    expect(earlier).toBe(1);
  });

  test("copies a stretch of messages with who said each", async () => {
    // The selection starts in a reply, whose Markdown has its own copy (bot-ui BotMarkdown): the feed's wins.
    const reply: BotFeedRow = { kind: "assistant", key: "user:298", itemId: "r298", runId: "r1", text: "Message number 298 is sorted.", streaming: false, attachments: [], header: null, continues: false } as never;
    const feed = await mount(undefined, [...rows.slice(0, 298), reply, rows[299]!]);
    await feed.scrollTo(300 * ROW_PX - VIEW_PX);
    const bubble = (key: string) => feed.feed.querySelector<HTMLElement>(`[data-row-key="${key}"] [data-message-target]`)!;
    const words = (element: HTMLElement) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) if (node.textContent!.includes("Message number")) return node;
      throw new Error("no words in the bubble");
    };
    const range = document.createRange();
    range.setStart(words(bubble("user:298")), "Message ".length);
    range.setEnd(words(bubble("user:299")), "Message number".length);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    const copied = new Map<string, string>();
    const event = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { setData: (type: string, text: string) => copied.set(type, text) } });
    // A copy's target is where the selection starts: inside the reply's Markdown.
    await step(async () => words(bubble("user:298")).parentElement!.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(copied.get("text/plain")).toBe("Bot: number 298 is sorted.\n\nYou: Message number");
    // Inside one message the page's own copy stands.
    range.setStart(words(bubble("user:299")), 0);
    const inOne = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(inOne, "clipboardData", { value: { setData: () => undefined } });
    await step(async () => bubble("user:299").dispatchEvent(inOne));
    expect(inOne.defaultPrevented).toBe(false);
    document.getSelection()!.removeAllRanges();
  });

  test("keeps the rows it is told to keep (the find bar's match)", async () => {
    const feed = await mount(["user:5"]);
    await feed.scrollTo(300 * ROW_PX - VIEW_PX);
    expect(feed.filled()).toContain("user:5");
    expect(feed.filled()).not.toContain("user:6");
  });
});
