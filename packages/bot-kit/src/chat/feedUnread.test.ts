import { describe, expect, it } from "vite-plus/test";

import type { BotFeedRow } from "./feedRows.ts";
import { feedUnreadSpan, UNREAD_KEY, UNREAD_ROW, unreadIndex, unreadSpan, withUnreadLine, type UnreadEntry } from "./feedUnread.ts";

const T = (minute: number) => `2026-12-13T09:${String(minute).padStart(2, "0")}:00.000Z`;
const layout = (continues: boolean) => ({ header: continues ? null : { at: "9:00 AM" }, continues });

const caption = (key: string): BotFeedRow => ({ kind: "caption", key: `caption:${key}`, text: "Today 9:00 AM" });
const mine = (key: string, minute: number, extra: Partial<Extract<BotFeedRow, { kind: "user" }>> = {}): BotFeedRow =>
  ({ kind: "user", key, messageId: key, text: "hi", attachments: [], at: T(minute), steered: false, attribution: null, sender: null, local: null, error: null, ...extra }) as BotFeedRow;
const reply = (key: string, minute: number, continues = false, streaming = false): BotFeedRow =>
  ({ kind: "assistant", key, itemId: key, runId: "run", text: "ok", streaming, attachments: [], at: T(minute), ...layout(continues) }) as BotFeedRow;
const steps = (key: string, continues = false): BotFeedRow => ({ kind: "steps", key, runId: "run", steps: [], ...layout(continues) }) as BotFeedRow;
const peer = (key: string, minute: number): BotFeedRow => ({ kind: "peer", key, messageId: key, role: "handoff", record: {} as never, from: "scout", fromName: "Scout", at: T(minute) }) as BotFeedRow;
const pending: BotFeedRow = { kind: "pending", key: "pending", runId: "run", label: "Working", startedAt: null, expanded: false, stepCount: 0, progress: null, waitedMs: null } as unknown as BotFeedRow;

const keys = (rows: ReadonlyArray<BotFeedRow>) => rows.map((row) => row.key);
const VISITED = T(10);

describe("the span a visit's line marks", () => {
  it("is none in a chat never opened, and none when nothing came since", () => {
    const rows = [mine("u1", 5), reply("a1", 6)];
    expect(feedUnreadSpan(rows, null)).toBeNull();
    expect(feedUnreadSpan(rows, "not a time")).toBeNull();
    expect(feedUnreadSpan(rows, VISITED)).toBeNull();
    expect(feedUnreadSpan([], VISITED)).toBeNull();
  });
  it("runs from when you last looked to the newest row there is", () => {
    expect(feedUnreadSpan([mine("u1", 5), reply("a1", 12), reply("a2", 14, true)], VISITED)).toEqual({ since: Date.parse(VISITED), until: Date.parse(T(14)) });
  });
});

describe("where the line falls in a Bot's chat", () => {
  it("nothing newer: no line, and the same rows back", () => {
    const rows = [mine("u1", 5), reply("a1", 6)];
    const span = { since: Date.parse(VISITED), until: Date.parse(T(6)) };
    expect(withUnreadLine(rows, span)).toBe(rows);
    expect(withUnreadLine(rows, null)).toBe(rows);
  });

  it("above the first reply that came after you looked", () => {
    const rows = [mine("u1", 5), reply("a1", 6), mine("u2", 8), reply("a2", 12), reply("a3", 13, true)];
    const span = feedUnreadSpan(rows, VISITED);
    expect(keys(withUnreadLine(rows, span))).toEqual(["u1", "a1", "u2", UNREAD_KEY, "a2", "a3"]);
    expect(withUnreadLine(rows, span)[3]).toBe(UNREAD_ROW);
  });

  it("all newer: none above the very first row of a whole chat; above it when older history is still to load", () => {
    const rows = [caption("a1"), reply("a1", 12), reply("a2", 13, true)];
    const span = feedUnreadSpan(rows, VISITED);
    expect(withUnreadLine(rows, span)).toBe(rows);
    expect(keys(withUnreadLine(rows, span, { earlier: true }))).toEqual([UNREAD_KEY, "caption:a1", "a1", "a2"]);
  });

  it("never above your own message: past it to the reply, wherever you sent it from", () => {
    const rows = [reply("a0", 2), mine("u1", 11), reply("a1", 12), mine("u2", 13, { local: "sending" })];
    expect(keys(withUnreadLine(rows, feedUnreadSpan(rows, VISITED)))).toEqual(["a0", "u1", UNREAD_KEY, "a1", "u2"]);
    // Only your own messages since: nothing to mark.
    const own = [reply("a0", 2), mine("u1", 11), mine("u2", 12)];
    expect(withUnreadLine(own, feedUnreadSpan(own, VISITED))).toBe(own);
  });

  it("a message another agent or the server sent (a routine, a handoff) is new", () => {
    const rows = [reply("a0", 2), mine("r1", 11, { sender: "server", attribution: "Sent by the server" }), reply("a1", 12)];
    expect(keys(withUnreadLine(rows, feedUnreadSpan(rows, VISITED)))).toEqual(["a0", UNREAD_KEY, "r1", "a1"]);
  });

  it("a peer's message is new", () => {
    const rows = [reply("a0", 2), peer("p1", 11), reply("a1", 12)];
    expect(keys(withUnreadLine(rows, feedUnreadSpan(rows, VISITED)))).toEqual(["a0", UNREAD_KEY, "p1", "a1"]);
  });

  it("above the day's time over the first new row, not between them", () => {
    const rows = [reply("a0", 2), caption("a1"), reply("a1", 12)];
    expect(keys(withUnreadLine(rows, feedUnreadSpan(rows, VISITED)))).toEqual(["a0", UNREAD_KEY, "caption:a1", "a1"]);
  });

  it("the turn's steps above its reply go under the line with it", () => {
    const rows = [mine("u1", 5), steps("s1"), reply("a1", 12, true)];
    expect(keys(withUnreadLine(rows, feedUnreadSpan(rows, VISITED)))).toEqual(["u1", UNREAD_KEY, "s1", "a1"]);
  });

  it("a card that asked while you were away", () => {
    const card = { kind: "approval", key: "c1", approval: { createdAt: T(11) }, ...layout(false) } as unknown as BotFeedRow;
    const rows = [reply("a0", 2), card, pending];
    expect(keys(withUnreadLine(rows, feedUnreadSpan(rows, VISITED)))).toEqual(["a0", UNREAD_KEY, "c1", "pending"]);
  });

  it("stays put for the visit: a reply that streams, rows that arrive while you watch, older pages loaded above", () => {
    const opened = [mine("u1", 5), reply("a1", 12, false, true), pending];
    const span = feedUnreadSpan(opened, VISITED);
    expect(keys(withUnreadLine(opened, span))).toEqual(["u1", UNREAD_KEY, "a1", "pending"]);
    // The reply goes on streaming, then the next turn comes while you watch.
    const later = [mine("u1", 5), reply("a1", 12), mine("u2", 20), reply("a2", 21)];
    expect(keys(withUnreadLine(later, span))).toEqual(["u1", UNREAD_KEY, "a1", "u2", "a2"]);
    // Older history paged in above.
    const paged = [reply("old", 1), mine("u0", 2), ...later];
    expect(keys(withUnreadLine(paged, span))).toEqual(["old", "u0", "u1", UNREAD_KEY, "a1", "u2", "a2"]);
  });

  it("nothing new when the chat opened: none appears for what comes while you watch", () => {
    const opened = [mine("u1", 5), reply("a1", 6)];
    const span = feedUnreadSpan(opened, VISITED);
    expect(span).toBeNull();
    expect(withUnreadLine([...opened, mine("u2", 20), reply("a2", 21)], span)).toEqual([...opened, mine("u2", 20), reply("a2", 21)]);
  });
});

describe("placement over plain entries (a group chat's lines)", () => {
  const line = (at: number | null, own = false): UnreadEntry => ({ at, own, caption: false, continues: false });
  it("the first line after you looked that is not yours", () => {
    const entries = [line(1), line(2, true), line(12, true), line(13), line(14)];
    const span = unreadSpan(entries, "1970-01-01T00:00:00.010Z");
    expect(span).toEqual({ since: 10, until: 14 });
    expect(unreadIndex(entries, span)).toBe(3);
    expect(unreadIndex([line(13), line(14)], span)).toBeNull();
    expect(unreadIndex([line(13), line(14)], span, { earlier: true })).toBe(0);
  });
});
