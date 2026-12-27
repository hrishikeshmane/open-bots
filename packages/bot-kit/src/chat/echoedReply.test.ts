/**
 * A reply cut off by a dropped connection (the model's stream ends mid-reply): Claude Code sends the
 * words it had as a message of their own, after the streamed ones, so the server keeps the same
 * words twice in the run, then its "API Error" line and the run's error. A person reads them once.
 * Measured on the stub stack (the real Claude Code, its model's port closed mid-reply): two
 * assistant items, the streamed one and a repeat with the same text, before the error.
 */
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { createBotFeedDeriver } from "./feed.ts";
import type { BotFeedRow } from "./feedRows.ts";

const T0 = "2026-12-18T11:44:00.000Z";
const at = (seconds: number) => `2026-12-18T11:44:${String(seconds % 60).padStart(2, "0")}.000Z`;
let position = 0;
function item(kind: ChatItem["kind"], runId: string | null, fields: Record<string, unknown> = {}): ChatItem {
  position += 1;
  return { id: `i${position}`, type: kind, status: "completed", title: null, runId, providerTurnId: null, nativeId: null, parentItemId: null, position, visibility: "local", startedAt: at(position), completedAt: at(position + 1), updatedAt: at(position + 1), kind, ...fields } as unknown as ChatItem;
}
const user = (runId: string, text: string) => item("user", runId, { messageId: `m-${runId}`, text, attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null });
const say = (runId: string, text: string, streaming = false) => item("assistant", runId, { messageId: `a-${position}`, text, streaming, attachments: [] });
const tool = (runId: string) => item("command", runId, { command: "ls", program: "ls", exitCode: 0, failed: false, outputOmitted: false, workspacePreparation: false });
const failure = (runId: string, message: string) => item("error", runId, { status: "failed", failureClass: "provider_error", code: "api_error", message, retryable: null, resetAt: null, retry: null });
const run = (id: string, status: string) => ({ id, ordinal: 1, status, userMessageId: `m-${id}`, requestedAt: T0, startedAt: T0, completedAt: status === "running" ? null : at(50), workStartedAt: T0, queueHeld: false, instanceId: "claude-bots", model: "claude-sonnet-5-5" });
function chat(runs: ReadonlyArray<ReturnType<typeof run>>, items: ReadonlyArray<ChatItem>, working = false): ThreadChatView {
  return {
    threadId: "t1",
    projectId: "p1",
    title: "Scout",
    model: { instanceId: "claude-bots", model: "claude-sonnet-5-5" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    sync: { status: "live", error: null },
    history: { hasMore: false, loading: false, error: null },
    runs,
    activity: { working, workStartedAt: working ? T0 : null, runStatus: working ? "running" : "failed", activeRunId: working ? runs[0]!.id : null, interruptibleRunId: null, lastError: null },
    items,
    pending: { approvals: [], questions: [] },
    requests: [],
    queue: { messages: [], held: false, canPromoteToSteer: false },
    capabilities: { steer: false, queue: true },
  } as unknown as ThreadChatView;
}
const derive = (view: ThreadChatView) => createBotFeedDeriver()(view, { expandedRunIds: new Set(), now: Date.parse(T0) + 60_000, locale: "en-US", timeZone: "UTC" });
const replies = (rows: ReadonlyArray<BotFeedRow>) => rows.filter((row) => row.kind === "assistant").map((row) => (row as { text: string }).text);
const WORDS = "Here is the start of a long story about";

describe("a refused sign-in", () => {
  it("keeps Claude's own words under the card when the turn's checkpoint comes after them (server v0.1.18)", () => {
    const words = "Failed to authenticate. API Error: 401 OAuth token has expired.";
    const refused = item("error", "r1", { status: "failed", failureClass: "provider_error", code: "api_error_401", message: "Claude could not authenticate. Sign in to Claude Code in this provider's settings.", retryable: null, resetAt: null, retry: null });
    const rows = derive(chat([run("r1", "failed")], [user("r1", "What is on my calendar today?"), refused, say("r1", words), item("checkpoint", "r1")]));
    expect(replies(rows)).toEqual([]);
    expect(rows.find((row) => row.kind === "error")).toMatchObject({ action: "sign-in", details: words });
    // Work after the words: they are the Bot's own.
    const worked = derive(chat([run("r1", "failed")], [user("r1", "Look"), refused, say("r1", "Looking now."), tool("r1"), item("checkpoint", "r1")]));
    expect(replies(worked)).toEqual(["Looking now."]);
  });
});

describe("a reply cut off mid-stream is read once", () => {
  it("drops the repeat of the words the stream already showed, and keeps the error card", () => {
    const view = chat([run("r1", "failed")], [user("r1", "Tell me a story"), say("r1", WORDS), say("r1", WORDS), say("r1", "API Error: Connection refused — a firewall or proxy may be blocking it"), failure("r1", "API Error: Connection refused — a firewall or proxy may be blocking it")]);
    const rows = derive(view);
    expect(replies(rows)).toEqual([WORDS]);
    expect(rows.some((row) => row.kind === "error")).toBe(true);
  });

  it("keeps the same words said twice with work between them, and a different second reply", () => {
    const view = chat([run("r1", "completed")], [user("r1", "Check twice"), say("r1", "Looking now."), tool("r1"), say("r1", "Looking now."), say("r1", "All done.")]);
    expect(replies(derive(view))).toEqual(["Looking now.", "Looking now.", "All done."]);
    const other = chat([run("r1", "failed")], [user("r1", "Tell me a story"), say("r1", WORDS), say("r1", `${WORDS} a dragon`), say("r1", "API Error: Connection refused"), failure("r1", "API Error: Connection refused")]);
    expect(replies(derive(other))).toEqual([WORDS, `${WORDS} a dragon`]);
  });

  it("never hides a reply while its run is still under way", () => {
    const view = chat([run("r1", "running")], [user("r1", "Tell me a story"), say("r1", WORDS), say("r1", WORDS, true)], true);
    expect(replies(derive(view)).length).toBe(2);
  });

  it("keeps the same words in two different runs", () => {
    const view = chat([run("r1", "completed"), { ...run("r2", "completed"), ordinal: 2 }], [user("r1", "Hi"), say("r1", "Hello."), user("r2", "Hi again"), say("r2", "Hello.")]);
    expect(replies(derive(view))).toEqual(["Hello.", "Hello."]);
  });
});
