import { describe, expect, it } from "vite-plus/test";

import { userMessagesIn } from "./olderMessages.ts";

describe("userMessagesIn", () => {
  it("reads who made the wanted user messages from history rows, turn items and conversation messages", () => {
    const wanted = new Set(["m-owner", "m-server", "m-message", "m-absent"]);
    const found = userMessagesIn(
      [
        { position: 1, item: { type: "user_message", messageId: "m-owner", createdBy: "user", creationSource: "web" } },
        { type: "user_message", messageId: "m-server", createdBy: "user", creationSource: "server", senderThreadId: "thread-a" },
        { id: "m-message", role: "user", createdBy: "agent", creationSource: "mcp" },
        { item: { type: "assistant_message", messageId: "m-owner", createdBy: "agent" } },
        { item: { type: "user_message", messageId: "m-other", createdBy: "user" } },
        null,
        "noise",
      ],
      wanted,
    );
    expect(Object.fromEntries(found)).toEqual({
      "m-owner": { createdBy: "user", creationSource: "web", senderThreadId: null, scheduledTaskId: null },
      "m-server": { createdBy: "user", creationSource: "server", senderThreadId: "thread-a", scheduledTaskId: null },
      "m-message": { createdBy: "agent", creationSource: "mcp", senderThreadId: null, scheduledTaskId: null },
    });
  });

  it("keeps the first reading of a message and adds to a map it is given", () => {
    const into = new Map([["m-1", { createdBy: "user", creationSource: "web", senderThreadId: null, scheduledTaskId: null }]]);
    userMessagesIn([{ item: { type: "user_message", messageId: "m-1", createdBy: "agent", creationSource: "server" } }, { item: { type: "user_message", messageId: "m-2", creationSource: "web" } }], new Set(["m-1", "m-2"]), into);
    expect(into.get("m-1")?.creationSource).toBe("web");
    expect(into.get("m-2")).toEqual({ createdBy: null, creationSource: "web", senderThreadId: null, scheduledTaskId: null });
  });
});
