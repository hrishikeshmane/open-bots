// @vitest-environment jsdom
/**
 * A room's messages with the chat's actions (research 25 §6.5): a member's reply has the toolbar
 * with Reply (it quotes that line, naming it, so only its Bot wakes), your message shows a Reply's
 * quote at its top, and a phone shows no toolbar (the long-press sheet has the actions).
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { RoomLine } from "../../lib/rooms";
import { MessageActionsProvider, type MessageActions } from "./MessageRows";
import { RoomBotMessage, RoomOwnerMessage } from "./RoomMessages";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;

const line = (id: string, kind: RoomLine["kind"], text: string, author: RoomLine["author"]): RoomLine => ({ id, kind, author, createdAt: "2026-10-21T09:04:00.000Z", text, mentions: [], rootId: id, round: 1, parentId: null, handoff: null, event: null });
const face = { name: "Writer", shape: "circle" as const, color: "#2f9e8f", description: null };

describe("room messages", () => {
  let root: ReturnType<typeof createRoot> | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    document.body.innerHTML = "";
  });
  const render = (actions: MessageActions, children: Array<ReturnType<typeof createElement>>) => {
    const element = document.createElement("div");
    document.body.append(element);
    root = createRoot(element);
    act(() => root!.render(createElement(MessageActionsProvider, { value: actions, children })));
    return element;
  };
  const actions = (overrides: Partial<MessageActions> = {}): MessageActions => ({
    environmentId: "env",
    threadId: "room:crew",
    botName: "Crew",
    phone: false,
    canSend: false,
    quoteLabel: "Reply",
    onQuote: vi.fn(),
    onSendAgain: () => undefined,
    onEdit: () => undefined,
    onOpenQuote: vi.fn(() => true),
    ...overrides,
  });

  it("a member's reply has the toolbar with Reply, which quotes that line by its id", () => {
    const onQuote = vi.fn();
    const element = render(actions({ onQuote }), [createElement(RoomBotMessage, { key: "a", line: line("rm_1", "reply", "Draft: launch Friday.", { kind: "bot", slug: "writer" }), text: "Draft: launch Friday.", face, continued: false, phone: false })]);
    const reply = element.querySelector<HTMLButtonElement>("[data-testid=room-reply] [data-testid=message-quote]");
    expect(reply?.getAttribute("aria-label")).toBe("Reply");
    act(() => reply!.click());
    expect(onQuote).toHaveBeenCalledWith({ text: "Draft: launch Friday.", author: "Writer", rowKey: "rm_1" });
    expect(element.querySelector("[data-row-key=rm_1] [data-author=writer]")).not.toBeNull();
  });

  it("your message shows a Reply's quote at its top, and the text without it", () => {
    const element = render(actions(), [createElement(RoomOwnerMessage, { key: "b", line: line("rm_2", "owner", "> Draft: launch Friday.\n\nShorter, please.", { kind: "owner" }), phone: false })]);
    expect(element.querySelector("[data-testid=room-owner] [data-testid=bubble-quote]")?.textContent).toContain("Draft: launch Friday.");
    expect(element.querySelector("[data-testid=room-owner]")?.textContent).toContain("Shorter, please.");
    expect(element.querySelector("[data-testid=room-owner] [data-testid=message-toolbar]")).not.toBeNull();
  });

  it("a phone shows no toolbar (the long-press sheet has the actions)", () => {
    const element = render(actions({ phone: true }), [createElement(RoomBotMessage, { key: "c", line: line("rm_3", "reply", "Hi.", { kind: "bot", slug: "writer" }), text: "Hi.", face, continued: false, phone: true })]);
    expect(element.querySelector("[data-testid=message-toolbar]")).toBeNull();
  });

  it("labels the first message of a Bot's run with its name above the bubble, with no face; the next has none", () => {
    const element = render(actions(), [
      createElement(RoomBotMessage, { key: "d", line: line("rm_4", "reply", "Recap is done.", { kind: "bot", slug: "writer" }), text: "Recap is done.", face, continued: false, phone: false }),
      createElement(RoomBotMessage, { key: "e", line: line("rm_5", "reply", "Owners are tagged.", { kind: "bot", slug: "writer" }), text: "Owners are tagged.", face, continued: true, phone: false }),
    ]);
    const [first, next] = [...element.querySelectorAll("[data-testid=room-reply]")];
    expect(first?.querySelector("[data-testid=bot-row-name]")?.textContent).toBe("Writer");
    expect(first?.firstElementChild?.getAttribute("data-testid")).toBe("bot-row-name");
    expect(next?.querySelector("[data-testid=bot-row-name]")).toBeNull();
    // A face is BotAvatar's 40×40 drawing; the toolbar's icons are lucide's 24×24.
    expect(element.querySelector("[data-testid=room-reply] svg[viewBox='0 0 40 40']")).toBeNull();
  });

  it("labels a phone's message the same way, with no face either", () => {
    const element = render(actions({ phone: true }), [createElement(RoomBotMessage, { key: "f", line: line("rm_6", "reply", "Hi.", { kind: "bot", slug: "writer" }), text: "Hi.", face, continued: false, phone: true })]);
    expect(element.querySelector("[data-testid=bot-row-name]")?.textContent).toBe("Writer");
  });

  it("draws the other members it names as chips in their colour, the words as written", () => {
    const mentions = [{ slug: "editor", name: "Inbox Manager", mentionName: "InboxManager", color: "#6d5ae6", shape: "circle" }];
    const text = "Thanks @inboxmanager. Inbox Manager sent the notes; my email@InboxManager.com stays.";
    const element = render(actions(), [createElement(RoomBotMessage, { key: "g", line: line("rm_7", "reply", text, { kind: "bot", slug: "writer" }), text, face, continued: false, phone: false, mentions })]);
    const chips = [...element.querySelectorAll<HTMLElement>("[data-mention=editor]")];
    expect(chips.map((chip) => chip.textContent)).toEqual(["@inboxmanager", "Inbox Manager"]);
    expect(chips[0]?.style.getPropertyValue("--bot")).toBe("#6d5ae6");
    expect(element.querySelector("[data-testid=room-reply-text]")?.textContent).toBe(text);
  });
});
