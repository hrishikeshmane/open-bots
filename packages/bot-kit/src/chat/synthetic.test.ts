/**
 * Shapes only real providers produce (the fake agent cannot): built as the adapter's plain chat
 * view and run through the deriver (review round 1, item 12; docs/build/chat-fidelity-gaps.md).
 */
import type { ChatItem, ChatPendingApproval, ChatPendingQuestion, ThreadChatView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import { INTRO_MARKER, introIds, introMessage } from "../bots/intro.ts";
import { createBotFeedDeriver } from "./feed.ts";
import type { BotFeedRow, FeedOptions } from "./feedRows.ts";
import { foldsWithTurn, NO_DETAIL, NO_REPLY_TEXT } from "./feedRules.ts";
import { answeredInChat } from "./questions.ts";
import { CODEX_READ_ONLY_SHELL_NOTE } from "./shellWrites.ts";

const T0 = "2026-10-14T10:00:00.000Z";
const pad = (value: number) => String(value).padStart(2, "0");
/** T0 plus `seconds`, as an ISO string (no Date construction in Effect-linted code). */
const at = (seconds: number) => `2026-10-14T${pad(10 + Math.floor(seconds / 3_600))}:${pad(Math.floor((seconds % 3_600) / 60))}:${pad(seconds % 60)}.000Z`;

let position = 0;
function item<K extends ChatItem["kind"]>(kind: K, fields: Partial<Extract<ChatItem, { kind: K }>> & Record<string, unknown> = {}): ChatItem {
  position += 1;
  return {
    id: `i${position}`,
    type: kind,
    status: "completed",
    title: null,
    runId: "r1",
    providerTurnId: "pt1",
    nativeId: null,
    parentItemId: null,
    position,
    visibility: "local",
    startedAt: at(position),
    completedAt: at(position + 1),
    updatedAt: at(position + 1),
    kind,
    ...fields,
  } as unknown as ChatItem;
}

const user = (text: string, extra: Record<string, unknown> = {}) =>
  item("user", { messageId: `m-${text}`, text, attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null, ...extra });
const tool = (toolName: string, extra: Record<string, unknown> = {}) =>
  item("tool", { toolName, t3Tool: null, t3ToolLabel: null, toolSource: null, input: { kind: "object", value: {} }, outputFailed: false, outputOmitted: false, outputIds: {}, htmlRender: null, ...extra });
const say = (text: string) => item("assistant", { messageId: `a-${text}`, text, streaming: false, attachments: [] });
/** The owner's message "m" that starts the default run (made without `item`, so no later item's time moves). */
const OWNER_MESSAGE = { id: "u-m", type: "user", kind: "user", status: "completed", title: null, runId: "r1", providerTurnId: "pt1", nativeId: null, parentItemId: null, position: 0, visibility: "local", startedAt: T0, completedAt: T0, updatedAt: T0, messageId: "m", text: "go", attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null } as unknown as ChatItem;

function chat(items: ReadonlyArray<ChatItem>, overrides: Partial<ThreadChatView> = {}): ThreadChatView {
  return {
    threadId: "t1",
    projectId: "p1",
    title: "Bot",
    model: { instanceId: "claude-bots", model: "claude" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    sync: { status: "live", error: null },
    history: { hasMore: false, loading: false, error: null },
    // The run's message is "m": a card offers "Allow this session" only when the chat shows that message
    // as the owner's (user("m") below; never by default, security r1 HIGH-1).
    runs: [{ id: "r1", ordinal: 1, status: "completed", userMessageId: "m", requestedAt: T0, startedAt: T0, completedAt: at(60), workStartedAt: T0, queueHeld: false }],
    activity: { working: false, workStartedAt: null, runStatus: "completed", activeRunId: null, interruptibleRunId: null, lastError: null },
    items,
    pending: { approvals: [], questions: [] },
    requests: [],
    queue: { messages: [], held: false, canPromoteToSteer: false },
    capabilities: { steer: false, queue: true },
    ...overrides,
  } as ThreadChatView;
}

const waiting = (base: ThreadChatView, pending: Partial<ThreadChatView["pending"]>): ThreadChatView => ({
  ...base,
  runs: [{ ...base.runs[0]!, status: "waiting", completedAt: null }],
  activity: { working: true, workStartedAt: T0, runStatus: "waiting", activeRunId: "r1", interruptibleRunId: "r1", lastError: null },
  pending: { approvals: [], questions: [], ...pending },
});

const approval = (overrides: Partial<ChatPendingApproval>): ChatPendingApproval => ({
  requestId: "req1",
  requestKind: "command",
  createdAt: T0,
  prompt: null,
  appName: null,
  options: null,
  nativeId: null,
  providerTurnId: "pt1",
  runId: "r1",
  live: true,
  ...overrides,
});

const options = (overrides: Partial<FeedOptions> = {}): FeedOptions => ({ expandedRunIds: new Set(["r1"]), now: Date.parse(T0), locale: "en-US", timeZone: "UTC", ...overrides });
const derive = (view: ThreadChatView, overrides: Partial<FeedOptions> = {}) => createBotFeedDeriver()(view, options(overrides));
const only = <K extends BotFeedRow["kind"]>(rows: ReadonlyArray<BotFeedRow>, kind: K) => rows.filter((row): row is Extract<BotFeedRow, { kind: K }> => row.kind === kind);
const steps = (rows: ReadonlyArray<BotFeedRow>) => only(rows, "steps").flatMap((row) => row.steps);

describe("real-provider shapes", () => {
  it("a bare connector name (ACP, no server) is a draft, never 'Run a command?' with session allow", () => {
    const send = tool("gmail_users_messages_send", {
      status: "running",
      nativeId: "call-9",
      input: { kind: "object", value: { to: "Lilet Park <l@n.example>", subject: "Re: Q4", body: "Hi Lilet" } },
    });
    const rows = derive(waiting(chat([user("send it"), send]), { approvals: [approval({ nativeId: "call-9", prompt: "Hi Lilet" })] }));
    expect(only(rows, "approval")).toEqual([]);
    expect(only(rows, "draft")[0]).toMatchObject({ draft: { kind: "email", title: "New email", body: "Hi Lilet" } });
  });

  it("a bare non-outbound connector approval offers no session allow", () => {
    const create = tool("notion_pages_create", { status: "running", nativeId: "call-3" });
    const card = only(derive(waiting(chat([create]), { approvals: [approval({ nativeId: "call-3" })] })), "approval")[0]!;
    expect(card.connector).toBe(true);
    expect(card.actions.map((action) => action.decision)).toEqual(["accept", "decline"]);
  });

  it("Codex app-server mcp-elicitation (unmatched native id, maybe acceptAlways) fails closed", () => {
    const call = tool("notes.create_note", { status: "running", nativeId: "call-1" });
    const pending = approval({
      requestKind: "mcp-elicitation",
      nativeId: "mcp-elicitation:notes",
      appName: "notes",
      options: [
        { decision: "accept", label: "Approve", warning: null },
        { decision: "acceptForSession", label: "Approve for session", warning: null },
        { decision: "acceptAlways", label: "Always", warning: null },
        { decision: "decline", label: "Decline", warning: null },
      ],
    });
    const card = only(derive(waiting(chat([call]), { approvals: [pending] })), "approval")[0]!;
    expect(card.actions.map((action) => action.decision)).toEqual(["accept", "decline"]);
    expect(card.title).toBe("Let notes act?");
  });

  it("a codex-acp MCP approval form (user_input_request, empty schema) is an Allow once / Deny card", () => {
    const call = tool("connectors.slack_chat_post_message", { status: "running", nativeId: "call-2", input: { kind: "object", value: { channel: "#ops", text: "Shipped" } } });
    const question: ChatPendingQuestion = { requestId: "q1", createdAt: T0, questions: [], dismissible: false, nativeId: "sess-1:elicitation:0", runId: "r1", live: true };
    const rows = derive(waiting(chat([call]), { questions: [question] }));
    expect(only(rows, "question")).toEqual([]);
    const card = only(rows, "approval")[0]!;
    expect(card).toMatchObject({ via: "question", connector: true, answers: { allow: {}, deny: null } });
    expect(card.actions.map((action) => [action.decision, action.label])).toEqual([
      ["accept", "Allow once"],
      ["decline", "Deny and stop"],
    ]);
  });

  it("an answered approval form reads as the approval, not as its fields", () => {
    const boolean = (id: string, header: string) => ({ id, header, question: "Allow the connectors server to run slack_chat_post_message?", options: [{ label: "true", description: "Yes", value: "true" }, { label: "false", description: "No", value: "false" }], multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null });
    const answered = item("question", { requestId: "q2", nativeId: "sess-1:elicitation:1", questions: [boolean("approved", "Approved"), boolean("persist", "Remember")], answers: { approved: "true", persist: "false" } });
    expect(only(derive(chat([answered])), "outcome")[0]).toMatchObject({ icon: "allowed", text: "Allowed once" });
    const denied = item("question", { requestId: "q3", nativeId: "sess-1:elicitation:2", questions: [boolean("approved", "Approved")], answers: { approved: "false" } });
    expect(only(derive(chat([denied])), "outcome")[0]).toMatchObject({ icon: "denied", text: "Denied" });
  });

  it("a question another tab or device answered first says so here, with the answer that was used", () => {
    const choice = (id: string, header: string, labels: ReadonlyArray<string>) => ({ id, header, question: `${header}?`, options: labels.map((label) => ({ label, description: "", value: label })), multiSelect: false, allowCustomAnswer: false, required: true, initialAnswer: null });
    const questions = [choice("venue", "Venue", ["Lisbon", "Porto"]), choice("days", "Days", ["Two", "Three"])];
    const answered = item("question", { requestId: "q-race", questions, answers: { venue: "Porto", days: "Two" } });
    const outcome = (answersSentHere?: ReadonlyMap<string, Readonly<Record<string, string | ReadonlyArray<string>>>>) => only(derive(chat([OWNER_MESSAGE, answered]), answersSentHere ? { answersSentHere } : {}), "outcome")[0];
    // This tab sent Lisbon; the server took the other tab's Porto: the line says it, and the answer used.
    const lost = outcome(new Map([["q-race", { venue: "Lisbon", days: "Two" }]]));
    expect(lost).toMatchObject({ icon: "answered", text: "Answered elsewhere first", detail: "Venue: Porto · Days: Two" });
    // It is news here: it stays in view, never folded away with the finished turn.
    expect(foldsWithTurn(lost!)).toBe(false);
    // The tab whose answer was used, and one that sent nothing, read the usual line (which folds).
    const won = outcome(new Map([["q-race", { days: "Two", venue: "Porto" }]]));
    expect(won).toMatchObject({ text: "You answered", detail: "Venue: Porto · Days: Two" });
    expect(foldsWithTurn(won!)).toBe(true);
    expect(outcome()).toMatchObject({ text: "You answered" });
    // Several picks: the same ones in another order are the same answer.
    const many = { ...questions[0]!, id: "places", header: "Places", multiSelect: true };
    const picked = item("question", { requestId: "q-many", questions: [many], answers: { places: ["Lisbon", "Porto"] } });
    const line = (sent: ReadonlyArray<string>) => only(derive(chat([OWNER_MESSAGE, picked]), { answersSentHere: new Map([["q-many", { places: sent }]]) }), "outcome")[0]!.text;
    expect(line(["Porto", "Lisbon"])).toBe("You answered");
    expect(line(["Porto"])).toBe("Answered elsewhere first");
    // The losing tab's refused answer shows no refusal once the chat holds the answer used.
    expect(answeredInChat(chat([OWNER_MESSAGE, answered]).items, "q-race")).toBe(true);
    expect(answeredInChat(chat([OWNER_MESSAGE, item("question", { requestId: "q-open", questions, answers: null })]).items, "q-open")).toBe(false);
    expect(answeredInChat(chat([OWNER_MESSAGE, answered]).items, "q-other")).toBe(false);
  });

  it("a recovered retry says nothing, a stopped one names the service, a failed one is a card, a live one the pending label", () => {
    const recovered = item("error", { failureClass: "provider_error", message: "529 overloaded", code: null, retryable: true, resetAt: null, retry: { attempt: 2, maxAttempts: 5 } });
    const rows = derive(chat([OWNER_MESSAGE, recovered, say("Done.")]), { signInTo: "Claude" });
    expect(only(rows, "error")).toEqual([]);
    expect(steps(rows)).toEqual([]);
    const stopped = item("error", { status: "interrupted", failureClass: "provider_error", message: "529 overloaded", code: null, retryable: true, resetAt: null, retry: { attempt: 2, maxAttempts: 5 } });
    expect(steps(derive(chat([OWNER_MESSAGE, stopped]), { signInTo: "Claude" })).map((step) => step.label)).toEqual(["Stopped trying to reach Claude"]);
    const failed = item("error", { status: "failed", failureClass: "provider_error", message: "529", code: null, retryable: true, resetAt: null, retry: { attempt: 5, maxAttempts: 5 } });
    expect(only(derive(chat([failed])), "error")[0]?.title).toBe("Something went wrong after 5/5 retries");
    const live = item("error", { status: "running", failureClass: "provider_error", message: "529", code: null, retryable: true, resetAt: null, retry: { attempt: 2, maxAttempts: 5 } });
    expect(derive(waiting(chat([live]), {})).at(-1)).toMatchObject({ kind: "pending", label: "Retrying (2/5)" });
  });

  it("a retry on a sign-in refusal says Sign in again at the first one, not after ten (QA v0.4 bug 11)", () => {
    const retrying = (code: string, message = "Claude API 403.") => item("error", { status: "running", failureClass: "provider_error", message, code, retryable: true, resetAt: null, retry: { attempt: 1, maxAttempts: 10 } });
    const rows = derive(waiting(chat([OWNER_MESSAGE, retrying("api_error_403")]), {}), { signInTo: "Amazon Bedrock" });
    expect(only(rows, "error")).toEqual([expect.objectContaining({ title: "Sign in again", message: "Sign in to Amazon Bedrock again. It keeps retrying until you do or press Stop.", canRetry: false })]);
    expect(rows.at(-1)).toMatchObject({ kind: "pending", label: "Sign-in needed" });
    expect(only(derive(waiting(chat([OWNER_MESSAGE, retrying("api_error_401")]), {})), "error")).toHaveLength(1);
    // Other retries stay the pending label; a 403 for a model the account can't use is not a sign-in.
    expect(only(derive(waiting(chat([OWNER_MESSAGE, retrying("api_error_529")]), {})), "error")).toEqual([]);
    expect(only(derive(waiting(chat([OWNER_MESSAGE, retrying("api_error_403", "You don't have access to the model with the specified model ID.")]), {})), "error")).toEqual([]);
    // The server's signed-out error is a sign-in too, whatever its code.
    const signedOut = item("error", { status: "failed", failureClass: "provider_error", message: "Claude could not authenticate. For subscription login, run `claude auth login` on this environment's machine, then start a new thread.", code: null, retryable: null, resetAt: null, retry: null });
    expect(only(derive(failedRun(chat([OWNER_MESSAGE, signedOut])), { signInTo: "Amazon Bedrock" }), "error")[0]).toMatchObject({ title: "Sign in again", message: "Sign in to Amazon Bedrock again, then try again." });
  });

  // Fresh-install QA FI-02/FI-12, as real Claude on Bedrock records it: the API error as the run's
  // reply ("invalid.." with Claude's doubled period), then T3's generic failure (api_error_400).
  const bedrockModelError = () => [
    user("Hi"),
    say("API Error (claude-haiku-4-5): 400 The provided model identifier is invalid.."),
    item("error", { status: "failed", failureClass: "provider_error", message: "Claude gave up after repeated API errors.", code: "api_error_400", retryable: null, resetAt: null, retry: null }),
  ];
  const failedRun = (view: ThreadChatView): ThreadChatView => ({ ...view, runs: [{ ...view.runs[0]!, status: "failed", model: "claude-haiku-4-5" }] });

  it("a model this account can't use: a plain card naming it, the raw error folded, never the Bot's words (FI-02)", () => {
    const rows = derive(failedRun(chat(bedrockModelError())));
    expect(only(rows, "assistant")).toEqual([]);
    expect(only(rows, "error")).toEqual([
      expect.objectContaining({
        title: "This model isn't available on your account",
        message: "It couldn't reply on this model: your provider doesn't offer it here. Pick another one.",
        details: "API Error (claude-haiku-4-5): 400 The provided model identifier is invalid..",
        action: "switch-model",
        model: "claude-haiku-4-5",
        runId: "r1",
      }),
    ]);
  });

  it("the intro's own failed turn offers no Try again: Restart intro starts it with its own ids (FI-12)", () => {
    const intro = introIds("t1").messageId;
    const view = failedRun(chat(bedrockModelError()));
    const rows = derive({ ...view, runs: [{ ...view.runs[0]!, userMessageId: intro }] });
    expect(only(rows, "error")[0]).toMatchObject({ action: "switch-model", canRetry: false });
    // Any other run keeps it.
    expect(only(derive(view), "error")[0]).toMatchObject({ canRetry: true });
  });

  it("any other API error: Try again in plain words, the raw reply folded under it (FI-12)", () => {
    const items = [
      user("Hi"),
      say("API Error: 500 Internal server error"),
      item("error", { status: "failed", failureClass: "provider_error", message: "Claude gave up after repeated API errors.", code: "api_error_500", retryable: null, resetAt: null, retry: null }),
    ];
    const rows = derive(failedRun(chat(items)));
    expect(only(rows, "assistant")).toEqual([]);
    expect(only(rows, "error")[0]).toMatchObject({ title: "Something went wrong", message: "It stopped before it finished. Trying again usually works.", details: "API Error: 500 Internal server error", action: "retry", canRetry: true });
    // A real answer the run went on from (a tool after it) stays the Bot's, whatever it mentions.
    const answered = derive(failedRun(chat([user("Hi"), say("The API Error page says 500."), tool("Read"), items[2]!])));
    expect(only(answered, "assistant").map((row) => row.text)).toEqual(["The API Error page says 500."]);
    expect(only(answered, "error")[0]).toMatchObject({ details: "Claude gave up after repeated API errors.", action: "retry" });
    // No card for the run (it didn't fail): the reply shows as it came.
    expect(only(derive(chat([user("Hi"), say("API Error: 500 Internal server error")])), "assistant")).toHaveLength(1);
  });

  it("a usage limit is a card with its reset time and no retry", () => {
    const limit = item("error", { status: "failed", failureClass: "usage_limit", message: "Weekly limit", code: null, retryable: false, resetAt: at(3_600), retry: null });
    expect(only(derive(chat([limit])), "error")[0]).toMatchObject({
      title: "Usage limit reached",
      message: "Your plan's limit is used up until Wed 11:00 AM.",
      details: "Weekly limit",
      action: "see-usage",
      canRetry: false,
      resetAt: at(3_600),
    });
  });

  it("each failure asks for one thing, in our words, the provider's under Details (chat-feel item 3)", () => {
    const failed = (extra: Record<string, unknown>) =>
      only(derive(chat([user("Hi"), item("error", { status: "failed", failureClass: "provider_error", message: "Provider turn failed.", code: "-32603", retryable: null, resetAt: null, retry: null, ...extra })]), { signInTo: "Claude" }), "error")[0];
    // What the fake agent's /fail variants send through ACP, as the real providers word them.
    expect(failed({ code: "-32000", message: "Authentication required" })).toMatchObject({ action: "sign-in", title: "Sign in again", canRetry: true, details: "Authentication required" });
    expect(failed({ message: "API Error (claude-haiku-4-5): 400 The provided model identifier is invalid." })).toMatchObject({ action: "switch-model" });
    expect(failed({ message: "Claude AI usage limit reached." })).toMatchObject({ action: "see-usage", message: "Your plan's limit is used up for now. Your usage shows when it resets.", canRetry: false });
    expect(failed({ message: "API Error: Connection error." })).toMatchObject({ action: "check-connection", title: "Couldn't reach Claude", canRetry: true });
    expect(failed({ message: "Fake agent: scripted failure" })).toMatchObject({ action: "retry", title: "Something went wrong", details: "Fake agent: scripted failure", canRetry: true });
    // Codex's dropped stream (T3's transport_error) is the connection too.
    expect(failed({ failureClass: "transport_error", code: null })).toMatchObject({ action: "check-connection" });
  });

  it("subagents are log lines; notifications, notices and routine runs are chips", () => {
    const view = chat([
      user("Morning scan", { scheduledTaskId: "task-1" }),
      item("subagent", { prompt: "Check the calendar\nthen the inbox", progress: null, result: "Two meetings", childThreadId: "child" }),
      item("notification", { source: "background_task", outcome: "completed", summary: "Build finished", detail: null }),
      item("notice", { message: "Context is 90% full" }),
      say("All set."),
    ]);
    const rows = derive(view, { routineTitles: new Map([["task-1", "Morning scan"]]) });
    expect(only(rows, "chip").map((chip) => [chip.icon, chip.text || chip.strong])).toEqual([
      ["routine", "Morning scan"],
      ["ok", "Build finished"],
      ["notice", "Context is 90% full"],
    ]);
    expect(only(rows, "user")).toEqual([]);
    expect(steps(rows).map((step) => step.label)).toEqual(["Asked a helper"]);
  });

  it("a fetched full input fills the draft and the live item keeps updating", () => {
    const big = tool("connectors.gmail_users_messages_send", { status: "running", nativeId: "c4", input: { kind: "truncated", preview: '{"to":"a@b"…' } });
    const pendingView = waiting(chat([big]), { approvals: [approval({ nativeId: "c4" })] });
    const before = only(derive(pendingView), "draft")[0]!;
    expect(before).toMatchObject({ needsFullInput: true, draft: { body: null } });
    const fullInputs = new Map([[big.id, { kind: "object" as const, value: { to: "a@b.example", subject: "Contract", body: "Long body" } }]]);
    const deriver = createBotFeedDeriver();
    const after = only(deriver(pendingView, options({ fullInputs })), "draft")[0]!;
    expect(after).toMatchObject({ needsFullInput: false, draft: { body: "Long body", subject: "Contract" } });
    // After Send the live item completes; the merged input must not freeze its status.
    const sent = { ...big, status: "completed" } as ChatItem;
    const settled = chat([sent, item("approval", { requestId: "req1", requestKind: "command", nativeId: "c4", prompt: null, appName: null, options: null })], {
      requests: [{ id: "req1", kind: "command", status: "resolved", decision: "accept" }],
    });
    const rows = deriver(settled, options({ fullInputs }));
    expect(steps(rows).find((step) => step.app?.label === "Gmail")?.status).toBe("ok");
    expect(only(rows, "outcome")[0]).toMatchObject({ icon: "sent", text: "Sent to a@b.example", detail: "Contract" });
  });

  it("text ordered after its tool keeps the provider's order", () => {
    const search = tool("Grep", { input: { kind: "object", value: { pattern: "TODO" } } });
    const rows = derive(chat([user("find todos"), search, say("Found three.")]));
    expect(rows.map((row) => row.kind)).toEqual(["caption", "user", "worked", "steps", "assistant"]);
  });

  it("never shows T3's 'Ran command' placeholder as the command to approve", () => {
    const placeholder = item("command", { title: "Ran command", command: "Ran command", program: null, exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "running", nativeId: "c5" });
    const card = only(derive(waiting(chat([placeholder]), { approvals: [approval({ nativeId: "c5", prompt: "Deploy the docs to staging" })] })), "approval")[0]!;
    expect(card).toMatchObject({ detail: "Deploy the docs to staging", detailIsCommand: false });
    const real = item("command", { title: "Ran command", command: "rm -rf ./tmp/exports", program: "rm", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "running", nativeId: "c6" });
    const realCard = only(derive(waiting(chat([OWNER_MESSAGE, real]), { approvals: [approval({ requestId: "r2", nativeId: "c6", prompt: "rm -rf ./tmp/exports" })] })), "approval")[0]!;
    expect(realCard).toMatchObject({ detail: "rm -rf ./tmp/exports", detailIsCommand: true });
    expect(realCard.actions.map((action) => action.label)).toEqual(["Allow once", "Deny"]);
  });

  it("a tool's log duration leaves out the wait for its approval", () => {
    const post = tool("connectors.slack_chat_post_message", { nativeId: "c8", startedAt: at(0), completedAt: at(131), input: { kind: "object", value: { channel: "#ops", text: "Hi" } } });
    const asked = item("approval", { requestId: "req8", requestKind: "command", nativeId: "c8", prompt: null, appName: null, options: null, startedAt: at(1), completedAt: at(129) });
    const rows = derive(chat([post, asked], { requests: [{ id: "req8", kind: "command", status: "resolved", decision: "accept" }] }));
    expect(steps(rows).find((step) => step.app?.label === "Slack")?.durationMs).toBe(2_000);
  });

  it("a declined connector step says what was not done, and is not a failure", () => {
    const post = tool("connectors.slack_chat_post_message", { status: "failed", nativeId: "c7", input: { kind: "object", value: { channel: "#team-ops", text: "Shipped" } } });
    const asked = item("approval", { status: "cancelled", requestId: "req7", requestKind: "command", nativeId: "c7", prompt: null, appName: null, options: null });
    const rows = derive(chat([post, asked], { requests: [{ id: "req7", kind: "command", status: "resolved", decision: "decline" }] }));
    expect(steps(rows).map((step) => [step.label, step.status])).toEqual([["Declined: post to #team-ops", "neutral"]]);
    expect(only(rows, "outcome")[0]).toMatchObject({ icon: "discarded", text: "Discarded the post to #team-ops", detail: null });
    expect(only(rows, "worked")[0]?.failed).toBe(false);
  });

  // Review round 2.
  it("a declined tool is one neutral line, whatever the tool (no 'Denied' line, no red dot)", () => {
    const unknown = tool("acme_crm_contacts_delete", { status: "failed", outputFailed: true, nativeId: "c10", input: { kind: "object", value: { id: "c-42" } } });
    const askedUnknown = item("approval", { status: "cancelled", requestId: "req10", requestKind: "command", nativeId: "c10", prompt: "acme_crm_contacts_delete", appName: null, options: null });
    const rm = item("command", { title: "Ran command", command: "rm -rf exports", program: "rm", exitCode: null, failed: true, outputOmitted: false, workspacePreparation: false, status: "failed", nativeId: "c11" });
    const askedRm = item("approval", { status: "cancelled", requestId: "req11", requestKind: "command", nativeId: "c11", prompt: "rm -rf exports", appName: null, options: null });
    const rows = derive(
      chat([unknown, askedUnknown, rm, askedRm], {
        requests: [
          { id: "req10", kind: "command", status: "resolved", decision: "decline" },
          { id: "req11", kind: "command", status: "resolved", decision: "decline" },
        ],
      }),
    );
    expect(steps(rows).map((step) => [step.label, step.mono, step.status])).toEqual([
      ["Declined: acme_crm_contacts_delete", null, "neutral"],
      // The refused command line, not just its program (QA-007).
      ["Declined", "rm -rf exports", "neutral"],
    ]);
    // A long or multi-line command shows its first line and expands to all of it.
    const long = item("command", { title: "Ran command", command: "find . -name '*.tmp' \\\n  -delete", program: "find", exitCode: null, failed: true, outputOmitted: false, workspacePreparation: false, status: "failed", nativeId: "c14" });
    const askedLong = item("approval", { status: "cancelled", requestId: "req14", requestKind: "command", nativeId: "c14", prompt: "find", appName: null, options: null });
    const longRows = derive(chat([long, askedLong], { requests: [{ id: "req14", kind: "command", status: "resolved", decision: "decline" }] }));
    expect(steps(longRows)[0]).toMatchObject({ label: "Declined", mono: "find . -name '*.tmp' \\", detail: "find . -name '*.tmp' \\\n  -delete" });
    expect(only(rows, "worked")[0]?.failed).toBe(false);
  });

  it("a live 'Ran command' approval with nothing concrete says so and is never allowed for the session", () => {
    const placeholder = item("command", { title: "Ran command", command: "Ran command", program: null, exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "running", nativeId: "c12" });
    const card = only(derive(waiting(chat([placeholder]), { approvals: [approval({ nativeId: "c12", prompt: "Ran command" })] })), "approval")[0]!;
    expect(card).toMatchObject({ detail: "A command. The Bot didn't share the exact line.", detailIsCommand: false });
    expect(card.actions.map((action) => action.decision)).toEqual(["accept", "decline"]);
  });

  it("a Claude Bot's card can be allowed for the session only for an edit, which the launcher keeps: a command, a web page and a file read are one at a time", () => {
    const actions = (call: ChatItem, requestKind: string) => only(derive(waiting(chat([OWNER_MESSAGE, call]), { approvals: [approval({ requestKind, nativeId: "c40", prompt: "Do it" })] })), "approval")[0]!.actions.map((action) => action.decision);
    const running = { status: "running", nativeId: "c40" };
    expect(actions(item("command", { ...running, title: "npm test", command: "npm test", program: "npm", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false }), "command")).toEqual(["accept", "decline"]);
    for (const [name, kind] of [["WebFetch", "command"], ["Read", "file-read"]] as const) expect(actions(tool(name, { ...running, input: { kind: "object", value: { url: "https://a.test/", file_path: "/a" } } }), kind), name).toEqual(["accept", "decline"]);
    expect(actions(item("file_change", { ...running, fileName: "a.md", paths: ["/bots/a.md"] }), "file-change")).toEqual(["accept", "acceptForSession", "decline"]);
  });

  it("a command that equals its title is still the command", () => {
    const tests = item("command", { title: "npm test", command: "npm test", program: "npm", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "running", nativeId: "c13" });
    const card = only(derive(waiting(chat([OWNER_MESSAGE, tests]), { approvals: [approval({ nativeId: "c13", prompt: "npm test" })] })), "approval")[0]!;
    expect(card).toMatchObject({ detail: "npm test", detailIsCommand: true });
    expect(card.actions.map((action) => action.decision)).toEqual(["accept", "decline"]);
  });

  it("codex-bots: the gate can withhold Allow this session (Allow once only) on a command it allows", () => {
    const tests = item("command", { title: "npm test", command: "npm test", program: "npm", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "running", nativeId: "c13" });
    const view = waiting({ ...chat([OWNER_MESSAGE, tests]), model: { instanceId: "codex-bots", model: "gpt" } }, { approvals: [approval({ requestId: "r13", nativeId: "c13", prompt: "npm test" })] });
    const requestId = view.pending.approvals[0]!.requestId;
    const card = (sessionRefused: ReadonlySet<string> | undefined) =>
      only(derive(view, { approvalGate: { verdicts: new Map([[requestId, null]]), ...(sessionRefused ? { sessionRefused } : {}) } }), "approval")[0]!;
    expect(card(undefined).actions.map((action) => action.decision)).toEqual(["accept", "acceptForSession", "decline"]);
    expect(card(new Set([requestId])).actions.map((action) => action.decision)).toEqual(["accept", "decline"]);
  });

  it("codex-bots: a command that would write says the shell is read-only, and still offers Allow and Deny (FI-11)", () => {
    const write = item("command", { title: "printf", command: "/bin/zsh -c 'printf hi > hello.txt'", program: "zsh", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "running", nativeId: "c21" });
    const read = item("command", { title: "cat", command: "/bin/zsh -c 'cat USER.md 2>/dev/null'", program: "zsh", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "running", nativeId: "c22" });
    const view = waiting({ ...chat([OWNER_MESSAGE, write, read]), model: { instanceId: "codex-bots", model: "gpt" } }, { approvals: [approval({ requestId: "r21", nativeId: "c21", prompt: "printf" }), approval({ requestId: "r22", nativeId: "c22", prompt: "cat" })] });
    const ids = view.pending.approvals.map((pending) => pending.requestId);
    const cards = only(derive(view, { approvalGate: { verdicts: new Map(ids.map((id) => [id, null])) } }), "approval");
    expect(cards.map((card) => card.note)).toEqual([CODEX_READ_ONLY_SHELL_NOTE, null]);
    expect(cards[0]!.actions.map((action) => action.decision)).toEqual(["accept", "acceptForSession", "decline"]);
    // The gate's refusal wins (Deny only, with why); a Claude Bot (no gate) gets no Codex note.
    const refused = only(derive(view, { approvalGate: { verdicts: new Map([[ids[0]!, "Outside the sandbox"], [ids[1]!, null]]) } }), "approval");
    expect(refused[0]!.note).toBe("Outside the sandbox");
    expect(only(derive(view), "approval").map((card) => card.note)).toEqual([null, null]);
  });

  it("codex-bots: an approved command nothing reported back, then no reply: the step says so and the turn's end is shown (RC3-03)", () => {
    // Later tests read times off the shared item counter: leave it where it was.
    const counter = position;
    const write = item("command", { title: "zsh", command: "/bin/zsh -c 'echo codex >> codex.txt'", program: "zsh", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "unreported", nativeId: "c31" });
    const asked = item("approval", { status: "completed", requestId: "req31", requestKind: "command", nativeId: "c31", prompt: "zsh", appName: null, options: null });
    const view = chat([user("append codex"), write, asked], { requests: [{ id: "req31", kind: "command", status: "resolved", decision: "accept" }] as never });
    const rows = derive(view);
    expect(steps(rows).find((step) => step.itemId === write.id)).toMatchObject({ label: "No result from", mono: "zsh", status: "neutral" });
    const chips = only(rows, "chip").filter((chip) => chip.tag === "no-reply");
    expect(chips.map((chip) => chip.text)).toEqual([NO_REPLY_TEXT]);
    // It closes the run: the last row.
    expect(rows.at(-1)).toMatchObject({ kind: "chip", tag: "no-reply" });
    // A reply, a run still working, a Stop or a failure: no such chip.
    const noChip = (next: ThreadChatView) => only(derive(next), "chip").filter((chip) => chip.tag === "no-reply");
    expect(noChip(chat([user("append codex"), write, asked, say("Done.")], { requests: view.requests }))).toEqual([]);
    expect(noChip(chat([user("append codex"), write, asked], { requests: view.requests, runs: [{ ...view.runs[0]!, status: "interrupted" }] }))).toEqual([]);
    expect(noChip(chat([user("append codex"), write, asked], { requests: view.requests, runs: [{ ...view.runs[0]!, status: "failed" }] }))).toEqual([]);
    expect(noChip(waiting(view, {}))).toEqual([]);
    // A run with nothing but the user's message (no work): nothing to say about it either.
    expect(noChip(chat([user("hello")]))).toEqual([]);
    position = counter;
  });

  it("codex-bots: the launcher's read of the rollout says how that command ended, like a failed Bash row (RC3-03)", () => {
    const counter = position;
    const write = item("command", { title: "zsh", command: "/bin/zsh -c 'echo codex >> codex.txt'", program: "zsh", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "unreported", nativeId: "c32" });
    const asked = item("approval", { status: "completed", requestId: "req32", requestKind: "command", nativeId: "c32", prompt: "zsh", appName: null, options: null });
    const view = chat([user("append codex"), write, asked, say("It did not work.")], { requests: [{ id: "req32", kind: "command", status: "resolved", decision: "accept" }] as never });
    const codexCalls = new Map([["c32", { kind: "command" as const, exitCode: 1, output: "/bin/zsh: codex.txt: Read-only file system" }]]);
    const row = steps(derive(view, { codexCalls, expandedRunIds: new Set(["r1"]) })).find((step) => step.itemId === write.id);
    expect(row).toMatchObject({ label: "Ran", mono: "zsh", status: "fail" });
    expect(row?.detail).toBe("/bin/zsh -c 'echo codex >> codex.txt'\n\nExit code 1\n/bin/zsh: codex.txt: Read-only file system");
    // An exit 0 reads as done; no answer (or none yet) keeps "No result from".
    expect(steps(derive(view, { codexCalls: new Map([["c32", { kind: "command" as const, exitCode: 0, output: null }]]), expandedRunIds: new Set(["r1"]) })).find((step) => step.itemId === write.id)).toMatchObject({ label: "Ran", status: "ok" });
    expect(steps(derive(view, { codexCalls: new Map([["c32", { kind: "command" as const, exitCode: null, output: null }]]), expandedRunIds: new Set(["r1"]) })).find((step) => step.itemId === write.id)).toMatchObject({ label: "No result from", status: "neutral" });
    position = counter;
  });

  it("a call Claude Code refused before it started reads \"Couldn't run\" once its full item says so, and its fold says it too", () => {
    const counter = position;
    const touch = item("command", { title: "touch", command: "touch notes.md", program: "touch", exitCode: null, failed: true, outputOmitted: true, workspacePreparation: false, status: "failed", nativeId: "t1" });
    const view = chat([user("make a note"), touch, say("I couldn't run it.")]);
    const step = (options: Record<string, unknown>) => steps(derive(view, { expandedRunIds: new Set(["r1"]), ...options })).find((row) => row.itemId === touch.id);
    // Before the read (or when the read says it ran): the words it always had.
    expect(step({})).toMatchObject({ label: "Ran", mono: "touch", status: "fail" });
    expect(step({ neverRan: new Set(["other"]) })).toMatchObject({ label: "Ran" });
    expect(step({ neverRan: new Set([touch.id]) })).toMatchObject({ label: "Couldn't run", mono: "touch", status: "fail", refused: true });
    position = counter;
  });

  it("codex-bots: a patch's card names its files from the rollout (T3 has no item while it asks, CP-03), and its step counts both (CP-06)", () => {
    const counter = position;
    const paths = ["/bots/scout/USER.md", "/bots/scout/MEMORY.md"];
    const asking = waiting(chat([OWNER_MESSAGE]), { approvals: [approval({ requestId: "r41", requestKind: "file-change", nativeId: "p41", prompt: null })] });
    const codexCalls = new Map([["p41", { kind: "file-change" as const, paths }], ["p42", { kind: "file-change" as const, paths }]]);
    const card = only(derive(asking, { codexCalls }), "approval")[0]!;
    expect(card).toMatchObject({ title: "Change files?", detail: paths.join("\n"), detailIsCommand: false });
    expect(card.request).toMatchObject({ inputLabel: "Files", input: paths.join("\n") });
    // Control: without the launcher's read the card names only what the run was for.
    expect(only(derive(asking), "approval")[0]!.detail).toBe("A file change for “go”. The Bot didn't share the exact details.");
    // The completed change: T3's item keeps only the first file; the step names and counts both.
    const edited = item("file_change", { fileName: "/bots/scout/USER.md", paths: ["/bots/scout/USER.md"], additions: null, deletions: null, nativeId: "p42" });
    const done = chat([OWNER_MESSAGE, edited]);
    expect(steps(derive(done, { expandedRunIds: new Set(["r1"]) })).find((step) => step.itemId === edited.id)).toMatchObject({ mono: "USER.md", files: ["/bots/scout/USER.md"] });
    expect(steps(derive(done, { codexCalls, expandedRunIds: new Set(["r1"]) })).find((step) => step.itemId === edited.id)).toMatchObject({ label: "Edited", mono: "USER.md +1", detail: paths.join("\n"), files: paths });
    position = counter;
  });

  it("an unknown MCP tool, even with a concrete input, is Allow once / Deny", () => {
    const call = tool("acme_crm_contacts_delete", { status: "running", nativeId: "c14", input: { kind: "object", value: { query: "c-42" } } });
    const card = only(derive(waiting(chat([call]), { approvals: [approval({ nativeId: "c14", prompt: "acme_crm_contacts_delete" })] })), "approval")[0]!;
    expect(card.actions.map((action) => action.decision)).toEqual(["accept", "decline"]);
  });

  it("an approval form that would remember the permission can only be denied, and says why", () => {
    const call = tool("connectors.slack_chat_post_message", { status: "running", nativeId: "c15", input: { kind: "object", value: { channel: "#ops", text: "Shipped" } } });
    const boolean = { options: [{ label: "true", description: "true", value: "true" }, { label: "false", description: "false", value: "false" }], multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null };
    const question: ChatPendingQuestion = {
      requestId: "q15",
      createdAt: T0,
      questions: [
        { id: "approve", header: "Approve", question: "Run slack_chat_post_message?", ...boolean },
        { id: "persist", header: "Persist", question: "Remember", ...boolean, options: [{ label: "session", description: "session", value: "session" }, { label: "always", description: "always", value: "always" }] },
      ],
      dismissible: false,
      nativeId: "sess-1:elicitation:4",
      runId: "r1",
      live: true,
    };
    const card = only(derive(waiting(chat([call]), { questions: [question] })), "approval")[0]!;
    expect(card).toMatchObject({ via: "question", answers: { allow: null, deny: null }, note: "This form would remember the permission, so it can't be allowed from here." });
    expect(card.actions.map((action) => [action.decision, action.label])).toEqual([["decline", "Deny and stop"]]);
  });
});

describe("the creation intro (bots/intro.ts)", () => {
  const text = introMessage({ spec: { requiredConnectors: [] }, driver: "claudeAgent", granted: [] });
  const kinds = (rows: ReadonlyArray<BotFeedRow>) => rows.map((row) => row.kind);
  /** The intro as open-bots sends it into thread t1: its fixed message id (introIds). */
  const intro = (extra: Record<string, unknown> = {}) => user(text, { messageId: introIds("t1").messageId, ...extra });

  it("shows nothing for it (no chip: the reply says it, simplify-v04 change 2), never the owner's bubble; the reply keeps the Bot's header", () => {
    const rows = derive(chat([intro(), say("I'm your new Bot. A few questions first.")]), { expandedRunIds: new Set() });
    expect(kinds(rows)).toEqual(["caption", "assistant"]);
    expect(only(rows, "chip")).toEqual([]);
    expect(only(rows, "assistant")[0]!.header).not.toBeNull();
    expect(only(rows, "user")).toEqual([]);
  });

  it("counts only an unattributed message: one from another agent or the server stays a bubble, named", () => {
    for (const [extra, attribution] of [
      [{ createdBy: "agent" }, "Sent by another agent"],
      [{ senderThreadId: "t-other" }, "Sent by another agent"],
      [{ creationSource: "server" }, "Sent by the server"],
    ] as const) {
      const rows = derive(chat([intro(extra)]));
      expect(only(rows, "chip"), JSON.stringify(extra)).toEqual([]);
      expect(only(rows, "user")[0], JSON.stringify(extra)).toMatchObject({ text, attribution });
    }
  });

  it("hides a restarted intro (its own attempt id) the same way (RC-17)", () => {
    const again = introMessage({ spec: { requiredConnectors: [] }, driver: "claudeAgent", granted: [] });
    const rows = derive(chat([intro(), user(again, { messageId: introIds("t1", 2).messageId })]), { expandedRunIds: new Set() });
    expect(only(rows, "chip")).toEqual([]);
    expect(only(rows, "user")).toEqual([]);
  });

  it("is only the message with this thread's intro id: the owner typing the whole intro, or another thread's id, stays a bubble", () => {
    for (const messageId of ["m-owner-typed-it", introIds("t-other").messageId, introIds("t-other", 2).messageId]) {
      const rows = derive(chat([user(text, { messageId })]));
      expect(only(rows, "chip"), messageId).toEqual([]);
      expect(only(rows, "user")[0], messageId).toMatchObject({ text, attribution: null });
    }
  });

  it("leaves a message that only quotes the marker alone", () => {
    const rows = derive(chat([user(`What does ${INTRO_MARKER} mean?`)]));
    expect(only(rows, "chip")).toEqual([]);
    expect(only(rows, "user")).toHaveLength(1);
  });
});

// After every other describe: these items move the shared clock (`at(position)`) no earlier test reads.
describe("a turn the provider fails (QA-2 B4)", () => {
  const failedRun = (view: ThreadChatView): ThreadChatView => ({ ...view, runs: [{ ...view.runs[0]!, status: "failed", model: "claude-haiku-4-5" }] });

  it("a failure that wasn't an API call's (no api_error code) leaves the last reply the Bot's", () => {
    const transport = item("error", { status: "failed", failureClass: "transport_error", message: "The connection dropped.", code: null, retryable: null, resetAt: null, retry: null });
    expect(only(derive(failedRun(chat([user("Hi"), say("Here's the plan."), transport]))), "assistant").map((row) => row.text)).toEqual(["Here's the plan."]);
  });

  // QA-2 B4 (F3), as real Claude 2.1.296 records a 404 from the Anthropic API (stub run): its own
  // sentence as the run's reply, no "API Error" in it, then T3's generic failure (api_error_404).
  const notFound = (reply: string) => [
    user("Hello, what can you do?"),
    say(reply),
    item("error", { status: "failed", failureClass: "provider_error", message: "Claude gave up after repeated API errors.", code: "api_error_404", retryable: null, resetAt: null, retry: null }),
  ];
  const claude404 = "There's an issue with the selected model (claude-nope-9). It may not exist or you may not have access to it.";

  it("a failed run's last reply on an API failure is the provider's, never the Bot's words: the model card with the switch, no Try again on it (QA-2 B4)", () => {
    const view = failedRun(chat(notFound(claude404)));
    const rows = derive({ ...view, runs: [{ ...view.runs[0]!, model: "claude-nope-9" }] });
    expect(only(rows, "assistant")).toEqual([]);
    expect(only(rows, "error")).toEqual([
      expect.objectContaining({
        title: "This model isn't available on your account",
        details: claude404,
        action: "switch-model",
        model: "claude-nope-9",
        // Meant for once the chat runs on another model (ModelUnavailableCard): never on this one.
        canRetry: true,
      }),
    ]);
    // By the server's signal, not the wording: another sentence on the same 404 reads the same.
    const reworded = derive(failedRun(chat(notFound("Claude couldn't use that model."))));
    expect(only(reworded, "assistant")).toEqual([]);
    expect(only(reworded, "error")[0]).toMatchObject({ action: "switch-model", details: "Claude couldn't use that model." });
    // Still running: nothing is folded yet.
    const live = chat(notFound(claude404), { runs: [{ ...view.runs[0]!, status: "running", completedAt: null }] });
    expect(only(derive(live), "assistant")).toHaveLength(1);
  });

  it("Try again only where it can help: never after a 4xx a retry meets again, which says so plainly (QA-2 B4)", () => {
    const failure = (code: string | null, extra: Record<string, unknown> = {}) =>
      item("error", { status: "failed", failureClass: "provider_error", message: "Claude gave up after repeated API errors.", code, retryable: null, resetAt: null, retry: null, ...extra });
    const card = (code: string | null, reply: string | null, extra: Record<string, unknown> = {}) =>
      only(derive(failedRun(chat([user("Hi"), ...(reply === null ? [] : [say(reply)]), failure(code, extra)]))), "error")[0];
    expect(card("api_error_400", "API Error: 400 messages: text content blocks must be non-empty")).toMatchObject({
      title: "The provider refused this message",
      message: "Trying it again won't help. What it said is under Details.",
      details: "API Error: 400 messages: text content blocks must be non-empty",
      canRetry: false,
      action: null,
    });
    // No reply recorded: T3's own words go under Details.
    expect(card("api_error_422", null)).toMatchObject({ title: "The provider refused this message", details: "Claude gave up after repeated API errors.", canRetry: false });
    // An expired sign-in (Anthropic's 401, an expired Bedrock token's 403): sign in, then Try again works.
    for (const code of ["api_error_401", "api_error_403"]) {
      expect(card(code, "API Error: 403 The security token included in the request is expired"), code).toMatchObject({
        title: "Sign in again",
        message: "Sign in to your provider again, then try again.",
        details: "API Error: 403 The security token included in the request is expired",
        canRetry: true,
        action: "sign-in",
      });
    }
    const bedrock = only(derive(failedRun(chat([user("Hi"), failure("api_error_403")])), { signInTo: "Amazon Bedrock" }), "error")[0];
    expect(bedrock).toMatchObject({ message: "Sign in to Amazon Bedrock again, then try again.", canRetry: true });
    // A 403 that says the account can't use the model is the model's card, not a sign-in.
    expect(card("api_error_403", 'API Error: 403 {"message":"You don\'t have access to the model with the specified model ID."}')).toMatchObject({ action: "switch-model" });
    // A timeout, a conflict, a 5xx, an overload, a network failure: worth another try.
    for (const code of ["api_error_408", "api_error_409", "api_error_500", "api_error_529", "api_error", null]) expect(card(code, null)?.canRetry, String(code)).toBe(true);
    // A prompt or image Claude can't take, or a spent budget: the same message fails again.
    for (const code of ["prompt_too_long", "image_error", "budget_exhausted"]) expect(card(code, null)?.canRetry, code).toBe(false);
    // What T3 marks says it first.
    expect(card("api_error_400", null, { retryable: true })?.canRetry).toBe(true);
    expect(card("api_error_500", null, { retryable: false })?.canRetry).toBe(false);
  });

});
