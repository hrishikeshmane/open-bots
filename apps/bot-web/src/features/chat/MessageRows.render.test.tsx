// @vitest-environment jsdom
/**
 * Message actions in the feed (research 18 item 10): the toolbar's actions, reactions that stay in
 * this browser, quote cards, Edit on your last message only, nothing on a phone but the sheet, and
 * long older replies folding while the newest stays open.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { REACTIONS_KEY } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const toasts = vi.hoisted(() => [] as Array<unknown>);
vi.mock("~/lib/toast", () => ({ toast: (input: unknown) => void toasts.push(input) }));

const { Feed } = await import("./Feed");
import type { MessageActions } from "./MessageRows";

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

const user = (id: string, text: string, at = "2026-10-16T14:14:00.000Z"): BotFeedRow => ({
  kind: "user",
  key: `user:${id}`,
  messageId: id,
  text,
  attachments: [],
  at,
  steered: false,
  attribution: null,
  sender: null,
  local: null,
  error: null,
});
const reply = (id: string, text: string): BotFeedRow => ({
  kind: "assistant",
  key: `assistant:${id}`,
  itemId: id,
  runId: "r1",
  text,
  streaming: false,
  attachments: [],
  at: "2026-10-16T14:15:00.000Z",
  header: null,
  continues: false,
});

describe("message actions", () => {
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
  const feedActions = { onEditDraft: () => {}, onRetryRun: () => {} };
  let root: ReturnType<typeof createRoot>;
  let element: HTMLElement;
  const calls = { quote: vi.fn(), again: vi.fn(), edit: vi.fn(), open: vi.fn(() => true) };
  const messageActions = (overrides: Partial<MessageActions> = {}): MessageActions => ({
    environmentId: "env",
    threadId: "thread",
    botName: "Chief of Staff",
    phone: false,
    canSend: true,
    onQuote: calls.quote,
    onSendAgain: calls.again,
    onEdit: calls.edit,
    onOpenQuote: calls.open,
    ...overrides,
  });
  const render = (rows: ReadonlyArray<BotFeedRow>, actions: MessageActions = messageActions()) =>
    act(async () =>
      root.render(createElement(Feed, { actions: feedActions, bot, bottomInset: 100, controller: { ...controller, rows } as never, empty: null, environmentId: "env" as never, messageActions: actions })),
    );
  const within = (key: string) => element.querySelector<HTMLElement>(`[data-row-key="${key}"]`)!;
  const click = (target: Element | null) => act(async () => (target as HTMLElement).click());
  /** The pointer comes to a message: its tray (React, Reply, ⋯) mounts. */
  const hover = async (key: string) => {
    await act(async () => void within(key).querySelector("[data-message-target]")!.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
    return within(key);
  };
  /** Base UI's menus open and close over a few ticks. */
  const ticks = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  /** A message's "⋯" opened: its time and the rest of its actions. */
  const more = async (key: string) => {
    await ticks();
    await click((await hover(key)).querySelector("[data-testid=message-more]"));
    await ticks();
    // The open one: a menu that just closed can still be mounted while it goes.
    return document.querySelector<HTMLElement>("[data-testid=message-menu][data-open]")!;
  };
  const closeMenu = async () => {
    await act(async () => void document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await ticks();
  };

  beforeEach(() => {
    window.localStorage.clear();
    for (const call of Object.values(calls)) call.mockClear();
    element = document.createElement("div");
    document.body.append(element);
    root = createRoot(element);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    element.remove();
  });

  it("each message's tray is React, Reply and ⋯ (its time inside); Send again on yours, Edit on your last only", async () => {
    await render([user("1", "First"), reply("2", "Answer one"), user("3", "Second")]);
    // No tray until the pointer or the focus comes (a long chat built one per message on open).
    expect(element.querySelector("[data-testid=message-toolbar]")).toBeNull();
    const tray = await hover("user:1");
    expect([...tray.querySelectorAll("[data-testid=message-toolbar] button")].map((button) => button.getAttribute("aria-label"))).toEqual(["React", "Reply", "More actions"]);
    // Out of the tab order: the arrow keys reach them from the message.
    expect([...tray.querySelectorAll<HTMLElement>("[data-testid=message-toolbar] button")].every((button) => button.tabIndex === -1)).toBe(true);
    const first = await more("user:1");
    expect(first.querySelector("[data-testid=message-time]")?.textContent).toMatch(/\d{1,2}:\d{2}/u);
    expect(first.querySelector("[data-testid=message-edit]")).toBeNull();
    await click(first.querySelector("[data-testid=message-send-again]"));
    expect(calls.again).toHaveBeenCalledWith("First");
    await click((await more("user:3")).querySelector("[data-testid=message-edit]"));
    expect(calls.edit).toHaveBeenCalledWith({ text: "Second", quote: null });
    const answer = await more("assistant:2");
    expect(answer.querySelector("[data-testid=message-send-again]")).toBeNull();
    await closeMenu();
    await click(within("assistant:2").querySelector("[data-testid=message-quote]"));
    expect(calls.quote).toHaveBeenCalledWith({ text: "Answer one", author: "Chief of Staff" });
  });

  it("a screen reader hears who wrote each message, the Bot by name, first; the words stay as they are", async () => {
    await render([user("1", "First"), reply("2", "Answer one")]);
    const said = (key: string) => within(key).querySelector<HTMLElement>("[data-message-target] [data-testid=message-speaker]");
    expect(said("user:1")?.dataset.speaker).toBe("You:");
    expect(said("assistant:2")?.dataset.speaker).toBe("Chief of Staff:");
    // Read from generated content, before the words; never seen, and not in the text a copy, a selection or find reads.
    for (const key of ["user:1", "assistant:2"]) {
      const target = within(key).querySelector<HTMLElement>("[data-message-target]")!;
      expect(target.querySelector("[data-testid=message-speaker]")!.className.split(/\s+/)).toEqual(expect.arrayContaining(["sr-only", "before:content-[attr(data-speaker)]"]));
      expect(target.querySelector("[data-testid=message-speaker]")!.textContent).toBe("");
      expect(target.querySelector("[data-testid=message-speaker]")!.compareDocumentPosition(target.querySelector("[data-find-text], p") ?? target.lastChild!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(within("user:1").querySelector("[data-message-target]")?.textContent).toBe("First");
    await ticks();
    await click((await hover("assistant:2")).querySelector("[data-testid=message-quote]"));
    expect(calls.quote).toHaveBeenCalledWith({ text: "Answer one", author: "Chief of Staff" });
  });

  it("moves between messages with ↑ and ↓ (one in the tab order), → into its tray and Esc back (FLOW-WALK A14)", async () => {
    await render([user("1", "First"), reply("2", "Answer one"), user("3", "Second")]);
    const rows = [...element.querySelectorAll<HTMLElement>("[data-message-row]")];
    expect(rows.map((row) => row.tabIndex)).toEqual([-1, -1, 0]);
    const key = (target: Element, name: string) => act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
    await act(async () => rows[2]!.focus());
    await key(rows[2]!, "ArrowUp");
    expect(document.activeElement).toBe(rows[1]);
    expect(rows.map((row) => row.tabIndex)).toEqual([-1, 0, -1]);
    await key(rows[1]!, "ArrowRight");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("React");
    await key(document.activeElement!, "ArrowRight");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Reply");
    await key(document.activeElement!, "Escape");
    expect(document.activeElement).toBe(rows[1]);
  });

  it("the Bot's 👍 on your message: a pill on the bubble naming the Bot, not a button, no bubble of its own", async () => {
    const acked = { ...user("7", "Send it."), reaction: { emoji: "👍", by: "i2", at: "2026-10-16T14:14:05.000Z" } } as BotFeedRow;
    await render([acked]);
    const pill = within("user:7").querySelector<HTMLElement>("[data-testid=bot-reaction]")!;
    expect(pill.tagName).toBe("SPAN");
    expect(pill.getAttribute("role")).toBe("img");
    expect(pill.getAttribute("aria-label")).toBe("Chief of Staff reacted 👍");
    expect(pill.textContent).toBe("👍");
    expect(pill.closest("button")).toBeNull();
    // On the bubble's bottom end corner, in the Bot's soft bubble colour with a canvas ring (T3's pill shape).
    expect(pill.parentElement?.getAttribute("data-message-target")).toBe("");
    expect(pill.className).toMatch(/\bh-6\b.*\brounded-full\b.*\bbg-bot-bubble\b.*\btext-xs\b.*\bring-2\b.*\bring-canvas\b/u);
    expect(pill.className).toMatch(/\bend-2\.5\b/u);
    // History: it was there when the row mounted, so it doesn't pop.
    expect(pill.hasAttribute("data-pop")).toBe(false);
    expect(pill.className).not.toContain("chip-pop");
    // The chat's find skips it.
    expect(pill.hasAttribute("data-find-skip")).toBe(true);
  });

  it("beside your own reaction (on the bubble's end corner) the Bot's 👍 takes the start corner", async () => {
    const { toggleMessageReaction } = await import("./reactions");
    toggleMessageReaction("env|thread|user:11", "👍");
    await render([{ ...user("11", "Send it."), reaction: { emoji: "👀", by: "i2", at: "2026-10-16T14:14:05.000Z" } } as BotFeedRow]);
    expect(within("user:11").querySelector("[data-testid=reaction-pill]")).not.toBeNull();
    expect(within("user:11").querySelector("[data-testid=bot-reaction]")?.getAttribute("data-corner")).toBe("left");
    toggleMessageReaction("env|thread|user:11", "👍");
  });

  it("the Bot's 👍 pops in only when it lands on a message you were already looking at", async () => {
    await render([user("8", "Send it.")]);
    expect(within("user:8").querySelector("[data-testid=bot-reaction]")).toBeNull();
    await render([{ ...user("8", "Send it."), reaction: { emoji: "👍", by: "i2", at: "2026-10-16T14:14:05.000Z" } } as BotFeedRow]);
    const pill = within("user:8").querySelector<HTMLElement>("[data-testid=bot-reaction]")!;
    expect(pill.getAttribute("data-pop")).toBe("true");
    expect(pill.className).toContain("chip-pop");
  });

  it("\"Messages from …\" renders as a caption, and the reply after it names those Bots in their colour", async () => {
    const senders = [
      { id: "account-manager", name: "Account Manager" },
      { id: "chief", name: "Chief" },
    ];
    await render([{ kind: "peers", key: "peers:peer:1", senders } as BotFeedRow, { ...reply("9", "Account Manager and Chief agree. `Chief` is code."), mentions: senders } as BotFeedRow]);
    const caption = element.querySelector<HTMLElement>("[data-testid=peer-caption]")!;
    expect(caption.getAttribute("role")).toBe("separator");
    expect(caption.textContent).toBe("Messages from Account Manager and Chief");
    const marked = [...within("assistant:9").querySelectorAll("[data-mention]")].map((node) => node.textContent);
    expect(marked).toEqual(["Account Manager", "Chief"]);
  });

  it("a name's face shows on its first mention in the reply only, across paragraphs; later ones keep the colour", async () => {
    const senders = [{ id: "chief", name: "Chief" }];
    await render([{ ...reply("10", "Chief flagged two.\n\nChief also said Chief would check.\n\n- Chief"), mentions: senders } as BotFeedRow]);
    const faces = [...within("assistant:10").querySelectorAll<HTMLElement>("[data-mention]")].map((node) => node.querySelector<HTMLElement>("[data-mention-face]")!.hidden);
    expect(faces).toEqual([false, true, true, true]);
  });

  it("a message written in Slack says so once, findable, with no Send again", async () => {
    const slack = { ...user("5", "can you summarize yesterday's notes?"), attribution: "via Slack", channel: "slack" } as BotFeedRow;
    await render([slack, user("6", "Typed here")]);
    const row = within("user:5");
    expect(row.querySelector("[data-testid=via-channel]")?.textContent).toBe("via Slack");
    expect(row.textContent?.match(/via Slack/gu)).toHaveLength(1);
    expect(row.querySelector("[data-testid=user-message]")?.textContent).toContain("can you summarize yesterday's notes?");
    expect(row.querySelector("[data-testid=message-send-again]")).toBeNull();
    expect(within("user:6").querySelector("[data-testid=via-channel]")).toBeNull();
    // Laid out full width, as an owner's bubble (it squeezed to two words a line at 390).
    expect(row.querySelector("[data-channel]")?.className).toContain("w-full");
  });

  it("a Slack message not read yet is a quiet placeholder: no via line, nothing to repeat", async () => {
    const waiting = { ...user("7", "Message from Slack"), attribution: null, channel: "slack", placeholder: true } as BotFeedRow;
    await render([waiting]);
    const row = within("user:7");
    expect(row.querySelector("[data-placeholder]")).not.toBeNull();
    expect(row.querySelector("[data-testid=via-channel]")).toBeNull();
    expect(row.querySelector("[data-testid=user-message]")?.textContent).toContain("Message from Slack");
    expect(row.querySelector("[data-testid=message-send-again]")).toBeNull();
    expect(row.querySelector("[data-testid=message-time]")).toBeNull();
  });

  it("a failed send shows Retry and Delete; Delete discards it, and it has no toolbar", async () => {
    const discardLocal = vi.fn();
    const retryLocal = vi.fn();
    const failed = { ...user("9", "Plan the offsite"), local: "failed", error: "Not sent" } as BotFeedRow;
    await act(async () =>
      root.render(
        createElement(Feed, { actions: feedActions, bot, bottomInset: 100, controller: { ...controller, retryLocal, discardLocal, rows: [failed] } as never, empty: null, environmentId: "env" as never, messageActions: messageActions() }),
      ),
    );
    const row = within("user:9");
    expect(row.querySelector("[data-testid=user-message-retry]")?.textContent).toBe("Retry");
    expect(row.querySelector("[data-testid=user-message-delete]")?.textContent).toBe("Delete");
    expect(row.querySelector("[data-testid=message-send-again]")).toBeNull();
    await click(row.querySelector("[data-testid=user-message-delete]"));
    expect(discardLocal).toHaveBeenCalledWith("9");
    expect(retryLocal).not.toHaveBeenCalled();
    await click(row.querySelector("[data-testid=user-message-retry]"));
    expect(retryLocal).toHaveBeenCalledWith("9");
    // A message that went has neither.
    await render([user("1", "Sent fine")]);
    expect(within("user:1").querySelector("[data-testid=user-message-delete]")).toBeNull();
  });

  it("a send that failed on the connection says why as the notice above does, and Not sent once OpenBots is back", async () => {
    const { NOT_CONNECTED_ERROR } = await import("@open-bots/t3-adapter");
    const { publishReachCause } = await import("../../lib/reach");
    const failed = { ...user("9", "Plan the offsite"), local: "failed", error: NOT_CONNECTED_ERROR } as BotFeedRow;
    const line = () => within("user:9").querySelector("[data-testid=user-message-retry]")?.parentElement?.textContent;
    try {
      await act(async () => publishReachCause("OpenBots isn't running on this computer"));
      await render([failed]);
      expect(line()).toBe("Not sent: OpenBots isn't running on this computer" + "RetryDelete");
      await act(async () => publishReachCause(null));
      expect(line()).toBe("Not sent" + "RetryDelete");
    } finally {
      publishReachCause(null);
    }
  });

  it("offers Send again and Edit only on your own messages without images", async () => {
    const withImage = { ...user("1", "Look at this"), attachments: [{ id: "a", type: "image", name: "x.png", mimeType: "image/png", sizeBytes: 1 }] } as BotFeedRow;
    const fromAgent = { ...user("2", "From elsewhere"), attribution: "Sent by another agent", sender: "agent" } as BotFeedRow;
    await render([withImage, fromAgent, user("3", "Mine")]);
    for (const key of ["user:1", "user:2"]) {
      expect((await more(key)).querySelector("[data-testid=message-send-again]")).toBeNull();
      // Its ⋯ again closes it: after the test above, Esc stops closing a menu under jsdom (it does in the app).
      await click(within(key).querySelector("[data-testid=message-more]"));
      await ticks();
    }
    const mine = await more("user:3");
    expect(mine.querySelector("[data-testid=message-send-again]")).not.toBeNull();
    expect(mine.querySelector("[data-testid=message-edit]")).not.toBeNull();
  });

  it("quotes another agent's or the server's message under their name, never as yours (research 29 WP12)", async () => {
    const fromAgent = { ...user("2", '<handoff-5b1e09aa from="Chief">\nFrom elsewhere\n<task-5b1e09aa>Draft it</task-5b1e09aa>'), attribution: "Sent by another agent", sender: "agent" } as BotFeedRow;
    const fromServer = { ...user("4", "Scheduled"), attribution: "Sent by the server", sender: "server" } as BotFeedRow;
    await render([user("1", "Mine"), fromAgent, fromServer]);
    for (const [key, author] of [["user:1", "You"], ["user:2", "Another agent"], ["user:4", "The server"]] as const) {
      calls.quote.mockClear();
      await click((await hover(key)).querySelector("[data-testid=message-quote]"));
      expect(calls.quote).toHaveBeenCalledWith(expect.objectContaining({ author }));
    }
    // Another agent's whole message, never its envelope's tags (review r1 #2: not just the first line).
    calls.quote.mockClear();
    await click(within("user:2").querySelector("[data-testid=message-quote]"));
    expect(calls.quote).toHaveBeenCalledWith(expect.objectContaining({ text: "From elsewhere Draft it" }));
    const writes: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void writes.push(text) } });
    await click((await more("user:2")).querySelector("[data-testid=message-copy]"));
    expect(writes).toEqual(["From elsewhere\nDraft it"]);
  });

  it("folds another agent's message to one line; its words (never its tags) show on a tap (review r1 #3)", async () => {
    const envelope = '<handoff-5b1e09aa from="Chief">\nA handoff from Chief.\n<task-5b1e09aa>Draft the reply to Dana</task-5b1e09aa>\n</handoff-5b1e09aa>';
    const fromAgent = { ...user("2", envelope), attribution: "Sent by another agent", sender: "agent" } as BotFeedRow;
    const fromServer = { ...user("4", "Scheduled"), attribution: "Sent by the server", sender: "server" } as BotFeedRow;
    await render([user("1", "Mine"), fromAgent, fromServer]);
    const row = within("user:2");
    expect(row.textContent).not.toContain("<handoff-");
    const header = row.querySelector<HTMLButtonElement>("[data-testid=folded-message-header]")!;
    expect(header.textContent).toBe("Sent by another agent: Another agent sent a message");
    expect(header.querySelector(".sr-only")?.textContent).toBe("Sent by another agent: ");
    expect(header.getAttribute("aria-expanded")).toBe("false");
    const body = row.querySelector<HTMLElement>(`#${CSS.escape(header.getAttribute("aria-controls")!)}`)!;
    expect(body.hidden).toBe(true);
    // The fold says who sent it: no second "Sent by another agent" line above the bubble.
    expect([...row.querySelectorAll("span")].filter((span) => span.textContent === "Sent by another agent")).toHaveLength(0);
    await click(header);
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(body.hidden).toBe(false);
    expect(body.textContent).toContain("A handoff from Chief.\nDraft the reply to Dana");
    expect(row.textContent).not.toContain("<handoff-");
    await click(header);
    expect(body.hidden).toBe(true);
    // Find opens it at once (flushSync), so the match it scrolls to has a real box.
    act(() => {
      row.querySelector("[data-folded]")!.dispatchEvent(new CustomEvent("openbots:expand"));
    });
    expect(body.hidden).toBe(false);
    // Yours and the server's stay open bubbles; a peer bubble never folds (simplify-v04 #8).
    expect(within("user:1").querySelector("[data-testid=folded-message-header]")).toBeNull();
    expect(within("user:4").querySelector("[data-testid=folded-message-header]")).toBeNull();
  });

  it("folds a long message from another agent behind Show more once it is open", async () => {
    const long = Array.from({ length: 60 }, (_, index) => `Line ${index + 1} of the notes`).join("\n");
    await render([{ ...user("2", long), attribution: "Sent by another agent", sender: "agent" } as BotFeedRow]);
    const row = within("user:2");
    await click(row.querySelector("[data-testid=folded-message-header]"));
    expect(row.querySelector("[data-testid=user-message-more]")?.textContent).toBe("Show more");
  });

  it("offers no Send again or Edit while the chat can't send", async () => {
    await render([user("1", "First")], messageActions({ canSend: false }));
    expect((await hover("user:1")).querySelector("[data-testid=message-quote]")).not.toBeNull();
    const menu = await more("user:1");
    expect(menu.querySelector("[data-testid=message-send-again]")).toBeNull();
    expect(menu.querySelector("[data-testid=message-edit]")).toBeNull();
  });

  it("keeps a reaction in this browser, one per message; a tap on it takes it back", async () => {
    await render([reply("2", "Answer one")]);
    const answer = await hover("assistant:2");
    await click(answer.querySelector("[data-testid=message-react]"));
    // The picker takes the focus (the first emoji, nothing picked yet), and gives it back to React.
    expect(document.activeElement?.getAttribute("data-testid")).toBe("reaction-pick");
    expect(document.activeElement?.textContent).toBe("👍");
    const thumbs = [...answer.querySelectorAll<HTMLElement>("[data-testid=reaction-pick]")].find((button) => button.textContent === "👍");
    await click(thumbs!);
    expect(document.activeElement?.getAttribute("data-testid")).toBe("message-react");
    expect(answer.querySelector("[data-testid=reaction-pill]")?.textContent).toBe("👍");
    // It pops in because you just reacted; shown again later (a remount) it doesn't.
    expect(answer.querySelector("[data-testid=reaction-pill]")?.hasAttribute("data-pop")).toBe(true);
    await render([]);
    await render([reply("2", "Answer one")]);
    expect(within("assistant:2").querySelector("[data-testid=reaction-pill]")?.hasAttribute("data-pop")).toBe(false);
    // Reopened, the picker focuses your reaction.
    await click((await hover("assistant:2")).querySelector("[data-testid=message-react]"));
    expect(document.activeElement?.textContent).toBe("👍");
    expect(document.activeElement?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.activeElement?.getAttribute("data-testid")).toBe("message-react");
    const stored = JSON.parse(window.localStorage.getItem(REACTIONS_KEY)!);
    expect(Object.keys(stored.reactions)).toEqual(["env|thread|assistant:2"]);
    await click(within("assistant:2").querySelector("[data-testid=reaction-pill]"));
    expect(within("assistant:2").querySelector("[data-testid=reaction-pill]")).toBeNull();
  });

  it("shows a quote-reply's quote in the bubble (text only) and jumps to the quoted message", async () => {
    await render([reply("2", "The offsite is in Lisbon."), user("3", "> The offsite is in **Lisbon**.\n\nBook flights?")]);
    const bubble = within("user:3");
    const quote = bubble.querySelector<HTMLElement>("[data-testid=bubble-quote]")!;
    expect(quote.textContent).toBe("The offsite is in **Lisbon**.");
    expect(bubble.querySelector("[data-find-text]")?.textContent).toContain("Book flights?");
    expect(bubble.querySelector("strong")).toBeNull();
    await click(quote);
    expect(calls.open).toHaveBeenCalledWith("The offsite is in **Lisbon**.", "user:3");
    // Edit puts the quote back above the composer and the text in the field.
    await click((await more("user:3")).querySelector("[data-testid=message-edit]"));
    expect(calls.edit).toHaveBeenCalledWith({ text: "Book flights?", quote: "The offsite is in **Lisbon**." });
  });

  it("⋯ › Copy says it couldn't when the browser refuses the clipboard, as the phone sheet and Copy link do", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => Promise.reject(new Error("denied")) } });
    const execCommand = document.execCommand;
    document.execCommand = () => false;
    try {
      toasts.length = 0;
      await render([user("1", "First"), reply("2", "Answer")]);
      await click((await more("assistant:2")).querySelector("[data-testid=message-copy]"));
      await ticks();
      expect(toasts).toEqual([{ type: "error", title: "Couldn't copy here" }]);
      // It never shows the check that says it copied.
      expect(within("assistant:2").querySelector("[data-testid=message-more] .lucide-check")).toBeNull();
    } finally {
      document.execCommand = execCommand;
    }
  });

  it("Copy link copies this app's address of the message (yours by its id, a reply by T3's message id)", async () => {
    const writes: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void writes.push(text) } });
    const linkTo = (id: string) => `/bots/chief#message=${id}`;
    const withId = { ...reply("2", "Answer"), messageId: "msg-a2" } as BotFeedRow;
    await render([user("1", "First"), withId, reply("3", "No message id")], messageActions({ linkTo }));
    // Every message row carries the id a link names.
    expect(within("user:1").dataset.messageId).toBe("1");
    expect(within("assistant:2").dataset.messageId).toBe("msg-a2");
    expect(within("assistant:3").dataset.messageId).toBe("3");
    await click((await more("user:1")).querySelector("[data-testid=message-copy-link]"));
    await click((await more("assistant:2")).querySelector("[data-testid=message-copy-link]"));
    expect(writes).toEqual([`${window.location.origin}/bots/chief#message=1`, `${window.location.origin}/bots/chief#message=msg-a2`]);
    // Without a Bot address (a raw thread) there is no Copy link.
    await render([user("1", "First")]);
    expect((await more("user:1")).querySelector("[data-testid=message-copy-link]")).toBeNull();
    await closeMenu();
  });

  it("on a phone there is no toolbar; every message is armed for a finger's long press", async () => {
    await render([user("1", "First"), reply("2", "Answer")], messageActions({ phone: true }));
    expect(element.querySelector("[data-testid=message-toolbar]")).toBeNull();
    expect(within("user:1").querySelector("[data-hold]")).not.toBeNull();
    expect(within("assistant:2").querySelector("[data-hold]")).not.toBeNull();
  });

  it("a desktop is armed for a pen or a finger too (a touch tablet), and keeps its toolbar", async () => {
    await render([reply("2", "Answer")]);
    expect(within("assistant:2").querySelector("[data-hold]")).not.toBeNull();
    expect((await hover("assistant:2")).querySelector("[data-testid=message-toolbar]")).not.toBeNull();
  });

  it("folds a long older reply with Show more, never the newest", async () => {
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(2000);
    try {
      await render([reply("1", "A very long older reply"), user("2", "ok"), reply("3", "The newest reply")]);
      const older = within("assistant:1");
      const newest = within("assistant:3");
      expect(older.querySelector("[data-folded]")).not.toBeNull();
      expect(older.querySelector("[data-testid=assistant-message-more]")?.textContent).toBe("Show more");
      expect(newest.querySelector("[data-testid=assistant-message-more]")).toBeNull();
      await click(older.querySelector("[data-testid=assistant-message-more]"));
      expect(older.querySelector("[data-folded]")).toBeNull();
      expect(older.querySelector("[data-testid=assistant-message-more]")?.textContent).toBe("Show less");
      // Folded again, a focus inside (a link tabbed into) opens it.
      await click(older.querySelector("[data-testid=assistant-message-more]"));
      expect(older.querySelector("[data-folded]")).not.toBeNull();
      await act(async () => {
        older.querySelector("[data-folded]")!.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      });
      expect(older.querySelector("[data-folded]")).toBeNull();
      // A reply that was the newest when it came stays open after a new one arrives.
      await render([reply("1", "A very long older reply"), user("2", "ok"), reply("3", "The newest reply"), user("4", "more"), reply("5", "Another")]);
      expect(within("assistant:3").querySelector("[data-folded]")).toBeNull();
    } finally {
      tall.mockRestore();
    }
  });
  it("reads a reply aloud in the Bot's voice where the browser can speak; a second tap stops it", async () => {
    const spoken: Array<{ text: string; voice: string | null }> = [];
    let cancels = 0;
    const voices = [{ name: "Alex", lang: "en-US", localService: true, default: true }, { name: "Samantha", lang: "en-US", localService: true, default: false }];
    class Utterance {
      text: string;
      lang = "";
      voice: { name: string } | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    const scope = globalThis as { speechSynthesis?: unknown; SpeechSynthesisUtterance?: unknown };
    scope.speechSynthesis = { speak: (u: Utterance) => spoken.push({ text: u.text, voice: u.voice?.name ?? null }), cancel: () => void (cancels += 1), getVoices: () => voices };
    scope.SpeechSynthesisUtterance = Utterance;
    try {
      await render([user("1", "Hi"), reply("2", "**Sure.** Here is the plan.")], messageActions({ voice: { name: "Samantha", lang: "en-US" } }));
      expect((await more("user:1")).querySelector("[data-testid=message-read-aloud]")).toBeNull();
      await closeMenu();
      const item = async () => (await more("assistant:2")).querySelector<HTMLElement>("[data-testid=message-read-aloud]")!;
      const read = await item();
      expect(read.textContent?.trim()).toBe("Read aloud");
      await click(read);
      expect(spoken.map((entry) => entry.text).join(" ")).toBe("Sure. Here is the plan.");
      expect(spoken.every((entry) => entry.voice === "Samantha")).toBe(true);
      // While it reads, the tray stays and "⋯" says Stop reading.
      expect(within("assistant:2").querySelector("[data-testid=message-toolbar]")?.className).toContain("opacity-100");
      const stop = await item();
      expect(stop.textContent?.trim()).toBe("Stop reading");
      const before = cancels;
      await click(stop);
      expect(cancels).toBe(before + 1);
      expect((await item()).textContent?.trim()).toBe("Read aloud");
      await closeMenu();
    } finally {
      delete scope.speechSynthesis;
      delete scope.SpeechSynthesisUtterance;
    }
  });

  it("has no Read aloud where the browser can't speak", async () => {
    await render([reply("2", "Answer")]);
    expect((await more("assistant:2")).querySelector("[data-testid=message-read-aloud]")).toBeNull();
    await closeMenu();
  });
});
