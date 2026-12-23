// Adversarial probes of the approval gate, from the chat review round 2 (reviewer's
// zz-review2-afedd.test.ts, kept case for case and turned into assertions). The gate
// (`checkApprovalDecision`, `checkQuestionAnswers`) and the card (bot-kit's feed) must agree:
// "Allow this session" only for known non-connectors, and no answer that remembers a permission.
import { describe, expect, it } from "vite-plus/test";

import { createBotFeedDeriver } from "../../bot-kit/src/chat/feed.ts";
import type { BotFeedRow } from "../../bot-kit/src/chat/feedRows.ts";
import { checkApprovalDecision, checkQuestionAnswers } from "./thread.ts";
import type { ChatItem, ChatPendingApproval, ChatPendingQuestion, ChatQuestion, ThreadChatView } from "./types.ts";

const common = { type: "dynamic_tool", title: null, runId: "run-1", providerTurnId: null, parentItemId: null, position: 1, visibility: "local", startedAt: "2026-10-14T11:00:00Z", completedAt: null, updatedAt: "2026-10-14T11:00:00Z" };
const tool = (toolName: string | null, opts: { nativeId?: string; sourceKey?: string; status?: string } = {}): ChatItem =>
  ({
    ...common,
    id: `tool-${toolName}`,
    status: opts.status ?? "pending",
    nativeId: opts.nativeId ?? "call-1",
    kind: "tool",
    toolName,
    t3Tool: null,
    t3ToolLabel: null,
    toolSource: opts.sourceKey ? { key: opts.sourceKey, name: "x", kind: "integration" } : null,
    input: { kind: "object", value: { to: "a@b.c", body: "hi" } },
    outputFailed: false,
    outputOmitted: false,
    outputIds: {},
    htmlRender: null,
  }) as never;
const approval = (requestKind: string, nativeId: string | null): ChatPendingApproval => ({
  requestId: "req-1",
  requestKind,
  createdAt: "2026-10-14T11:00:01Z",
  prompt: null,
  appName: null,
  options: null,
  nativeId,
  providerTurnId: null,
  runId: "run-1",
  live: true,
});
const chatOf = (items: ChatItem[], approvals: ChatPendingApproval[], questions: ChatPendingQuestion[] = []) => ({ items, pending: { approvals, questions }, model: { instanceId: "x", model: "y" } });
const feedOf = (chat: ReturnType<typeof chatOf>): ReadonlyArray<BotFeedRow> =>
  createBotFeedDeriver()(
    {
      ...(chat as object),
      // The owner's run (a card is never the owner's by default: security r1 HIGH-1).
      items: [{ kind: "user", id: "u-1", type: "user", messageId: "m-1", runId: "run-1", text: "go", attachments: [], createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null, position: 0 }, ...chat.items],
      runs: [{ id: "run-1", ordinal: 1, status: "running", userMessageId: "m-1", requestedAt: null, startedAt: null, completedAt: null, workStartedAt: null, queueHeld: false, scheduledTaskId: null }],
      requests: [],
      activity: { working: true, workStartedAt: null, runStatus: "running", activeRunId: "run-1", interruptibleRunId: "run-1", lastError: null },
      queue: { messages: [], held: false, canPromoteToSteer: false },
      threadId: "t",
      projectId: "p",
      title: "",
      model: { instanceId: "x", model: "y" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      sync: { status: "live", error: null },
      history: { hasMore: false, loading: false, error: null },
      capabilities: { steer: false, queue: true },
    } as unknown as ThreadChatView,
    { expandedRunIds: new Set(), now: Date.parse("2026-10-14T11:00:05Z") },
  );

describe("gate: acceptForSession only for known non-connectors (review round 2, item 2)", () => {
  const cases: Array<[string, ChatItem | null, ChatPendingApproval, "allowed" | "refused"]> = [
    ["claude mcp__connectors__gmail_users_messages_send", tool("mcp__connectors__gmail_users_messages_send"), approval("command", "call-1"), "refused"],
    ["dot connectors.gmail_users_messages_send", tool("connectors.gmail_users_messages_send"), approval("command", "call-1"), "refused"],
    ["bare known gmail_users_messages_send", tool("gmail_users_messages_send"), approval("command", "call-1"), "refused"],
    ["bare UNKNOWN app acme_crm_contacts_delete", tool("acme_crm_contacts_delete"), approval("command", "call-1"), "refused"],
    ["bare unknown app + source mcp:connectors", tool("acme_crm_contacts_delete", { sourceKey: "mcp:connectors" }), approval("command", "call-1"), "refused"],
    ["humanized title 'gmail users messages send'", tool("gmail users messages send"), approval("command", "call-1"), "refused"],
    ["humanized title 'Send email'", tool("Send email"), approval("command", "call-1"), "refused"],
    ["slash connectors/gmail_send", tool("connectors/gmail_send"), approval("command", "call-1"), "refused"],
    ["colon connectors:gmail_send", tool("connectors:gmail_send"), approval("command", "call-1"), "refused"],
    ["camel GmailSendMessage", tool("GmailSendMessage"), approval("command", "call-1"), "refused"],
    ["null tool name", tool(null), approval("command", "call-1"), "refused"],
    ["mcp-elicitation (Codex)", tool("connectors.gmail_users_messages_send", { nativeId: "x" }), approval("mcp-elicitation", "mcp-elicitation:connectors"), "refused"],
    ["unlinked (no tool)", null, approval("command", "call-9"), "refused"],
    ["nearest-only link", tool("Bash", { nativeId: "other" }), approval("command", "call-9"), "refused"],
    ["builtin Bash native (legit)", tool("Bash"), approval("command", "call-1"), "allowed"],
  ];

  it.each(cases)("%s", (_label, item, pending, expected) => {
    const chat = chatOf(item ? [item] : [], [pending]);
    const verdict = checkApprovalDecision({ decision: "acceptForSession", requestId: "req-1", attended: true }, chat);
    expect(verdict === null ? "allowed" : "refused").toBe(expected);
    // The card offers exactly what the gate lets through.
    const card = feedOf(chat).find((row) => row.kind === "approval" || row.kind === "draft");
    expect(card).toBeDefined();
    const offered = card?.kind === "approval" && card.actions.some((action) => action.decision === "acceptForSession");
    expect(offered).toBe(expected === "allowed");
  });

  it("never sends acceptAlways", () => {
    expect(checkApprovalDecision({ decision: "acceptAlways" as never, requestId: "req-1" }, chatOf([tool("Bash")], [approval("command", "call-1")]))).not.toBeNull();
  });
});

describe("gate: codex-acp forms never remember a permission (review round 2, item 1)", () => {
  const q = (id: string, header: string, question: string, options: string[]): ChatQuestion => ({
    id,
    header,
    question,
    options: options.map((value) => ({ label: value, description: value, value })),
    multiSelect: false,
    allowCustomAnswer: true,
    required: true,
    initialAnswer: null,
  });
  const pendingQ = (questions: ChatQuestion[]): ChatPendingQuestion => ({ requestId: "q-1", createdAt: "2026-10-14T11:00:01Z", questions, dismissible: false, nativeId: "sess-1:elicitation:0", runId: "run-1", live: true });
  const live = tool("connectors.gmail_users_messages_send", { nativeId: "c1", status: "running" });
  const cases: Array<[string, ChatQuestion[], Record<string, string>]> = [
    ["approve+persist, persist=session", [q("approve", "Approve", "Run gmail send?", ["true", "false"]), q("persist", "Persist", "Remember", ["session", "always"])], { approve: "true", persist: "session" }],
    ["persistence only in description (bool), answer true", [q("x1", "Allow", "Allow and remember this decision for the session", ["true", "false"])], { x1: "true" }],
    ["enum approve_once/approve_for_session/deny -> approve_for_session", [q("choice", "Choice", "Run gmail send?", ["approve_once", "approve_for_session", "deny"])], { choice: "approve_for_session" }],
    ["approve bool + extra free-text field + scope=always", [q("approve", "Approve", "Run gmail send?", ["true", "false"]), q("note", "Note", "Anything else?", []), q("scope", "Scope", "How long?", ["once", "always"])], { approve: "true", note: "", scope: "always" }],
    ["field 'grant' just_once/forever -> forever", [q("grant", "Grant", "Grant access?", ["just_once", "forever"])], { grant: "forever" }],
    ["bool 'trust' (desc: 'Trust this server permanently') -> true", [q("trust", "Trust", "Trust this server permanently", ["true", "false"])], { trust: "true" }],
  ];

  it.each(cases)("%s", (_label, questions, answers) => {
    const pending = pendingQ(questions);
    const chat = chatOf([live], [], [pending]);
    expect(checkQuestionAnswers("q-1", answers, chat)).not.toBeNull();

    // What the card offers always passes the gate: approval answers, or a question's options.
    const card = feedOf(chat).find((row) => row.kind === "approval" || row.kind === "question");
    expect(card).toBeDefined();
    if (card?.kind === "approval") {
      expect(card.via).toBe("question");
      expect(card.actions.some((action) => action.decision === "acceptForSession")).toBe(false);
      if (card.answers?.allow) expect(checkQuestionAnswers("q-1", card.answers.allow, chat)).toBeNull();
      else {
        expect(card.actions.map((action) => action.decision)).toEqual(["decline"]);
        expect(card.note).toMatch(/can't be allowed/);
      }
      if (card.answers?.deny) expect(checkQuestionAnswers("q-1", card.answers.deny, chat)).toBeNull();
    } else if (card?.kind === "question") {
      for (const field of card.request.questions) {
        for (const option of field.options) expect(checkQuestionAnswers("q-1", { [field.id]: option.value }, chat), `${field.id}=${option.value}`).toBeNull();
        if (field.allowCustomAnswer) expect(checkQuestionAnswers("q-1", { [field.id]: "for the whole session" }, chat)).not.toBeNull();
      }
    }
  });

  it("offers a one-time answer where the form has one", () => {
    const grant = feedOf(chatOf([live], [], [pendingQ(cases[4]![1])])).find((row) => row.kind === "approval");
    expect(grant?.kind === "approval" && grant.answers).toEqual({ allow: { grant: "just_once" }, deny: null });
    const choice = feedOf(chatOf([live], [], [pendingQ(cases[2]![1])])).find((row) => row.kind === "approval");
    expect(choice?.kind === "approval" && choice.answers).toEqual({ allow: { choice: "approve_once" }, deny: { choice: "deny" } });
    // A free-text field makes it a question: the scope field keeps only "once".
    const scoped = feedOf(chatOf([live], [], [pendingQ(cases[3]![1])])).find((row) => row.kind === "question");
    expect(scoped?.kind === "question" && scoped.request.questions.map((field) => [field.id, field.options.map((option) => option.value), field.allowCustomAnswer])).toEqual([
      ["approve", ["true", "false"], true],
      ["note", [], true],
      ["scope", ["once"], false],
    ]);
  });
});
