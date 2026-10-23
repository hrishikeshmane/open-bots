// @vitest-environment jsdom
/**
 * The Chats list's rows (QA v0.2 design note): on touch, a long press on a side chat's row opens
 * the same menu as its ⋯ button (Rename, Archive, Delete) after the shared hold, and the lift that
 * ends it doesn't open the chat; a tap still opens it, the mouse never holds, and the home chat
 * (no menu) has no hold.
 */
import type { BotChat } from "@open-bots/bot-kit/bots";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../connection/client", () => ({ t3: { routines: { listAtom: () => null } } }));
vi.mock("../../connection/control", () => ({ useIsPhoneCredential: () => false }));
vi.mock("../../lib/bots", () => ({ archiveBotChat: async () => ({ ok: true }), canTidyUp: () => false, deleteBotChat: async () => ({ ok: true }), renameBotChat: async () => ({ ok: true }), startBotChat: async () => ({ ok: true }), tidyUpChat: async () => ({ ok: true }), useBotChats: () => null }));
vi.mock("../../connection/hooks", () => ({ useServerInfo: () => null }));
vi.mock("../connection/launcher", () => ({ launcherInfo: () => null, useLauncher: () => ({ state: "none" }) }));
vi.mock("../chat/FreshStart", () => ({ useFreshStart: () => ({ open: null, dialog: null }) }));
vi.mock("../../lib/presence", () => ({ botChatOfPath: () => null }));
vi.mock("./useSelectedBot", () => ({ useSelectedBot: () => ({ status: "loading" }) }));

const { ChatRow } = await import("./ChatsSection");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;

const chat = (overrides: Partial<BotChat> = {}): BotChat =>
  ({ threadId: "t-side", title: "Lisbon offsite", home: false, archived: false, routineId: null, activityAt: "2026-10-17T09:00:00.000Z", thread: {} as never, ...overrides }) as BotChat;
const actions = { onRename: async () => null, onArchive: async () => null, onDelete: () => {} };

let root: Root | null = null;
let host: HTMLDivElement;
let opened = 0;
beforeEach(() => {
  vi.useFakeTimers();
  opened = 0;
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.useRealTimers();
});

function render(props: Partial<Parameters<typeof ChatRow>[0]> = {}) {
  root = createRoot(host);
  act(() => root!.render(createElement(ChatRow, { chat: chat(), current: false, nowMs: Date.parse("2026-10-17T10:00:00.000Z"), onOpen: () => (opened += 1), actions, ...props })));
}

/** A pointer event as React reads it (jsdom has no PointerEvent constructor everywhere). */
function pointer(target: Element, type: string, pointerType: "touch" | "mouse" | "pen") {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10 });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  act(() => void target.dispatchEvent(event));
}

const row = () => host.querySelector('[data-testid="chat-open"]')!;
const menuShows = () => document.querySelector('[data-testid="chat-rename"]') !== null && document.querySelector('[data-testid="chat-archive"]') !== null && document.querySelector('[data-testid="chat-delete"]') !== null;

describe("a long press in the Chats list", () => {
  it("opens the row's menu after the hold, on touch, and the lift opens nothing", () => {
    render();
    pointer(row(), "pointerdown", "touch");
    act(() => void vi.advanceTimersByTime(479));
    expect(menuShows()).toBe(false);
    act(() => void vi.advanceTimersByTime(50));
    expect(menuShows()).toBe(true);
    pointer(row(), "pointerup", "touch");
    // The lift's touchend is cancelled (no mouse events follow it), and the compatibility mouse
    // events a browser sends anyway never reach the menu's dismissal: it stays open.
    const touchEnd = new Event("touchend", { bubbles: true, cancelable: true });
    act(() => void row().dispatchEvent(touchEnd));
    expect(touchEnd.defaultPrevented).toBe(true);
    for (const type of ["mousedown", "mouseup", "click"]) act(() => void row().dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true })));
    act(() => void vi.advanceTimersByTime(100));
    expect(opened).toBe(0);
    expect(menuShows()).toBe(true);
  });

  it("holds inside a sheet that takes the pointer (Base UI's drawer swipes from any touch), and a finger that moves ends it", () => {
    render();
    pointer(row(), "pointerdown", "touch");
    // The drawer's pointer capture: the row only hears the pointer leave; the moves go to the sheet.
    pointer(row(), "pointerleave", "touch");
    act(() => void vi.advanceTimersByTime(520));
    expect(menuShows()).toBe(true);
    act(() => root?.unmount());
    root = null;
    render();
    pointer(row(), "pointerdown", "touch");
    const move = new MouseEvent("pointermove", { bubbles: true, clientX: 10, clientY: 30 });
    Object.defineProperty(move, "pointerType", { value: "touch" });
    act(() => void document.body.dispatchEvent(move));
    act(() => void vi.advanceTimersByTime(1_000));
    expect(menuShows()).toBe(false);
  });

  it("ends the hold when a scroll takes the finger (pointercancel), and a pen holds like a finger", () => {
    render();
    pointer(row(), "pointerdown", "touch");
    act(() => void vi.advanceTimersByTime(200));
    // The list scrolls under the finger: the browser cancels the pointer (on the page, wherever it is now).
    const cancel = new MouseEvent("pointercancel", { bubbles: true });
    Object.defineProperty(cancel, "pointerType", { value: "touch" });
    act(() => void document.body.dispatchEvent(cancel));
    act(() => void vi.advanceTimersByTime(1_000));
    expect(menuShows()).toBe(false);
    pointer(row(), "pointerdown", "pen");
    act(() => void vi.advanceTimersByTime(520));
    expect(menuShows()).toBe(true);
  });

  it("leaves a tap a tap, and the mouse its click", () => {
    render();
    pointer(row(), "pointerdown", "touch");
    act(() => void vi.advanceTimersByTime(200));
    pointer(row(), "pointerup", "touch");
    act(() => void vi.advanceTimersByTime(1_000));
    act(() => void row().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    expect(menuShows()).toBe(false);
    expect(opened).toBe(1);
    pointer(row(), "pointerdown", "mouse");
    act(() => void vi.advanceTimersByTime(1_000));
    expect(menuShows()).toBe(false);
  });

  it("holds nothing on a row without a menu (the home chat)", () => {
    render({ chat: chat({ home: true, title: "Home chat" }), actions: null });
    pointer(row(), "pointerdown", "touch");
    act(() => void vi.advanceTimersByTime(1_000));
    expect(document.querySelector('[data-testid="chat-rename"]')).toBeNull();
  });
});

describe("an earlier home chat (Start fresh)", () => {
  it("keeps Rename and Archive but never offers Delete", () => {
    render({ chat: chat({ earlier: true, title: "Before 21 Oct" }) });
    pointer(row(), "pointerdown", "touch");
    act(() => void vi.advanceTimersByTime(520));
    expect(document.querySelector('[data-testid="chat-rename"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="chat-archive"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="chat-delete"]')).toBeNull();
    expect(document.querySelector('[data-testid="chat-delete-computer"]')).toBeNull();
  });
});

describe("a channel's chat (QA M2 P2-1)", () => {
  it("names a Telegram chat Telegram, with Telegram's mark and its own Start fresh", () => {
    render({ chat: chat({ channel: "telegram", title: "Telegram" }) });
    expect(host.textContent).toContain("Telegram · ");
    expect(host.textContent).not.toContain("Slack");
    expect(host.querySelector('[data-surface="telegram"]')).not.toBeNull();
    pointer(row(), "pointerdown", "touch");
    act(() => void vi.advanceTimersByTime(520));
    expect(document.querySelector('[data-testid="chat-start-fresh-telegram"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="chat-start-fresh-slack"]')).toBeNull();
  });

  it("still names a Slack chat Slack", () => {
    render({ chat: chat({ channel: "slack", title: "Slack" }) });
    expect(host.textContent).toContain("Slack · ");
    expect(host.querySelector('[data-surface="slack"]')).not.toBeNull();
  });
});
