// @vitest-environment jsdom
/**
 * The "New" line (UnreadLine, bot-kit feedUnread): a quiet separator that no key stops at, a row
 * of the windowed feed like any other (its `[data-row-key]` wrapper, in a box of older rows when
 * far from the view), and where a chat with new rows above the fold opens. jsdom has no layout, so
 * rows are laid out here: each row wrapper is 100px tall, stacked in order, in a 500px view. The
 * window's animation frames run when `settle` runs them (no real-time wait: on a busy machine a
 * 20 ms sleep is not a frame), until the feed is quiet.
 */
import { UNREAD_KEY, UNREAD_ROW, type BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { SPACER_ATTR } from "./useFeedWindow";
import { UnreadLine } from "./UnreadLine";

const { Feed } = await import("./Feed");
const { roveMessages } = await import("./messageRoving");

// Nothing here waits on real time (the frames run in `settle`): each test is CPU work alone, slower
// on a busy machine and never wrong there, so its ceiling is the work's, not the 5 s default.
vi.setConfig({ testTimeout: 60_000 });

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
const feedOf = (element: Element) => element.closest<HTMLElement>("[data-testid=chat-feed]");
/** A row's place among all the feed's rows (boxes or not): its top in the content. */
const rowTop = (element: HTMLElement) => {
  const feed = feedOf(element);
  return feed === null ? 0 : [...feed.querySelectorAll("[data-row-key]")].indexOf(element) * ROW_PX;
};
let scrolled = 0;
/** The animation frames the feed asked for, run by `settle`. */
const frames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;
const descriptors: Array<[object, string, PropertyDescriptor | undefined]> = [];
const stub = (target: object, name: string, descriptor: PropertyDescriptor) => {
  descriptors.push([target, name, Object.getOwnPropertyDescriptor(target, name)]);
  Object.defineProperty(target, name, { configurable: true, ...descriptor });
};
beforeAll(() => {
  globalThis.ResizeObserver = RowObserver as never;
  globalThis.IntersectionObserver ??= Quiet as never;
  globalThis.matchMedia ??= (() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as never;
  globalThis.CSS ??= { escape: (value: string) => value, supports: () => false } as never;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  stub(globalThis, "requestAnimationFrame", {
    writable: true,
    value: (callback: FrameRequestCallback) => {
      const id = nextFrame++;
      frames.set(id, callback);
      return id;
    },
  });
  stub(globalThis, "cancelAnimationFrame", { writable: true, value: (id: number) => void frames.delete(id) });
  // Rows' offsets in the scroller (the feed's content root is their offset parent; a box adds nothing).
  stub(HTMLElement.prototype, "offsetTop", {
    get(this: HTMLElement) {
      return this.hasAttribute("data-row-key") ? rowTop(this) : 0;
    },
  });
  stub(HTMLElement.prototype, "offsetParent", {
    get(this: HTMLElement) {
      return this.hasAttribute("data-row-key") ? feedOf(this) : null;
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
  stub(HTMLElement.prototype, "scrollTop", {
    get(this: HTMLElement) {
      return this.dataset.testid === "chat-feed" ? scrolled : 0;
    },
    set(this: HTMLElement, value: number) {
      if (this.dataset.testid === "chat-feed") scrolled = Math.max(0, Math.min(value, this.scrollHeight - VIEW_PX));
    },
  });
  stub(HTMLElement.prototype, "scrollHeight", {
    get(this: HTMLElement) {
      return this.dataset.testid === "chat-feed" ? this.querySelectorAll("[data-row-key]").length * ROW_PX : 0;
    },
  });
  // The feed's own follow of the bottom (scrollTo) lands, as in a browser.
  stub(Element.prototype, "scrollTo", {
    value(this: HTMLElement, options?: ScrollToOptions) {
      if (typeof options?.top === "number") this.scrollTop = options.top;
    },
  });
  stub(Element.prototype, "getBoundingClientRect", {
    value(this: HTMLElement) {
      const top = this.hasAttribute("data-row-key") ? rowTop(this) - scrolled : 0;
      return { top, bottom: top + (this.hasAttribute("data-row-key") ? ROW_PX : 0), left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON() {} };
    },
  });
});
afterAll(() => {
  for (const [target, name, descriptor] of descriptors.reverse()) {
    if (descriptor) Object.defineProperty(target, name, descriptor);
    else delete (target as Record<string, unknown>)[name];
  }
});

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

/** What the feed shows: its drawn rows, which of them have content, its spacers and where it is scrolled. */
const shape = (root: Element) =>
  `${scrolled}|${[...root.querySelectorAll<HTMLElement>("[data-row-key]")].map((row) => `${row.dataset.rowKey}${row.hasAttribute("data-row-empty") ? "-" : "+"}`).join(",")}|${root.querySelectorAll(`[${SPACER_ATTR}]`).length}`;

/**
 * Lets the window settle: measures every row with content and runs the frames it asked for, until a
 * round asks for no frame and changes nothing on screen. One that never gets there fails by name.
 */
async function settle(root: Element) {
  for (let round = 0; round < 12; round += 1) {
    const before = shape(root);
    await act(async () => {
      for (const observer of observers) {
        const rows = [...observer.observed].filter((row) => row.hasAttribute("data-row-key") && !row.hasAttribute("data-row-empty"));
        if (rows.length > 0) observer.callback(rows.map((target) => ({ target, borderBoxSize: [{ blockSize: ROW_PX }] })));
      }
      const due = [...frames];
      frames.clear();
      for (const [, callback] of due) callback(performance.now());
    });
    if (frames.size === 0 && shape(root) === before) return;
  }
  throw new Error(`the feed never settled: still asking for ${frames.size} frame(s) after 12 rounds`);
}

// Rows that never join (a day's time each): boxes form among the far ones.
const caption = (index: number): BotFeedRow => ({ kind: "caption", key: `caption:${index}`, text: `Row ${index}` });

async function mount(rows: ReadonlyArray<BotFeedRow>) {
  scrolled = 0;
  const element = document.createElement("div");
  document.body.append(element);
  const root = createRoot(element);
  await act(async () =>
    root.render(createElement(Feed, { actions: { onEditDraft: () => {}, onRetryRun: () => {}, chatScope: `env|${rows.length}` }, bot: { name: "Chief", shape: "squircle", color: null }, bottomInset: 0, controller: { ...controller, rows } as never, empty: null, environmentId: "env" as never })),
  );
  await settle(element);
  const feed = element.querySelector<HTMLElement>("[data-testid=chat-feed]")!;
  const line = () => feed.querySelector<HTMLElement>(`[data-row-key="${UNREAD_KEY}"]`)!;
  const scrollTo = async (top: number) => {
    feed.scrollTop = top;
    await act(async () => feed.dispatchEvent(new Event("scroll")));
    await settle(element);
  };
  return { feed, line, scrollTo, unmount: () => act(async () => root.unmount()) };
}

/**
 * The far-line chat: enough rows that the line sits in neither the window nor the always-drawn
 * head and tail, with a box of rows on each side of it (the test checks both spacers). Every row
 * is drawn once to be measured, so the count is the test's cost: 48 rows form no spacer, 60 do,
 * and 120 is twice that (it was 300, about 1.5 times the work, for the same checks).
 */
const FAR_ROWS = 120;
const LINE_AT = Math.round(FAR_ROWS / 3);

describe("the New line", () => {
  it("is a quiet separator: its word, a name for screen readers, nothing to focus", () => {
    const html = renderToStaticMarkup(createElement(UnreadLine));
    expect(html).toContain(">New<");
    expect(html).toContain('role="separator"');
    expect(html).toContain('aria-label="New messages"');
    expect(html).not.toContain("tabindex");
    expect(html).not.toContain("data-message-row");
    expect(html).not.toMatch(/<(button|a|input)\b/);
  });

  it("is a row of the windowed feed: in order, and it keeps its content however far up (the chat opens at it)", async () => {
    const rows = Array.from({ length: FAR_ROWS }, (_, index) => caption(index));
    const withLine = [...rows.slice(0, LINE_AT), UNREAD_ROW, ...rows.slice(LINE_AT)];
    const feed = await mount(withLine);
    await feed.scrollTo(withLine.length * ROW_PX - VIEW_PX);
    // Far rows: each box of them drawn as one spacer (no element per row); the rows drawn keep their order.
    const drawn = [...feed.feed.querySelectorAll<HTMLElement>("[data-row-key]")].map((row) => row.dataset.rowKey!);
    expect(feed.feed.querySelectorAll(`[${SPACER_ATTR}]`).length).toBeGreaterThan(0);
    expect(drawn.length).toBeLessThan(withLine.length);
    expect(drawn).toEqual(withLine.map((row) => row.key).filter((key) => drawn.includes(key)));
    // The line, far up, is drawn with its content, never inside a spacer.
    expect(feed.line().hasAttribute("data-row-empty")).toBe(false);
    expect(feed.line().closest(`[${SPACER_ATTR}]`)).toBeNull();
    // Far from the view: older rows drawn as a spacer above it, and newer ones as a spacer below it.
    const spacers = [...feed.feed.querySelectorAll(`[${SPACER_ATTR}]`)];
    expect(spacers.some((spacer) => spacer.compareDocumentPosition(feed.line()) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(spacers.some((spacer) => spacer.compareDocumentPosition(feed.line()) & Node.DOCUMENT_POSITION_PRECEDING)).toBe(true);
    expect(feed.line().dataset.row).toBe("unread");
    expect(feed.line().querySelector("[data-testid=unread-line]")).not.toBeNull();
    // Scrolled to: it is where it was.
    await feed.scrollTo((LINE_AT - 2) * ROW_PX);
    expect(feed.line().querySelector("[data-testid=unread-line]")).not.toBeNull();
    await feed.unmount();
  });

  it("is passed by the arrow keys: from the message under it, ↑ goes to the one above it", () => {
    // The feed's rows as Feed draws them: each message a `[data-message-row]` in its row wrapper; the line between.
    const feed = document.createElement("div");
    feed.innerHTML = ["user:1", UNREAD_KEY, "user:2"]
      .map((key) => (key === UNREAD_KEY ? `<div data-row-key="${key}">${renderToStaticMarkup(createElement(UnreadLine))}</div>` : `<div data-row-key="${key}"><div data-message-row tabindex="-1">${key}</div></div>`))
      .join("");
    document.body.append(feed);
    const below = feed.querySelector<HTMLElement>('[data-row-key="user:2"] [data-message-row]')!;
    below.focus();
    expect(roveMessages({ key: "ArrowUp", target: below, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault() {} }, feed)).toBe(true);
    expect(document.activeElement?.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey).toBe("user:1");
    feed.remove();
  });

  it("opens the view at the line when it is above the fold, and at the bottom when it is in view there", async () => {
    const rows = Array.from({ length: 60 }, (_, index) => caption(index));
    const far = await mount([...rows.slice(0, 20), UNREAD_ROW, ...rows.slice(20)]);
    // The line's top (row 20) where the first row sits at the top: the view is away from the bottom.
    expect(far.feed.scrollTop).toBe(20 * ROW_PX);
    await far.unmount();
    const near = await mount([...rows.slice(0, 58), UNREAD_ROW, ...rows.slice(58)]);
    expect(near.feed.scrollTop).toBe(61 * ROW_PX - VIEW_PX);
    await near.unmount();
  });

  it("waits for the line to be placed: one that comes after the chat's first live commit is opened at, once", async () => {
    // The server's mark can be read after the chat is live (the shell still catching up): the rows have no line yet.
    const rows = Array.from({ length: 60 }, (_, index) => caption(index));
    const withLine = [...rows.slice(0, 20), UNREAD_ROW, ...rows.slice(20)];
    scrolled = 0;
    const element = document.createElement("div");
    document.body.append(element);
    const root = createRoot(element);
    const render = (shown: ReadonlyArray<BotFeedRow>, lineSettled: boolean) =>
      act(async () =>
        root.render(createElement(Feed, { actions: { onEditDraft: () => {}, onRetryRun: () => {}, chatScope: "env|late" }, bot: { name: "Chief", shape: "squircle", color: null }, bottomInset: 0, controller: { ...controller, rows } as never, empty: null, environmentId: "env" as never, rows: shown, lineSettled })),
      );
    await render(rows, false);
    await settle(element);
    const feed = element.querySelector<HTMLElement>("[data-testid=chat-feed]")!;
    expect(feed.scrollTop).toBe(rows.length * ROW_PX - VIEW_PX);
    await render(withLine, true);
    await settle(element);
    expect(feed.scrollTop).toBe(20 * ROW_PX);
    // Once per open: the same rows again leave the view where the reader is.
    feed.scrollTop = 30 * ROW_PX;
    await act(async () => feed.dispatchEvent(new Event("scroll")));
    await render(withLine, true);
    await settle(element);
    expect(feed.scrollTop).toBe(30 * ROW_PX);
    await act(async () => root.unmount());
  });
});
