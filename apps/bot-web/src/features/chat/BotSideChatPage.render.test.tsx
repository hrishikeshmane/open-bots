// @vitest-environment jsdom
/**
 * A side chat's address (QA Q-11): a chat the Bot doesn't have says so as soon as the app knows,
 * that is once the lists are loaded and the archive read it asks for as soon as it can't find the
 * chat has answered without it, with no timer on top; a chat that is merely still loading never says "isn't one of", and a
 * chat that shows up in that read opens. A chat the page showed keeps its long grace.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Chat = { readonly threadId: string; readonly title: string; readonly archived: boolean; readonly routineId: null; readonly handoffId: null; readonly channel: null };
const chat = (threadId: string, archived = false): Chat => ({ threadId, title: "Plans", archived, routineId: null, handoffId: null, channel: null });

let loaded = false;
let active: ReadonlyArray<Chat> = [];
let archived: ReadonlyArray<Chat> = [];
/** The pending answers of the archive reads the page asked for (readBotChatArchive's `onRead`). */
let reads: Array<() => void> = [];
const refreshes = vi.fn();

vi.mock("../../lib/bots", () => ({
  useBotRecord: () => ({ record: { slug: "beta" } }),
  useBotChats: () => ({ environmentId: "env", home: null, chats: active, archived, links: [], loaded }),
  refreshBotChatArchive: (...args: Array<unknown>) => refreshes(...args),
  readBotChatArchive: (_environmentId: string, onRead: () => void) => {
    let live = true;
    reads.push(() => {
      if (live) onRead();
    });
    return () => {
      live = false;
    };
  },
}));
vi.mock("./useBot", () => ({
  useBotBySlug: () => ({
    status: "ready",
    bot: { environmentId: "env", project: { id: "p" }, homeThread: { id: "home" }, identity: { name: "Beta", isBot: true, slug: "beta" } },
  }),
  useThreadIdentity: () => ({ found: null, isBot: false, slug: null }),
}));
vi.mock("./ChatView", () => ({ ChatView: (props: { readonly threadId: string }) => createElement("div", { "data-testid": "chat-view", "data-thread": props.threadId }) }));
vi.mock("../../lib/rooms", () => ({ useRooms: () => ({ rooms: [] }) }));
vi.mock("../../app/shell/BackgroundChat", () => ({ useInBackground: () => false }));
vi.mock("../../app/shell/ShellContext", () => ({ useShell: () => ({ mode: "desktop" }) }));
vi.mock("../../app/shell/PageHeader", () => ({
  PageHeader: () => null,
  PageBody: (props: { readonly children?: unknown }) => createElement("div", null, props.children as never),
}));
vi.mock("../connection/health", () => ({ useActiveServer: () => ({ health: { state: "online" } }) }));
vi.mock("../connection/ui", () => ({ CodeText: (props: { readonly text: string }) => props.text, launcherCli: () => ({ pairCommand: "openbots pair" }) }));
vi.mock("../details/useDetailsBot", () => ({ UNREADABLE_LINE: "unreadable" }));
vi.mock("../details/useSelectedBot", () => ({ RetryBotRead: () => null }));
vi.mock("@tanstack/react-router", () => ({
  Link: (props: { readonly children?: unknown; readonly to?: string }) => createElement("a", { href: props.to }, props.children as never),
  Navigate: () => null,
}));

const { BotSideChatPage } = await import("./BotChatPage");
const { SIDE_CHAT_GRACE_MS } = await import("./sideChatHold");

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  loaded = false;
  active = [];
  archived = [];
  reads = [];
  refreshes.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
});

const render = (threadId: string) => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(BotSideChatPage, { slug: "beta", threadId })));
};
const rerender = (threadId: string) => act(() => root!.render(createElement(BotSideChatPage, { slug: "beta", threadId })));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const testId = (id: string) => host!.querySelector(`[data-testid=${id}]`);
const missingText = () => testId("chat-missing")?.textContent ?? null;

describe("BotSideChatPage: a chat that isn't the Bot's (QA Q-11)", () => {
  it("says so as soon as the archive read it asked for has answered without it, with no timer on top", () => {
    loaded = true;
    render("thread-that-does-not-exist");
    // The lists miss it: one fresh read of the archive, and a quiet wait meanwhile.
    expect(reads).toHaveLength(1);
    expect(testId("chat-loading")).not.toBeNull();
    expect(missingText()).toBeNull();
    // The read answers without it: the page says so at once (0 ms on any clock).
    act(() => reads[0]!());
    expect(missingText()).toContain("This chat isn't one of Beta's. It may have been deleted.");
    expect(testId("chat-missing")?.querySelector("a")?.getAttribute("href")).toBe("/bots/$slug");
  });

  it("never says it while the lists are still loading, however long that takes (even once its read has answered)", () => {
    render("thread-that-does-not-exist");
    expect(reads).toHaveLength(1);
    act(() => reads[0]!());
    wait(SIDE_CHAT_GRACE_MS * 4);
    expect(missingText()).toBeNull();
    expect(testId("chat-loading")).not.toBeNull();
  });

  it("on a page opened at the address, asks the read at once, beside the lists' first reads: once both are in, it says so with no second read", () => {
    render("thread-that-does-not-exist");
    // Asked before the lists have loaded, not after them (one round trip fewer, QA Q-11).
    expect(reads).toHaveLength(1);
    act(() => reads[0]!());
    expect(missingText()).toBeNull();
    loaded = true;
    rerender("thread-that-does-not-exist");
    expect(reads).toHaveLength(1);
    expect(missingText()).toContain("isn't one of Beta's");
  });

  it("a read answered for another address doesn't count for this one", () => {
    loaded = true;
    render("t-one");
    act(() => reads[0]!());
    expect(missingText()).toContain("isn't one of Beta's");
    rerender("t-two");
    expect(missingText()).toBeNull();
    expect(reads).toHaveLength(2);
    act(() => reads[1]!());
    expect(missingText()).toContain("isn't one of Beta's");
  });

  it("waits for the read, not a clock: while it hasn't answered, the page keeps loading", () => {
    loaded = true;
    render("thread-that-does-not-exist");
    wait(SIDE_CHAT_GRACE_MS - 1);
    expect(missingText()).toBeNull();
    expect(testId("chat-loading")).not.toBeNull();
    // A read that never answers ends at the long grace, as a chat it showed does.
    wait(1);
    expect(missingText()).toContain("isn't one of Beta's");
  });

  it("opens the chat when that read brings it (just archived), and never flashes 'isn't one of'", () => {
    loaded = true;
    render("t-new");
    archived = [chat("t-new", true)];
    act(() => reads[0]!());
    rerender("t-new");
    expect(missingText()).toBeNull();
    expect(testId("chat-view")?.getAttribute("data-thread")).toBe("t-new");
  });

  it("a chat the page showed keeps it through the read and says it is missing only after the long grace", () => {
    loaded = true;
    active = [chat("t-shown")];
    render("t-shown");
    expect(testId("chat-view")).not.toBeNull();
    active = [];
    rerender("t-shown");
    act(() => reads[0]!());
    expect(testId("chat-view")).not.toBeNull();
    wait(SIDE_CHAT_GRACE_MS);
    expect(missingText()).toContain("isn't one of Beta's");
  });
});
