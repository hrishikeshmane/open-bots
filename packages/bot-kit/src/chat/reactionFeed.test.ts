/**
 * The Bot's one-emoji acknowledgement (DESIGN §6, the persona's acknowledge rule): a lone 👍, ✅ or
 * 👀 that is its turn's first output after the owner's message folds into `reaction` on that
 * message; anywhere else it stays a message.
 */
import type { ChatItem, ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { deliveredMessages, type HandoffRecord } from "../handoffs/record.ts";
import { createBotFeedDeriver } from "./feed.ts";
import type { BotFeedRow, FeedOptions } from "./feedRows.ts";

const T0 = "2026-10-16T10:00:00.000Z";
const at = (seconds: number) => `2026-10-16T10:${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}.000Z`;
let position = 0;
function item(kind: ChatItem["kind"], fields: Record<string, unknown> = {}): ChatItem {
  position += 1;
  return { id: `i${position}`, type: kind, status: "completed", title: null, runId: "r1", providerTurnId: "pt1", nativeId: null, parentItemId: null, position, visibility: "local", startedAt: at(position), completedAt: at(position + 1), updatedAt: at(position + 1), kind, ...fields } as unknown as ChatItem;
}
const user = (messageId: string, text: string, extra: Record<string, unknown> = {}) => item("user", { messageId, text, attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null, ...extra });
const say = (text: string, extra: Record<string, unknown> = {}) => item("assistant", { messageId: `a-${position}`, text, streaming: false, attachments: [], ...extra });
const think = (extra: Record<string, unknown> = {}) => item("reasoning", { text: "Planning the list.", streaming: false, ...extra });
const tool = (extra: Record<string, unknown> = {}) => item("command", { nativeId: `n${position}`, command: "ls notes", program: "ls", exitCode: 0, failed: false, outputOmitted: false, workspacePreparation: false, ...extra });

const run = (id: string, userMessageId: string, status = "completed") => ({ id, ordinal: 1, status, userMessageId, requestedAt: T0, startedAt: T0, completedAt: status === "completed" ? at(90) : null, workStartedAt: T0, queueHeld: false });
function chat(items: ReadonlyArray<ChatItem>, runs: ThreadChatView["runs"], working = false): ThreadChatView {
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
    activity: { working, workStartedAt: null, runStatus: working ? "running" : "completed", activeRunId: working ? "r1" : null, interruptibleRunId: null, lastError: null },
    items,
    pending: { approvals: [], questions: [] },
    requests: [],
    queue: { messages: [], held: false, canPromoteToSteer: false },
    capabilities: { steer: false, queue: true },
  } as unknown as ThreadChatView;
}
const derive = (view: ThreadChatView, overrides: Partial<FeedOptions> = {}) => createBotFeedDeriver()(view, { expandedRunIds: new Set(), now: Date.parse(T0), locale: "en-US", timeZone: "UTC", ...overrides });
const only = <K extends BotFeedRow["kind"]>(rows: ReadonlyArray<BotFeedRow>, kind: K) => rows.filter((row): row is Extract<BotFeedRow, { kind: K }> => row.kind === kind);
const texts = (rows: ReadonlyArray<BotFeedRow>) => only(rows, "assistant").map((row) => row.text);

describe("a lone 👍 as the turn's first output folds onto the owner's message", () => {
  it("first: the owner's row carries the reaction and no 👍 bubble renders", () => {
    const ask = user("m1", "The top 10 look good. Send it.");
    const ack = say(" 👍\n");
    const rows = derive(chat([ask, ack], [run("r1", "m1")]));
    expect(only(rows, "user")).toMatchObject([{ messageId: "m1", reaction: { emoji: "👍", by: ack.id, at: ack.startedAt } }]);
    expect(only(rows, "assistant")).toEqual([]);
  });

  it("✅ and 👀 fold the same way; any other lone emoji stays a message", () => {
    for (const emoji of ["✅", "👀"]) {
      const rows = derive(chat([user("m1", "Go ahead."), say(emoji)], [run("r1", "m1")]));
      expect(only(rows, "user")[0]?.reaction?.emoji).toBe(emoji);
    }
    const rows = derive(chat([user("m1", "Go ahead."), say("🎉")], [run("r1", "m1")]));
    expect(only(rows, "user")[0]?.reaction).toBeUndefined();
    expect(texts(rows)).toEqual(["🎉"]);
  });

  it("not first: after the Bot's own words it stays a message", () => {
    const rows = derive(chat([user("m1", "Send it."), say("Sending the drafts now."), say("👍")], [run("r1", "m1")]));
    expect(only(rows, "user")[0]?.reaction).toBeUndefined();
    expect(texts(rows)).toEqual(["Sending the drafts now.", "👍"]);
  });

  it("mid-turn: after a tool call (and its words) it stays a message", () => {
    const rows = derive(chat([user("m1", "Send it."), tool(), say("Found 3 notes."), say("👍")], [run("r1", "m1")]));
    expect(only(rows, "user")[0]?.reaction).toBeUndefined();
    expect(texts(rows)).toEqual(["Found 3 notes.", "👍"]);
  });

  it("after a tool call: the turn's first output was the tool, so it stays a message", () => {
    const rows = derive(chat([user("m1", "Send it."), tool(), say("👍")], [run("r1", "m1")]));
    expect(only(rows, "user")[0]?.reaction).toBeUndefined();
    expect(texts(rows)).toEqual(["👍"]);
  });

  it("with trailing text it is a message, not a reaction", () => {
    const rows = derive(chat([user("m1", "Send it."), say("👍 Sending now.")], [run("r1", "m1")]));
    expect(only(rows, "user")[0]?.reaction).toBeUndefined();
    expect(texts(rows)).toEqual(["👍 Sending now."]);
  });

  it("a turn that later says more: the 👍 still folds, the work and the later words render", () => {
    const rows = derive(chat([user("m1", "Run this every week."), say("👍"), tool(), say("Done: it runs on Sundays at 9 PM.")], [run("r1", "m1")]));
    expect(only(rows, "user")[0]?.reaction?.emoji).toBe("👍");
    expect(texts(rows)).toEqual(["Done: it runs on Sundays at 9 PM."]);
    // The turn's first bot row carries the Bot's header (the 👍 took none of it).
    const firstBot = rows.find((row) => "header" in row);
    expect(firstBot && "header" in firstBot ? firstBot.header : null).not.toBeNull();
    expect(only(rows, "worked")).toHaveLength(1);
  });

  it("thinking before it isn't output: the 👍 still folds", () => {
    const rows = derive(chat([user("m1", "Send it."), think(), say("👍")], [run("r1", "m1")]));
    expect(only(rows, "user")[0]?.reaction?.emoji).toBe("👍");
    expect(texts(rows)).toEqual([]);
  });

  it("while it streams with nothing after it, it waits (neither a pill nor a bubble); words that follow make it a message", () => {
    const streaming = derive(chat([user("m1", "Send it."), say("👍", { streaming: true, status: "running" })], [run("r1", "m1", "running")], true));
    expect(only(streaming, "user")[0]?.reaction).toBeUndefined();
    expect(texts(streaming)).toEqual([]);
    const grew = derive(chat([user("m1", "Send it."), say("👍 Sending", { streaming: true, status: "running" })], [run("r1", "m1", "running")], true));
    expect(texts(grew)).toEqual(["👍 Sending"]);
    // A tool started after it: the 👍 is done, it folds.
    const moved = derive(chat([user("m1", "Send it."), say("👍", { streaming: true, status: "running" }), tool({ status: "running" })], [run("r1", "m1", "running")], true));
    expect(only(moved, "user")[0]?.reaction?.emoji).toBe("👍");
  });

  it("each turn folds onto its own message", () => {
    const rows = derive(
      chat(
        [user("m1", "Send it."), say("👍"), user("m2", "And the other one.", { runId: "r2" }), say("Which one?", { runId: "r2" })],
        [run("r1", "m1"), run("r2", "m2")],
      ),
    );
    expect(only(rows, "user").map((row) => row.reaction?.emoji ?? null)).toEqual(["👍", null]);
    expect(texts(rows)).toEqual(["Which one?"]);
  });

  it("after another agent's message or a handoff it stays a message", () => {
    const agent = derive(chat([user("m1", "Check this.", { createdBy: "agent", senderThreadId: "thread-x" }), say("👍")], [run("r1", "m1")]));
    expect(only(agent, "user")[0]?.reaction).toBeUndefined();
    expect(texts(agent)).toEqual(["👍"]);

    const record = {
      id: "ho_0000000000000001",
      key: "handoff:reply-1:0",
      source: { botId: "research-analyst", identity: "aaaaaaaaaaaa", threadId: "thread-a", itemId: "reply-1", index: 0, runId: "ra" },
      target: { botId: "inbox-concierge", identity: "bbbbbbbbbbbb", threadId: "t1" },
      chain: { rootKind: "owner", hop: 1 },
      task: "Draft an email to Ana.",
      context: "",
      files: [],
      reply: true,
      removed: 0,
      state: "working",
      reason: null,
      consent: { by: "tap", at: T0 },
      delivery: { messageId: "m-delivered", attempt: 1, nonce: "a3f9c21e", runId: "r1", reservedAt: T0, startedAt: T0, files: [], withdrawn: [], baseline: 0 },
      answer: null,
      createdAt: T0,
      updatedAt: T0,
    } as unknown as HandoffRecord;
    const handed = derive(chat([user("m-delivered", "envelope", { creationSource: "server", senderThreadId: "thread-a" }), say("👍")], [run("r1", "m-delivered")]), {
      handoffs: { delivered: deliveredMessages([record]), origin: () => "handoff", nameOf: (id) => id, answers: new Map() },
    });
    expect(only(handed, "peer")).toHaveLength(1);
    expect(texts(handed)).toEqual(["👍"]);
  });

  it("keeps the owner's row identity while nothing changes", () => {
    const deriver = createBotFeedDeriver();
    const view = chat([user("m1", "Send it."), say("👍")], [run("r1", "m1")]);
    const opts = { expandedRunIds: new Set<string>(), now: Date.parse(T0), locale: "en-US", timeZone: "UTC" };
    const first = only(deriver(view, opts), "user")[0];
    const second = only(deriver({ ...view }, opts), "user")[0];
    expect(second).toBe(first);
  });
});

describe("a failed run never goes quiet (review g3 note 1)", () => {
  const RAW = "Error: spawn /home/someone/.local/bin/claude ENOENT\n    at ChildProcess._handle.onexit (node:internal/child_process:286:19)\n    sk-ant-api03-abcdefghijklmnopqrstuvwxyz";
  const failed = (items: ReadonlyArray<ChatItem>, lastError: string | null) => {
    const view = chat(items, [run("r1", "m1", "failed")]);
    return { ...view, activity: { ...view.activity, runStatus: "failed", lastError } } as ThreadChatView;
  };
  const errors = (rows: ReadonlyArray<BotFeedRow>) => only(rows, "error");

  it("a lone 👍 then a run that failed with only the chat's last error: the pill and a plain failure card", () => {
    const rows = derive(failed([user("m1", "Send it."), say("👍")], RAW));
    expect(only(rows, "user")[0]?.reaction?.emoji).toBe("👍");
    expect(errors(rows)).toMatchObject([{ key: "error:run:r1", runId: "r1", title: "Something went wrong", message: "It stopped before it finished. Trying again usually works.", details: null, canRetry: true, action: "retry" }]);
    // Plain words only: no stack, token or path from the raw error.
    expect(JSON.stringify(errors(rows))).not.toMatch(/ENOENT|sk-ant|\/home|node:internal|T3|thread/u);
    expect(rows.at(-1)?.kind).toBe("error");
    expect(only(rows, "chip").map((chip) => chip.tag)).not.toContain("no-reply");
  });

  it("without the 👍 too, and a sign-in failure says so", () => {
    expect(errors(derive(failed([user("m1", "Send it.")], RAW)))).toHaveLength(1);
    const signIn = errors(derive(failed([user("m1", "Send it.")], "Claude could not authenticate. For subscription login, run `claude auth login`."), { signInTo: "Amazon Bedrock" }));
    expect(signIn).toMatchObject([{ title: "Sign in again", message: "Sign in to Amazon Bedrock again, then try again.", canRetry: false, action: "sign-in" }]);
  });

  it("not when the run has its own error card, didn't fail, or there is no error", () => {
    const card = item("error", { status: "failed", message: "Overloaded", failureClass: "provider_error", code: null, retryable: true, retry: null, resetAt: null });
    expect(errors(derive(failed([user("m1", "Send it."), card], RAW))).map((row) => row.key)).toEqual([`error:${card.id}`]);
    expect(errors(derive(failed([user("m1", "Send it."), say("👍")], null)))).toEqual([]);
    const completed = chat([user("m1", "Send it."), say("👍")], [run("r1", "m1")]);
    expect(errors(derive({ ...completed, activity: { ...completed.activity, lastError: RAW } } as ThreadChatView))).toEqual([]);
  });
});
