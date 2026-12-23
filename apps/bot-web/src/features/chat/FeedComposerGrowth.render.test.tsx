// @vitest-environment jsdom
/**
 * The composer growing under your own typing (ComposerHandle.fieldGrowth) keeps you at the newest
 * row when you were there, and leaves you where you were when you had scrolled up (a 3 or
 * 4 line message grew the feed's padding by 96 to 120 px and the view stayed, so the newest reply's
 * end, or a card's buttons, sat under the composer).
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const { Feed } = await import("./Feed");

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
globalThis.IntersectionObserver ??= Observer as never;
globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
Element.prototype.scrollTo ??= function scrollTo() {};
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const assistant = (id: string, text: string): BotFeedRow => ({
  kind: "assistant",
  key: `assistant:${id}`,
  itemId: id,
  runId: "r1",
  text,
  streaming: false,
  attachments: [],
  header: null,
  continues: true,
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
  rows: [assistant("a1", "First reply."), assistant("a2", "The newest reply, whose last lines must stay in view.")],
};

/** The rows' own height and the view's, in px; the scroller's padding is the composer's room (bottomInset). */
const ROWS_PX = 1000;
const VIEW_PX = 400;

const mount = async (settledChat: boolean) => {
  let clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let inset = 100;
  const render = (bottomInset: number, fieldGrowth: number) => {
    inset = bottomInset;
    return act(async () => root.render(createElement(Feed, { actions: { onEditDraft: () => {}, onRetryRun: () => {} }, bot: { name: "Pip", shape: "squircle", color: null }, bottomInset, fieldGrowth, controller: controller as never, empty: null, environmentId: "env" as never })));
  };
  await render(100, 0);
  const feed = host.querySelector<HTMLElement>("[data-testid=chat-feed]")!;
  // jsdom lays nothing out: the scroller's geometry, as a browser has it (the padding grows scrollHeight).
  let top = 0;
  const max = () => ROWS_PX + inset - VIEW_PX;
  Object.defineProperty(feed, "scrollHeight", { configurable: true, get: () => ROWS_PX + inset });
  Object.defineProperty(feed, "clientHeight", { configurable: true, get: () => VIEW_PX });
  Object.defineProperty(feed, "scrollTop", { configurable: true, get: () => top, set: (value: number) => void (top = Math.max(0, Math.min(value, max()))) });
  feed.scrollTo = ((options: ScrollToOptions) => void (top = Math.max(0, Math.min(options.top ?? top, max())))) as never;
  const scrollTo = async (value: number) => {
    top = value;
    await act(async () => void feed.dispatchEvent(new Event("scroll")));
  };
  if (settledChat) clock = 10_000;
  return { feed, render, scrollTo, max, unmount: () => act(async () => root.unmount()) };
};

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("Feed: the composer's own lines", () => {
  for (const settledChat of [true, false]) {
    it(`keep you at the newest row when you were there (${settledChat ? "a settled chat" : "just opened"})`, async () => {
      const { feed, render, scrollTo, max, unmount } = await mount(settledChat);
      await scrollTo(max());
      expect(feed.scrollTop).toBe(700);
      // Three more lines typed: the composer is 96 px taller, all of it the field's own growth.
      await render(196, 96);
      expect(feed.scrollTop).toBe(max());
      expect(feed.scrollTop).toBe(796);
      // A fourth (24 px more), then deleted again: still at the bottom (the browser clamps a shrink).
      await render(220, 120);
      expect(feed.scrollTop).toBe(820);
      await render(196, 96);
      feed.scrollTop = feed.scrollTop;
      expect(feed.scrollTop).toBe(max());
      await unmount();
    });
  }

  it("never move you when you had scrolled up", async () => {
    const { feed, render, scrollTo, unmount } = await mount(true);
    await scrollTo(300);
    await render(196, 96);
    expect(feed.scrollTop).toBe(300);
    await render(220, 120);
    expect(feed.scrollTop).toBe(300);
    await unmount();
  });

  it("add no motion: a glide under way (a card docking, a reply streaming) carries on untouched", async () => {
    const { feed, render, scrollTo, max, unmount } = await mount(true);
    const real = window.getComputedStyle.bind(window);
    // jsdom reads no calc(): the scroller's bottom padding as a browser computes it.
    vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
      const style = real(element, pseudo);
      if (element !== feed) return style;
      return new Proxy(style, { get: (target, key) => (key === "paddingBottom" ? `${feed.scrollHeight - ROWS_PX}px` : typeof Reflect.get(target, key) === "function" ? (Reflect.get(target, key) as () => unknown).bind(target) : Reflect.get(target, key)) });
    });
    const glides: Array<{ readonly cancel: ReturnType<typeof vi.fn> }> = [];
    const animate = vi.fn(() => {
      const glide = { playState: "running", pending: true, cancel: vi.fn() };
      glides.push(glide);
      return glide;
    });
    Object.defineProperty(Element.prototype, "animate", { configurable: true, writable: true, value: animate });
    try {
      await scrollTo(max());
      await render(180, 0);
      expect(animate).toHaveBeenCalledTimes(1);
      await render(204, 24);
      expect(feed.scrollTop).toBe(max());
      expect(animate).toHaveBeenCalledTimes(1);
      expect(glides[0]!.cancel).not.toHaveBeenCalled();
      // Control: another card docking takes the running glide over (the spies see it).
      await render(254, 24);
      expect(glides[0]!.cancel).toHaveBeenCalledTimes(1);
      expect(animate).toHaveBeenCalledTimes(2);
    } finally {
      delete (Element.prototype as { animate?: unknown }).animate;
      await unmount();
    }
  });

  it("control: a card docking (growth that is not the field's) still keeps you at the bottom", async () => {
    const { feed, render, scrollTo, max, unmount } = await mount(true);
    await scrollTo(max());
    await render(180, 0);
    expect(feed.scrollTop).toBe(max());
    await unmount();
  });
});

describe("Feed: the jump pill over a tall composer", () => {
  it("sits above the composer but never above the feed's own top (a tall card docked on a short screen, a large text size)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { feed, render, scrollTo, unmount } = await mount(true);
      await render(360, 0);
      await scrollTo(100);
      await act(async () => void vi.advanceTimersByTime(500));
      const pill = feed.parentElement!.querySelector<HTMLElement>("[data-testid=jump-to-latest]")?.parentElement?.parentElement ?? null;
      expect(pill).not.toBeNull();
      const bottom = pill!.getAttribute("style") ?? "";
      // Above the composer's room, capped at the feed's height less the pill's own room.
      expect(bottom).toContain("calc(372px + var(--safe-bottom, 0px))");
      expect(bottom).toContain("calc(100% - var(--jump-room))");
      expect(bottom).toMatch(/bottom: min\(/u);
      expect(pill!.className).toContain("[--jump-room:3.25rem]");
      // A finger past a phone's width: the 44px pill starts where the header's name stops taking taps.
      expect(pill!.className).toContain("finger:[--jump-room:3.75rem]");
      await unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("steps aside while a docked card leaves it no room, and comes back when the card is gone or the view grows", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const watching = new Set<{ readonly element: Element; readonly callback: ResizeObserverCallback }>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(readonly callback: ResizeObserverCallback) {}
      observe(element: Element) {
        watching.add({ element, callback: this.callback });
      }
      unobserve() {}
      disconnect() {
        for (const entry of watching) if (entry.callback === this.callback) watching.delete(entry);
      }
    });
    const resize = (element: Element) => act(async () => [...watching].filter((entry) => entry.element === element).forEach((entry) => entry.callback([{ target: element } as unknown as ResizeObserverEntry], {} as ResizeObserver)));
    const card = document.createElement("div");
    card.setAttribute("data-composer-box", "");
    let reached = false;
    document.elementsFromPoint = () => (reached ? [card] : []);
    try {
      const { feed, render, scrollTo, unmount } = await mount(true);
      await scrollTo(100);
      await act(async () => void vi.advanceTimersByTime(500));
      const aside = () => feed.parentElement!.querySelector("[data-testid=jump-to-latest]")!.closest("[data-aside]") !== null;
      expect(aside()).toBe(false);
      // No scroll in any of these: the composer's height, then the view's, is all that changes.
      reached = true;
      await render(360, 0);
      expect(aside()).toBe(true);
      reached = false;
      await render(100, 0);
      expect(aside()).toBe(false);
      reached = true;
      // The box around the scroller: the scroller itself can't get shorter than its padding.
      await resize(feed.parentElement!);
      expect(aside()).toBe(true);
      await unmount();
    } finally {
      delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
