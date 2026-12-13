import { describe, expect, it } from "vite-plus/test";

import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";

import { originView, ownerAttended, runOrigin } from "./origin.ts";

const user = (messageId: string, extra: Record<string, unknown> = {}) => ({ kind: "user", messageId, creationSource: "web", senderThreadId: null, scheduledTaskId: null, ...extra });
const chat = (items: ReadonlyArray<Record<string, unknown>>, runs: ReadonlyArray<Record<string, unknown>>) => ({ items, runs }) as never;
const ledger = (delivered: ReadonlyArray<string> = [], readable = true) => ({ readable, delivered: new Set(delivered) });

describe("runOrigin", () => {
  const owner = chat([user("m1")], [{ id: "run-1", userMessageId: "m1" }]);

  it("says owner only for a person's message with a readable ledger that doesn't name it", () => {
    expect(runOrigin(owner, "run-1", ledger())).toBe("owner");
    expect(ownerAttended("owner")).toBe(true);
  });

  it("says handoff for any run in a chat a delivery went into, the owner's own message too (security review M1)", () => {
    const side = { items: [user("m0"), user("m1")], runs: [{ id: "run-0", userMessageId: "m0" }, { id: "run-1", userMessageId: "m1" }], threadId: "chat-1" } as never;
    const attribution = { readable: true, delivered: new Set(["m0"]), chats: new Set(["chat-1"]) };
    expect(runOrigin(side, "run-0", attribution)).toBe("handoff");
    expect(runOrigin(side, "run-1", attribution)).toBe("handoff");
    expect(runOrigin({ ...(side as object), threadId: "home" } as never, "run-1", attribution)).toBe("owner");
  });

  it("says handoff for a ledger delivery, whatever its fields say", () => {
    expect(runOrigin(chat([user("m1", { creationSource: "web" })], [{ id: "run-1", userMessageId: "m1" }]), "run-1", ledger(["m1"]))).toBe("handoff");
    expect(ownerAttended("handoff")).toBe(false);
  });

  it("says routine for a scheduled task's message", () => {
    expect(runOrigin(chat([user("m1")], [{ id: "run-1", userMessageId: "m1", scheduledTaskId: "task-1" }]), "run-1", ledger())).toBe("routine");
    expect(runOrigin(chat([user("m1", { scheduledTaskId: "task-1" })], [{ id: "run-1", userMessageId: "m1" }]), "run-1", ledger())).toBe("routine");
  });

  it("says unknown, never routine, for a routine a Bot saved itself (T3 sends its runs as createdBy agent; security review F2)", () => {
    expect(runOrigin(chat([user("m1", { createdBy: "agent", scheduledTaskId: "task-1" })], [{ id: "run-1", userMessageId: "m1", scheduledTaskId: "task-1" }]), "run-1", ledger())).toBe("unknown");
    expect(runOrigin(chat([user("m1", { createdBy: "agent", scheduledTaskId: "task-1" })], [{ id: "run-1", userMessageId: "m1" }]), "run-1", ledger())).toBe("unknown");
    expect(runOrigin(chat([user("m1", { createdBy: "user", scheduledTaskId: "task-1" })], [{ id: "run-1", userMessageId: "m1", scheduledTaskId: "task-1" }]), "run-1", ledger())).toBe("routine");
  });

  it("fails closed: a broken ledger, no run, no message, or a server-made or agent-made message the ledger doesn't name", () => {
    expect(runOrigin(owner, "run-1", ledger([], false))).toBe("unknown");
    expect(runOrigin(owner, "run-1", null)).toBe("unknown");
    expect(runOrigin(owner, null, ledger())).toBe("unknown");
    expect(runOrigin(owner, "run-9", ledger())).toBe("unknown");
    expect(runOrigin(chat([], [{ id: "run-1", userMessageId: "m1" }]), "run-1", ledger())).toBe("unknown");
    expect(runOrigin(chat([user("m1", { creationSource: "server" })], [{ id: "run-1", userMessageId: "m1" }]), "run-1", ledger())).toBe("unknown");
    expect(runOrigin(chat([user("m1", { senderThreadId: "thread-a" })], [{ id: "run-1", userMessageId: "m1" }]), "run-1", ledger())).toBe("unknown");
    expect(runOrigin(chat([user("m1", { createdBy: "agent" })], [{ id: "run-1", userMessageId: "m1" }]), "run-1", ledger())).toBe("unknown");
    expect(runOrigin(chat([user("m1", { createdBy: "user" })], [{ id: "run-1", userMessageId: "m1" }]), "run-1", ledger())).toBe("owner");
    expect(ownerAttended("unknown")).toBe(false);
  });

  describe("a helper's run (B2)", () => {
    const task = user("m-task", { createdBy: "agent", creationSource: "mcp", senderThreadId: "home" });
    const helperChat = (items: ReadonlyArray<Record<string, unknown>> = [task], extra: Record<string, unknown> = {}) => ({ threadId: "helper-1", helperOf: "home", items, runs: [{ id: "h-run", userMessageId: (items[0] as { messageId: string }).messageId }], ...extra }) as never;
    const parentChat = (parentMessage: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
      ({ threadId: "home", helperOf: null, items: [parentMessage, { kind: "subagent", runId: "p-run", childThreadId: "helper-1", prompt: "look", progress: null, result: null }], runs: [{ id: "p-run", userMessageId: (parentMessage as { messageId: string }).messageId }], ...extra }) as never;

    it("inherits the origin of the parent run that delegated it", () => {
      expect(runOrigin(helperChat(), "h-run", ledger(), parentChat(user("m-owner")))).toBe("owner");
      expect(runOrigin(helperChat(), "h-run", ledger(), parentChat(user("m-routine", { scheduledTaskId: "task-1" })))).toBe("routine");
      expect(runOrigin(helperChat(), "h-run", ledger(["m-handoff"]), parentChat(user("m-handoff")))).toBe("handoff");
      expect(runOrigin(helperChat(), "h-run", ledger(), parentChat(user("m-agent", { createdBy: "agent" })))).toBe("unknown");
    });

    it("is unknown without the parent chat, or when lineage and the parent's item disagree", () => {
      expect(runOrigin(helperChat(), "h-run", ledger(), null)).toBe("unknown");
      expect(runOrigin(helperChat(), "h-run", ledger(), parentChat(user("m-owner"), { threadId: "other" }))).toBe("unknown");
      expect(runOrigin(helperChat([task], { helperOf: null }), "h-run", ledger(), parentChat(user("m-owner")))).toBe("unknown");
      expect(runOrigin(helperChat([task], { threadId: "helper-2" }), "h-run", ledger(), parentChat(user("m-owner")))).toBe("unknown");
      expect(runOrigin(helperChat([user("m-task", { createdBy: "agent", creationSource: "mcp", senderThreadId: "elsewhere" })]), "h-run", ledger(), parentChat(user("m-owner")))).toBe("unknown");
      expect(runOrigin(helperChat([user("m-task", { createdBy: "agent", creationSource: "server", senderThreadId: "home" })]), "h-run", ledger(), parentChat(user("m-owner")))).toBe("unknown");
    });

    it("goes one level only: a helper's helper is unknown, even under an owner's run", () => {
      const grand = { threadId: "helper-2", helperOf: "helper-1", items: [user("m-sub", { createdBy: "agent", creationSource: "mcp", senderThreadId: "helper-1" })], runs: [{ id: "g-run", userMessageId: "m-sub" }] } as never;
      const middle = { threadId: "helper-1", helperOf: "home", items: [task, { kind: "subagent", runId: "h-run", childThreadId: "helper-2" }], runs: [{ id: "h-run", userMessageId: "m-task" }] } as never;
      expect(runOrigin(grand, "g-run", ledger(), middle)).toBe("unknown");
    });

    it("still says handoff for a helper chat a delivery went into, and owner for the owner's own message in it", () => {
      expect(runOrigin(helperChat(), "h-run", { readable: true, delivered: new Set(), chats: new Set(["helper-1"]) }, parentChat(user("m-owner")))).toBe("handoff");
      expect(runOrigin(helperChat([user("m-typed")]), "h-run", ledger(), parentChat(user("m-routine", { scheduledTaskId: "task-1" })))).toBe("owner");
    });
  });
});

describe("originView", () => {
  const chatOf = (items: ReadonlyArray<ChatItem>, runs: ThreadChatView["runs"], threadId = "t1") => ({ threadId, helperOf: null, items, runs }) as unknown as ThreadChatView;
  const user = { id: "u1", kind: "user", messageId: "m1", runId: "r1" } as unknown as ChatItem;
  const reply = (text: string) => ({ id: "a1", kind: "assistant", text, runId: "r1" }) as unknown as ChatItem;
  const run = (status: string) => ({ id: "r1", userMessageId: "m1", scheduledTaskId: null, status }) as unknown as ThreadChatView["runs"][number];

  it("stays the same object while what runOrigin reads stays", () => {
    const first = originView(chatOf([user, reply("Lo")], [run("running")]), null);
    // A streamed word, the run's status: the same view.
    expect(originView(chatOf([user, reply("Looking")], [run("completed")]), first)).toBe(first);
    // A new message of yours, a new run, another chat: a new one.
    const second = { ...(user as object), id: "u2", messageId: "m2" } as unknown as ChatItem;
    expect(originView(chatOf([user, reply("Looking"), second], [run("completed")]), first)).not.toBe(first);
    expect(originView(chatOf([user], [run("running"), { ...run("running"), id: "r2", userMessageId: "m2" }]), first)).not.toBe(first);
    expect(originView(chatOf([user], [run("running")], "t2"), first)).not.toBe(first);
  });

  it("answers runOrigin as the whole chat does", () => {
    const chat = chatOf([user, reply("Sure")], [run("running")]);
    const ledger = { readable: true, delivered: new Set<string>() };
    expect(runOrigin(originView(chat, null), "r1", ledger)).toBe(runOrigin(chat, "r1", ledger));
  });

  // Each part runOrigin reads, changed alone, must give a new view: a view kept past such a change
  // would go on calling a run the owner's (a card's "Allow this session") after it stopped being so.
  describe("is never kept past a change to something runOrigin reads", () => {
    const ledger = { readable: true, delivered: new Set<string>() };
    const mine = { id: "u1", kind: "user", messageId: "m1", runId: "r1", createdBy: null, creationSource: null, senderThreadId: null, scheduledTaskId: null } as unknown as ChatItem;
    const base = () => originView(chatOf([mine, reply("Lo")], [run("running")]), null);

    it("a run that turns out to be a routine's (its scheduledTaskId)", () => {
      const first = base();
      const chat = chatOf([mine, reply("Lo")], [{ ...run("running"), scheduledTaskId: "task-1" }]);
      const next = originView(chat, first);
      expect(next).not.toBe(first);
      expect(runOrigin(first, "r1", ledger)).toBe("owner");
      expect(runOrigin(next, "r1", ledger)).toBe("routine");
      expect(runOrigin(next, "r1", ledger)).toBe(runOrigin(chat, "r1", ledger));
    });

    it("a run whose message is another one (its userMessageId)", () => {
      const first = base();
      const chat = chatOf([mine, reply("Lo")], [{ ...run("running"), userMessageId: "m9" }]);
      const next = originView(chat, first);
      expect(next).not.toBe(first);
      expect(runOrigin(next, "r1", ledger)).toBe("unknown");
      expect(runOrigin(next, "r1", ledger)).toBe(runOrigin(chat, "r1", ledger));
    });

    it("a message of yours replaced by one the agent made, the count unchanged (item identity)", () => {
      const first = base();
      const agentMade = { ...(mine as object), createdBy: "agent" } as unknown as ChatItem;
      const chat = chatOf([agentMade, reply("Lo")], [run("running")]);
      const next = originView(chat, first);
      expect(next).not.toBe(first);
      expect(runOrigin(first, "r1", ledger)).toBe("owner");
      expect(runOrigin(next, "r1", ledger)).toBe("unknown");
      expect(runOrigin(next, "r1", ledger)).toBe(runOrigin(chat, "r1", ledger));
    });

    it("a chat that turns out to be a helper's (its helperOf)", () => {
      const first = base();
      const chat = { ...chatOf([mine, reply("Lo")], [run("running")]), helperOf: "parent-1" } as unknown as ThreadChatView;
      const next = originView(chat, first);
      expect(next).not.toBe(first);
      expect(next?.helperOf).toBe("parent-1");
    });

    it("keeps only your messages, and every field of them runOrigin reads", () => {
      const view = base()!;
      expect(view.items).toEqual([mine]);
      expect(view.items[0]).toBe(mine);
    });
  });
});
