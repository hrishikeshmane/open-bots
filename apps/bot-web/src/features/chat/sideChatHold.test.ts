import { describe, expect, it } from "vite-plus/test";

import { SIDE_CHAT_GRACE_MS, SIDE_CHAT_UNSEEN_GRACE_MS, sideChatLookup } from "./sideChatHold";

const chat = { threadId: "t1", archived: false };
const archived = { threadId: "t1", archived: true };

describe("sideChatLookup (QA v0.6 P2: a chat on its way into the archive is never 'deleted')", () => {
  it("shows the chat the lists hold", () => {
    expect(sideChatLookup({ found: archived, lastSeen: chat, settled: true, missingSinceMs: null, nowMs: 0 })).toEqual({ kind: "chat", chat: archived, held: false });
  });

  it("keeps the chat it showed while it is in neither list (after Send back, before the archive shows it)", () => {
    expect(sideChatLookup({ found: null, lastSeen: chat, settled: true, missingSinceMs: 1_000, nowMs: 1_000 + SIDE_CHAT_GRACE_MS - 1 })).toEqual({ kind: "chat", chat, held: true });
  });

  it("waits quietly for a chat it never showed (the archive was read before it was made)", () => {
    expect(sideChatLookup({ found: null, lastSeen: null, settled: true, missingSinceMs: 1_000, nowMs: 1_500 })).toEqual({ kind: "waiting" });
    expect(sideChatLookup({ found: null, lastSeen: null, settled: false, missingSinceMs: null, nowMs: 99_999 })).toEqual({ kind: "waiting" });
  });

  it("says a chat it never showed is missing after one read of the archive, not after the long grace (Q-11)", () => {
    expect(SIDE_CHAT_UNSEEN_GRACE_MS).toBeLessThan(3_000);
    expect(sideChatLookup({ found: null, lastSeen: null, settled: true, missingSinceMs: 1_000, nowMs: 1_000 + SIDE_CHAT_UNSEEN_GRACE_MS - 1 })).toEqual({ kind: "waiting" });
    expect(sideChatLookup({ found: null, lastSeen: null, settled: true, missingSinceMs: 1_000, nowMs: 1_000 + SIDE_CHAT_UNSEEN_GRACE_MS })).toEqual({ kind: "missing" });
    // One it showed keeps the long grace.
    expect(sideChatLookup({ found: null, lastSeen: chat, settled: true, missingSinceMs: 1_000, nowMs: 1_000 + SIDE_CHAT_UNSEEN_GRACE_MS })).toEqual({ kind: "chat", chat, held: true });
  });

  it("says it is missing only once the grace is over", () => {
    expect(sideChatLookup({ found: null, lastSeen: null, settled: true, missingSinceMs: 1_000, nowMs: 1_000 + SIDE_CHAT_GRACE_MS })).toEqual({ kind: "missing" });
    expect(sideChatLookup({ found: null, lastSeen: chat, settled: true, missingSinceMs: 1_000, nowMs: 1_000 + SIDE_CHAT_GRACE_MS })).toEqual({ kind: "missing" });
  });
});
