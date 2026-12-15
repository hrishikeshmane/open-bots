import { describe, expect, it } from "vite-plus/test";

import { SIDE_CHAT_GRACE_MS, sideChatLookup } from "./sideChatHold";

const chat = { threadId: "t1", archived: false };
const archived = { threadId: "t1", archived: true };

describe("sideChatLookup (QA v0.6 P2: a chat on its way into the archive is never 'deleted')", () => {
  it("shows the chat the lists hold", () => {
    expect(sideChatLookup({ found: archived, lastSeen: chat, settled: true, missingSinceMs: null, readSinceMiss: false, nowMs: 0 })).toEqual({ kind: "chat", chat: archived, held: false });
  });

  it("keeps the chat it showed while it is in neither list (after Send back, before the archive shows it)", () => {
    expect(sideChatLookup({ found: null, lastSeen: chat, settled: true, missingSinceMs: 1_000, readSinceMiss: false, nowMs: 1_000 + SIDE_CHAT_GRACE_MS - 1 })).toEqual({ kind: "chat", chat, held: true });
    // One fresh read of the archive is not enough for a chat it showed: the server may still be moving it.
    expect(sideChatLookup({ found: null, lastSeen: chat, settled: true, missingSinceMs: 1_000, readSinceMiss: true, nowMs: 1_000 + SIDE_CHAT_GRACE_MS - 1 })).toEqual({ kind: "chat", chat, held: true });
  });

  it("waits quietly for a chat it never showed until the archive read since the miss has answered", () => {
    expect(sideChatLookup({ found: null, lastSeen: null, settled: true, missingSinceMs: 1_000, readSinceMiss: false, nowMs: 1_500 })).toEqual({ kind: "waiting" });
    expect(sideChatLookup({ found: null, lastSeen: null, settled: true, missingSinceMs: 1_000, readSinceMiss: false, nowMs: 1_000 + SIDE_CHAT_GRACE_MS - 1 })).toEqual({ kind: "waiting" });
    // Still loading: never missing, whatever else says so.
    expect(sideChatLookup({ found: null, lastSeen: null, settled: false, missingSinceMs: null, readSinceMiss: false, nowMs: 99_999 })).toEqual({ kind: "waiting" });
    expect(sideChatLookup({ found: null, lastSeen: null, settled: false, missingSinceMs: 1_000, readSinceMiss: true, nowMs: 99_999 })).toEqual({ kind: "waiting" });
  });

  it("says a chat it never showed is missing the moment that read has answered, with no timer on top (Q-11)", () => {
    expect(sideChatLookup({ found: null, lastSeen: null, settled: true, missingSinceMs: 1_000, readSinceMiss: true, nowMs: 1_000 })).toEqual({ kind: "missing" });
  });

  it("says it is missing once the grace is over, read or not", () => {
    expect(sideChatLookup({ found: null, lastSeen: null, settled: true, missingSinceMs: 1_000, readSinceMiss: false, nowMs: 1_000 + SIDE_CHAT_GRACE_MS })).toEqual({ kind: "missing" });
    expect(sideChatLookup({ found: null, lastSeen: chat, settled: true, missingSinceMs: 1_000, readSinceMiss: false, nowMs: 1_000 + SIDE_CHAT_GRACE_MS })).toEqual({ kind: "missing" });
  });
});
