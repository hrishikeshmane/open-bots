/**
 * Real-provider-only chat shapes as plain chat views, for the dev-only `/dev/chat-cases` page
 * (QA screenshots of what the fake agent cannot produce). The same shapes are unit-tested in
 * packages/bot-kit/src/chat/synthetic.test.ts.
 */
import type { ChatItem, ChatPendingApproval, ChatPendingQuestion, ThreadChatView } from "@open-bots/t3-adapter";

const T0 = "2026-10-14T07:30:00.000Z";
const pad = (value: number) => String(value).padStart(2, "0");
/** 07:30:00Z plus `seconds`, as ISO (no Date construction in Effect-linted code). */
const at = (seconds: number) => {
  const total = 7 * 3_600 + 30 * 60 + seconds;
  return `2026-10-14T${pad(Math.floor(total / 3_600))}:${pad(Math.floor((total % 3_600) / 60))}:${pad(total % 60)}.000Z`;
};

let position = 0;
function item(kind: ChatItem["kind"], fields: Record<string, unknown>): ChatItem {
  position += 1;
  return {
    id: `case-${position}`,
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

const user = (text: string) => item("user", { messageId: `m-${position}`, text, attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web", scheduledTaskId: null, senderThreadId: null });
const say = (text: string) => item("assistant", { messageId: `a-${position}`, text, streaming: false, attachments: [] });
const tool = (toolName: string, fields: Record<string, unknown> = {}) =>
  item("tool", { toolName, t3Tool: null, t3ToolLabel: null, toolSource: null, input: { kind: "object", value: {} }, outputFailed: false, outputOmitted: false, outputIds: {}, htmlRender: null, ...fields });

const approval = (fields: Partial<ChatPendingApproval>): ChatPendingApproval => ({
  requestId: `req-${position}`,
  requestKind: "command",
  createdAt: T0,
  prompt: null,
  appName: null,
  options: null,
  nativeId: null,
  providerTurnId: "pt1",
  runId: "r1",
  live: true,
  ...fields,
});

function view(items: ReadonlyArray<ChatItem>, pending: Partial<ThreadChatView["pending"]> = {}, waiting = true): ThreadChatView {
  return {
    threadId: "case" as never,
    projectId: "case" as never,
    title: "Case",
    model: { instanceId: "claude-bots", model: "claude" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    sync: { status: "live", error: null },
    history: { hasMore: false, loading: false, error: null },
    runs: [{ id: "r1", ordinal: 1, status: waiting ? "waiting" : "completed", userMessageId: "m", requestedAt: T0, startedAt: T0, completedAt: waiting ? null : at(40), workStartedAt: T0, queueHeld: false }],
    activity: waiting
      ? { working: true, workStartedAt: T0, runStatus: "waiting", activeRunId: "r1", interruptibleRunId: "r1", lastError: null }
      : { working: false, workStartedAt: null, runStatus: "completed", activeRunId: null, interruptibleRunId: null, lastError: null },
    items,
    pending: { approvals: [], questions: [], ...pending },
    requests: [],
    queue: { messages: [], held: false, canPromoteToSteer: false },
    capabilities: { steer: true, queue: true },
  };
}

export interface ChatCase {
  readonly id: string;
  readonly title: string;
  readonly note: string;
  readonly chat: ThreadChatView;
}

export function chatCases(): ReadonlyArray<ChatCase> {
  position = 0;
  const bareSend = tool("gmail_users_messages_send", {
    status: "running",
    nativeId: "call-bare",
    input: { kind: "object", value: { to: "Lilet Park <lilet.park@northwind.example>", subject: "Re: Q4 renewal", body: "Hi Lilet — thanks for the revised quote. Happy to sign this week." } },
  });
  const case1 = view([user("Reply to Lilet and say yes."), bareSend], { approvals: [approval({ nativeId: "call-bare", prompt: "gmail_users_messages_send" })] });

  const elicited = tool("notes.create_note", { status: "running", nativeId: "call-notes", input: { kind: "object", value: { title: "Vendor sync", body: "Northwind renewal agreed." } } });
  const case2 = view([user("Save the meeting notes."), elicited], {
    approvals: [
      approval({
        requestKind: "mcp-elicitation",
        nativeId: "mcp-elicitation:notes",
        appName: "notes",
        prompt: "Allow the notes server to run create_note?",
        options: [
          { decision: "accept", label: "Approve", warning: null },
          { decision: "acceptForSession", label: "Approve for session", warning: null },
          { decision: "acceptAlways", label: "Always approve", warning: null },
          { decision: "decline", label: "Decline", warning: null },
        ],
      }),
    ],
  });

  const post = tool("connectors.slack_chat_post_message", { status: "running", nativeId: "call-post", input: { kind: "object", value: { channel: "#team-ops", text: "Renewal signed." } } });
  const form: ChatPendingQuestion = {
    requestId: "q-form",
    createdAt: T0,
    questions: [
      { id: "approved", header: "Approved", question: "Allow the connectors server to run slack_chat_post_message?", options: [{ label: "true", description: "Yes", value: "true" }, { label: "false", description: "No", value: "false" }], multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null },
      { id: "persist", header: "Remember for this session", question: "Don't ask again", options: [{ label: "true", description: "Yes", value: "true" }, { label: "false", description: "No", value: "false" }], multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null },
    ],
    dismissible: false,
    nativeId: "sess-1:elicitation:0",
    runId: "r1",
    live: true,
  };
  const case3 = view([user("Tell #team-ops it's signed."), post], { questions: [form] });

  const placeholder = item("command", { title: "Ran command", command: "Ran command", program: null, exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "running", nativeId: "call-cmd" });
  // Live ACP: T3 sets both the command and the approval's detail to the title "Ran command".
  const case4 = view([user("Deploy the docs."), placeholder], { approvals: [approval({ nativeId: "call-cmd", prompt: "Ran command" })] });

  const real = item("command", { title: "Ran command", command: "rm -rf ./tmp/exports", program: "rm", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false, status: "running", nativeId: "call-rm" });
  const case5 = view([user("Tidy the workspace."), real], { approvals: [approval({ nativeId: "call-rm", prompt: "rm -rf ./tmp/exports" })] });

  const boolean = { options: [{ label: "true", description: "true", value: "true" }, { label: "false", description: "false", value: "false" }], multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null };
  const remembering: ChatPendingQuestion = {
    requestId: "q-remember",
    createdAt: T0,
    questions: [
      { id: "approve", header: "Approve", question: "Run slack_chat_post_message?", ...boolean },
      { id: "persist", header: "Persist", question: "Remember", ...boolean, options: [{ label: "session", description: "session", value: "session" }, { label: "always", description: "always", value: "always" }] },
    ],
    dismissible: false,
    nativeId: "sess-1:elicitation:1",
    runId: "r1",
    live: true,
  };
  const case7 = view([user("Tell #team-ops it's signed."), post], { questions: [remembering] });

  const retried = item("error", { failureClass: "provider_error", message: "529 overloaded", code: null, retryable: true, resetAt: null, retry: { attempt: 2, maxAttempts: 5 } });
  const limit = item("error", { status: "failed", failureClass: "usage_limit", message: "You've reached this week's limit.", code: null, retryable: false, resetAt: "2026-10-16T09:00:00.000Z", retry: null });
  const case6 = view([user("Summarize the week."), retried, say("Here's the week: two launches, one slip."), user("And next week?"), limit], {}, false);

  // Fresh-install QA FI-02/FI-12: Claude on Bedrock with a model id this account rejects. Claude
  // records the API error as its reply, T3 a generic failure (api_error_400).
  const modelError = view(
    [
      user("Hi! Introduce yourself."),
      say("API Error (claude-haiku-4-5): 400 The provided model identifier is invalid.."),
      item("error", { status: "failed", failureClass: "provider_error", message: "Claude gave up after repeated API errors.", code: "api_error_400", retryable: null, resetAt: null, retry: null }),
    ],
    {},
    false,
  );
  const case8: ThreadChatView = { ...modelError, model: { instanceId: "claude-bots", model: "claude-haiku-4-5" }, runs: [{ ...modelError.runs[0]!, status: "failed", model: "claude-haiku-4-5" }] };

  // FI-13: an answered question whose preview is longer than a phone's row.
  const answered = item("question", {
    requestId: "q-answered",
    nativeId: "toolu-ask",
    questions: [
      { id: "task", header: "First task", question: "What should I start with?", options: [{ label: "Fresh install", description: "", value: "Fresh install" }], multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null },
      { id: "updates", header: "Updates", question: "How should I report?", options: [{ label: "Short", description: "", value: "Short, when a check finishes" }], multiSelect: false, allowCustomAnswer: true, required: true, initialAnswer: null },
    ],
    answers: { task: "Fresh install", updates: "Short, when a check finishes" },
  });
  const case9 = view([user("Set yourself up."), answered, say("Saved to USER.md. Send me the install target when you're ready.")], {}, false);

  return [
    { id: "model-unavailable", title: "5 · A model this account can't use (FI-02, FI-12)", note: "Plain words, the raw API error folded under Details, one click to a model that ran here; no Try again on the same model.", chat: case8 },
    { id: "answered-long", title: "6 · “You answered” with a long preview (FI-13)", note: "The label stays whole at 390px; the preview truncates first.", chat: case9 },
    { id: "bare-connector", title: "1 · Bare connector name (ACP, no server prefix)", note: "Recognized as Gmail: a draft card, never “Run a command?” with session allow.", chat: case1 },
    { id: "codex-elicitation", title: "2 · Codex mcp-elicitation (id never matches the call)", note: "Fails closed: Allow once / Deny only, even though the provider offers session and always.", chat: case2 },
    { id: "codex-acp-form", title: "3 · codex-acp MCP approval sent as a form", note: "An approval card, not “2 questions”; Allow once answers approved=true, persist=false.", chat: case3 },
    { id: "ran-command", title: "4a · T3's “Ran command” placeholder", note: "Says the provider didn't name the command; Allow once / Deny only, never a fake shell block.", chat: case4 },
    { id: "real-command", title: "4b · A real command", note: "The command line in the mono block, with Allow this session.", chat: case5 },
    { id: "remembering-form", title: "3b · A form that can only remember", note: "No one-time answer: Deny and stop only, with a note why.", chat: case7 },
    { id: "retries", title: "Recovered retry and usage limit", note: "A recovered retry is a log line; only a failed error is a card.", chat: case6 },
  ];
}
