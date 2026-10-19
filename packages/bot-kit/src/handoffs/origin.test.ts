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
});
