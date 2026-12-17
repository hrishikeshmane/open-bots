// @vitest-environment jsdom
/**
 * Streaming must re-render only the row that changed (review round 1, item 11: stable actions and
 * handlers; the deriver keeps unchanged rows identical).
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

const counts = { botRows: 0 };

vi.mock("@open-bots/bot-ui/chat/FeedRows", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@open-bots/bot-ui/chat/FeedRows")>();
  return {
    ...actual,
    // A reply row's body: rendered once per row render (1:1 replies have no BotRow gutter, calm-ui §1.4).
    AssistantBody: (props: ComponentProps<typeof actual.AssistantBody>) => {
      counts.botRows += 1;
      return createElement(actual.AssistantBody, props);
    },
  };
});

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  // A failure card's Sign in is a router link: a plain anchor here (no router is mounted).
  Link: ({ to, hash, search: _search, ...rest }: { to: string; hash?: string; search?: unknown; [key: string]: unknown }) => createElement("a", { ...rest, href: `${to}${hash ? `#${hash}` : ""}` }),
}));

const { Feed, ownSendKeys } = await import("./Feed");

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= Observer as never;
globalThis.IntersectionObserver ??= Observer as never;
Element.prototype.scrollTo ??= function scrollTo() {};
globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const assistant = (id: string, text: string, streaming = false): BotFeedRow => ({
  kind: "assistant",
  key: `assistant:${id}`,
  itemId: id,
  runId: "r1",
  text,
  streaming,
  attachments: [],
  header: null,
  continues: true,
});

describe("Feed rendering", () => {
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
  const bot = { name: "Chief of Staff", shape: "squircle", color: null };
  const actions = { onEditDraft: () => {}, onRetryRun: () => {} };
  const mount = () => {
    const element = document.createElement("div");
    document.body.append(element);
    const root = createRoot(element);
    const render = (rows: ReadonlyArray<BotFeedRow>) =>
      act(async () => root.render(createElement(Feed, { actions, bot, bottomInset: 100, controller: { ...controller, rows } as never, empty: null, environmentId: "env" as never })));
    return { render, unmount: () => act(async () => root.unmount()) };
  };

  it("offers Try again on the newest failure since your last message only (b-02)", async () => {
    const user = (key: string): BotFeedRow => ({ kind: "user", key, messageId: key, text: "/fail", attachments: [], at: "2026-10-16T20:59:50.000Z", steered: false, attribution: null, sender: null, local: null, error: null });
    const failure = (id: string): BotFeedRow => ({
      kind: "error",
      key: `error:${id}`,
      runId: id,
      title: "Something went wrong",
      message: "Trying again usually works.",
      failureClass: "provider_error",
      resetAt: null,
      canRetry: true,
      details: null,
      action: "retry",
      model: null,
      header: null,
      continues: true,
    });
    const retries = () => [...document.querySelectorAll("[data-testid=error-retry]")].map((button) => button.closest("[data-row-key]")?.getAttribute("data-row-key"));
    const feed = mount();
    const first = [user("u1"), failure("e1")];
    await feed.render(first);
    expect(retries()).toEqual(["error:e1"]);
    // Try again sent the message again and it failed again: the first card is settled.
    await feed.render([...first, user("u2"), failure("e2")]);
    expect(retries()).toEqual(["error:e2"]);
    // A new message after the newest failure: no card offers to resend it.
    await feed.render([...first, user("u2"), failure("e2"), user("u3")]);
    expect(retries()).toEqual([]);
    await feed.unmount();
    document.body.innerHTML = "";
  });

  it("keeps an old sign-in card as history once a later run answered: no Try again, no Sign in", async () => {
    const user: BotFeedRow = { kind: "user", key: "u1", messageId: "u1", text: "What's on today?", attachments: [], at: "2026-10-16T20:59:50.000Z", steered: false, attribution: null, sender: null, local: null, error: null };
    const refused: BotFeedRow = { kind: "error", key: "error:run-1", runId: "run-1", title: "Sign in again", message: "Sign in to Claude again, then try again.", failureClass: "provider_error", resetAt: null, canRetry: true, details: null, action: "sign-in", model: null, header: null, continues: true };
    const buttons = () => [...document.querySelectorAll("[data-testid=error-retry], [data-testid=error-sign-in]")].map((button) => button.getAttribute("data-testid"));
    const feed = mount();
    await feed.render([user, refused]);
    expect(buttons()).toEqual(["error-retry", "error-sign-in"]);
    // Signed in again and a routine's next run (no message of the person's) answered after it.
    await feed.render([user, refused, { kind: "chip", key: "chip:routine", icon: "routine", text: "Inbox check", strong: null, detail: null, tone: "default", more: null }, { kind: "assistant", key: "assistant:a2", itemId: "a2", runId: "run-2", text: "Nothing new today.", streaming: false, attachments: [], header: null, continues: true }]);
    expect(buttons()).toEqual([]);
    expect(document.querySelector("[data-testid=error-card]")?.textContent).toContain("Sign in to Claude again");
    await feed.unmount();
    document.body.innerHTML = "";
  });

  it("tells Try again which failed run it is on, so a routine's run is tried again as the routine", async () => {
    const asked: Array<unknown> = [];
    const seen = { ...actions, onRetryRun: (...args: Array<unknown>) => void asked.push(args) };
    const element = document.createElement("div");
    document.body.append(element);
    const root = createRoot(element);
    const rows: ReadonlyArray<BotFeedRow> = [
      { kind: "user", key: "u1", messageId: "u1", text: "What's on today?", attachments: [], at: "2026-10-16T20:59:50.000Z", steered: false, attribution: null, sender: null, local: null, error: null },
      { kind: "error", key: "error:run-routine", runId: "run-routine", title: "Something went wrong", message: "Trying again usually works.", failureClass: "provider_error", resetAt: null, canRetry: true, details: null, action: "retry", model: null, header: null, continues: true },
    ];
    await act(async () => root.render(createElement(Feed, { actions: seen, bot, bottomInset: 100, controller: { ...controller, rows } as never, empty: null, environmentId: "env" as never })));
    await act(async () => (document.querySelector("[data-testid=error-retry]") as HTMLButtonElement).click());
    expect(asked).toEqual([["run-routine"]]);
    await act(async () => root.unmount());
    document.body.innerHTML = "";
  });

  it("re-renders only the streaming row on an update", async () => {
    // Under reduced motion a streamed reply shows each update as it comes; paced, its body renders
    // only on a pacing step (pacedReply), which this test's frames never reach.
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {} })) as never;
    const first = [assistant("a", "One."), assistant("b", "Two."), assistant("c", "Three.", true)];
    const feed = mount();
    counts.botRows = 0;
    await feed.render(first);
    expect(counts.botRows).toBe(3);

    counts.botRows = 0;
    // The next frame: rows a and b are the same objects, c grew.
    await feed.render([first[0]!, first[1]!, assistant("c", "Three. And four.", true)]);
    expect(counts.botRows).toBe(1);

    counts.botRows = 0;
    // A parent re-render with the same row objects renders no rows.
    const same = [first[0]!, first[1]!, first[2]!];
    await feed.render(same);
    counts.botRows = 0;
    await feed.render([...same]);
    expect(counts.botRows).toBe(0);
    await feed.unmount();
    window.matchMedia = matchMedia;
  });

  it("animates a live arrival without re-rendering another row, never on first render or a streamed frame", async () => {
    // jsdom has no WAAPI or CSS.escape: record the entrances rowMotion.ts starts.
    const animated: Array<string | null> = [];
    HTMLElement.prototype.animate = function animate(this: HTMLElement) {
      animated.push(this.getAttribute("data-row-key"));
      return {} as Animation;
    };
    globalThis.CSS ??= { escape: (value: string) => value, supports: () => false } as never;
    try {
      const first = [assistant("a", "One."), assistant("b", "Two.")];
      const feed = mount();
      await feed.render(first);
      expect(animated).toEqual([]);

      counts.botRows = 0;
      await feed.render([...first, assistant("c", "Three.")]);
      expect(animated).toEqual(["assistant:c"]);
      expect(counts.botRows).toBe(1);

      // It grows: same key, so no second entrance, and still one row renders.
      animated.length = 0;
      counts.botRows = 0;
      await feed.render([...first, assistant("c", "Three. And four.")]);
      expect(animated).toEqual([]);
      expect(counts.botRows).toBe(1);
      await feed.unmount();
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });
});

describe("the pending row while the computer can't be reached", () => {
  it("says so with no clock, even counting from your send; reached again, the clock comes back", async () => {
    const { withUnreachablePending } = await import("@open-bots/bot-kit/chat");
    const pending: BotFeedRow = { kind: "pending", key: "pending", runId: "r1", label: "Writing", startedAt: null, waitedMs: 0, expanded: false, stepCount: 0, progress: null };
    const element = document.createElement("div");
    document.body.append(element);
    const root = createRoot(element);
    const controller = {
      chat: { history: { hasMore: false, loading: false, error: null }, sync: { status: "live", error: null } },
      toggleRun: () => {},
      sentAt: Date.now() - 24_000,
      sentHere: new Set<string>(),
      fullFetch: new Map(),
      loadEarlier: async () => "noop",
    };
    const render = (rows: ReadonlyArray<BotFeedRow>) =>
      act(async () => root.render(createElement(Feed, { actions: { onEditDraft: () => {}, onRetryRun: () => {} }, bot: { name: "Pip", shape: "squircle", color: null }, bottomInset: 100, controller: { ...controller, rows } as never, empty: null, environmentId: "env" as never })));
    await render(withUnreachablePending([assistant("a", "Half a sen", true), pending]));
    const row = () => element.querySelector("[data-testid=pending-row]")!;
    expect(row().textContent).toContain("Can't reach your computer");
    expect(row().textContent).not.toContain("Writing");
    expect(row().querySelector("time")).toBeNull();
    await render([assistant("a", "Half a sen", true), pending]);
    expect(row().querySelector("time")?.textContent).toMatch(/^2\ds$/);
    await act(async () => root.unmount());
    element.remove();
  });
});

describe("the owner's own sends (QA pass 2, B7: the chat follows them down)", () => {
  const user = (key: string, extra: Partial<Extract<BotFeedRow, { kind: "user" }>> = {}): BotFeedRow => ({ kind: "user", key, messageId: key, text: "hi", attachments: [], at: "2026-10-16T20:59:50.000Z", steered: false, attribution: null, sender: null, local: null, error: null, ...extra });
  it("is a message still sending from here, or a steer this tab sent; never one typed elsewhere, a failed send or another agent's", () => {
    const rows = [
      user("user:sending", { local: "sending" }),
      user("user:steer-here", { steered: true }),
      user("user:steer-elsewhere", { steered: true }),
      user("user:echoed"),
      user("user:failed", { local: "failed" }),
      user("user:agent", { local: "sending", attribution: "Sent by another agent" }),
    ];
    expect([...ownSendKeys(rows, new Set(["user:steer-here", "user:echoed"]))].sort()).toEqual(["user:sending", "user:steer-here"]);
  });
});
