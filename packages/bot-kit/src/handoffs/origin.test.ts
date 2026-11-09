import { describe, expect, it } from "vite-plus/test";

import { ownerAttended, runOrigin } from "./origin.ts";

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
