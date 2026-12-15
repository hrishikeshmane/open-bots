/**
 * Where the chat's timeline marks itself: a time caption over a new day or after a quiet spell
 * (Grok's "3:42 PM"), and the Start fresh line where a new conversation begins.
 */
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { createBotFeedDeriver } from "./feed.ts";
import type { BotFeedRow, FeedOptions } from "./feedRows.ts";
import { FRESH_BOUNDARY } from "./feedRules.ts";

let position = 0;
function item(kind: ChatItem["kind"], at: string, fields: Record<string, unknown> = {}): ChatItem {
  position += 1;
  return { id: `i${position}`, type: kind, status: "completed", title: null, runId: null, providerTurnId: "pt1", nativeId: null, parentItemId: null, position, visibility: "local", startedAt: at, completedAt: at, updatedAt: at, kind, ...fields } as unknown as ChatItem;
}
const user = (messageId: string, at: string, extra: Record<string, unknown> = {}) => item("user", at, { messageId, text: `Message ${messageId}`, attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null, runId: `r-${messageId}`, ...extra });
const say = (runId: string, at: string) => item("assistant", at, { messageId: `a-${position}`, text: "Done.", streaming: false, attachments: [], runId });
const run = (messageId: string, at: string) => ({ id: `r-${messageId}`, ordinal: 1, status: "completed", userMessageId: messageId, requestedAt: at, startedAt: at, completedAt: at, workStartedAt: at, queueHeld: false });

function chat(items: ReadonlyArray<ChatItem>, runs: ThreadChatView["runs"]): ThreadChatView {
  return {
    threadId: "t1",
    projectId: "p1",
    title: "Bot",
    model: { instanceId: "claude-bots", model: "claude" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    sync: { status: "live", error: null },
    history: { hasMore: false, loading: false, error: null },
    runs,
    activity: { working: false, workStartedAt: null, runStatus: "completed", activeRunId: null, interruptibleRunId: null, lastError: null },
    items,
    pending: { approvals: [], questions: [] },
    requests: [],
    queue: { messages: [], held: false, canPromoteToSteer: false },
    capabilities: { steer: false, queue: true },
  } as unknown as ThreadChatView;
}

const NOW = Date.parse("2026-10-16T18:00:00Z");
const derive = (view: ThreadChatView, overrides: Partial<FeedOptions> = {}) => createBotFeedDeriver()(view, { expandedRunIds: new Set(), now: NOW, locale: "en-US", timeZone: "UTC", ...overrides });
const captions = (rows: ReadonlyArray<BotFeedRow>) => rows.flatMap((row) => (row.kind === "caption" ? [row.text] : []));
const shape = (rows: ReadonlyArray<BotFeedRow>) => rows.map((row) => (row.kind === "user" ? `user:${row.messageId}` : row.kind === "caption" ? `caption:${row.text}` : row.kind === "boundary" ? `boundary:${row.text}` : row.kind));

/** A message at `hhmm` on `day` (UTC) and its reply 20 s later. */
function exchange(id: string, hhmm: string, day = "2026-10-16") {
  const at = `${day}T${hhmm}:00.000Z`;
  return { items: [user(id, at), say(`r-${id}`, `${day}T${hhmm}:20.000Z`)], run: run(id, at) };
}

describe("time captions", () => {
  it("opens the day with its stamp, and adds one after more than an hour, never mid-conversation (shell design §3)", () => {
    const parts = [exchange("m1", "09:00"), exchange("m2", "09:40"), exchange("m3", "10:45"), exchange("m4", "11:30")];
    const rows = derive(chat(parts.flatMap((part) => part.items), parts.map((part) => part.run)));
    // The day and the time, always; 40 and 45 minutes apart stay one run, 65 minutes starts a new one.
    expect(captions(rows)).toEqual(["Today 9:00 AM", "Today 10:45 AM"]);
    expect(shape(rows).slice(0, 6)).toEqual(["caption:Today 9:00 AM", "user:m1", "assistant", "user:m2", "assistant", "caption:Today 10:45 AM"]);
  });

  it("names the day for an earlier one, and a new day gets its caption even after a short gap", () => {
    const late = exchange("m1", "23:55", "2026-10-15");
    const early = exchange("m2", "00:05");
    const rows = derive(chat([...late.items, ...early.items], [late.run, early.run]));
    expect(captions(rows)).toEqual(["Yesterday 11:55 PM", "Today 12:05 AM"]);
  });

  it("keeps a caption's key across updates, so the row is not remade", () => {
    const parts = [exchange("m1", "09:00"), exchange("m2", "10:05")];
    const view = chat(parts.flatMap((part) => part.items), parts.map((part) => part.run));
    const deriver = createBotFeedDeriver();
    const options: FeedOptions = { expandedRunIds: new Set(), now: NOW, locale: "en-US", timeZone: "UTC" };
    const first = deriver(view, options).filter((row) => row.kind === "caption");
    const again = deriver(view, { ...options }).filter((row) => row.kind === "caption");
    expect(again).toHaveLength(2);
    again.forEach((row, index) => expect(row).toBe(first[index]));
  });
});

describe("Start fresh's boundary", () => {
  it("draws the line right above the message sent with freshContext, and only there", () => {
    const one = exchange("m1", "09:00");
    const at = "2026-10-16T09:05:00.000Z";
    const fresh = user("m2", at, { freshContext: true });
    const rows = derive(chat([...one.items, fresh, say("r-m2", at)], [one.run, run("m2", at)]));
    expect(shape(rows)).toEqual(["caption:Today 9:00 AM", "user:m1", "assistant", `boundary:${FRESH_BOUNDARY.started}`, "user:m2", "assistant"]);
    expect(rows.find((row) => row.kind === "boundary")).toMatchObject({ key: "boundary:m2", next: false, note: FRESH_BOUNDARY.note });
  });

  it("waits at the end while armed, and the sending message keeps the line until the server's copy replaces it", () => {
    const one = exchange("m1", "09:00");
    const view = chat(one.items, [one.run]);
    expect(shape(derive(view, { freshArmed: true })).at(-1)).toBe(`boundary:${FRESH_BOUNDARY.next}`);
    expect(derive(view).some((row) => row.kind === "boundary")).toBe(false);
    const sending = derive(view, { localMessages: [{ messageId: "m2", text: "Hi again", createdAt: "2026-10-16T09:05:00Z", status: "sending", freshContext: true }] });
    expect(shape(sending).slice(-3)).toEqual([`boundary:${FRESH_BOUNDARY.started}`, "user:m2", "pending"]);
    const echoed = derive(chat([...one.items, user("m2", "2026-10-16T09:05:00Z", { freshContext: true })], [one.run, run("m2", "2026-10-16T09:05:00Z")]), {
      localMessages: [{ messageId: "m2", text: "Hi again", createdAt: "2026-10-16T09:05:00Z", status: "sending", freshContext: true }],
    });
    expect(echoed.filter((row) => row.kind === "boundary").map((row) => row.key)).toEqual(["boundary:m2"]);
  });
});
