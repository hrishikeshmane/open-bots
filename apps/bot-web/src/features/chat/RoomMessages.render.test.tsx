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
});
