import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { applyOrchestrationV2ProjectionEvent } from "@t3tools/client-runtime/state/orchestration-v2-projection";
import { OrchestrationV2ThreadStreamItem, type OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { resolveT3McpToolDefinition } from "@t3tools/shared/t3McpToolPresentation";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { createChatViewMapper, itemEndedUnreported, onlyStreamingTextChanged, providerReportedAt, requestEndedWithRun, requestInterruption, runWorkStartedAt, toChatItem, toThreadChatView, toToolInput, toChatQuestions } from "./chatView.ts";
import { UNREPORTED_STATUS } from "./types.ts";
import { chatReplayMapper, replayThreadChat, replayThreadChatSteps } from "./fixtures.ts";
import { CLAUDE_SESSION_WIDE } from "./policy.ts";
import { approvalsStopLeavesOpen, checkApprovalDecision, leftOpenRefusal, stopPlan } from "./thread.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const recording = JSON.parse(fs.readFileSync(path.join(here, "testdata", "fake-approvals.json"), "utf8")) as {
  stream: ReadonlyArray<unknown>;
};

describe("replayThreadChat", () => {
  it("maps every visible item to a typed kind", () => {
    const chat = replayThreadChat(recording.stream);
    expect(chat).not.toBeNull();
    expect(chat!.items.map((item) => item.kind)).toEqual([
      "user",
      "command",
      "approval",
      "assistant",
      "checkpoint",
      "user",
      "command",
      "approval",
      "assistant",
      "checkpoint",
    ]);
    const approval = chat!.items[2]!;
    const tool = chat!.items[1]!;
    // Approvals and their tool calls share the provider's native id (the link the draft card uses).
    expect(approval.nativeId).toBe(tool.nativeId);
    expect(approval.kind === "approval" && approval.requestKind).toBe("command");
  });

  it("reports outcomes from runtime requests, settled runs and no pending cards", () => {
    const chat = replayThreadChat(recording.stream)!;
    expect(chat.requests.map((request) => request.decision)).toEqual(["accept", "decline"]);
    // A denied approval ends `cancelled`, like Stop; the decision is what tells them apart.
    expect(chat.items[7]!.status).toBe("cancelled");
    expect(chat.pending).toEqual({ approvals: [], questions: [] });
    expect(chat.activity).toMatchObject({ working: false, workStartedAt: null, interruptibleRunId: null });
    expect(chat.runs.map((run) => run.status)).toEqual(["completed", "completed"]);
    expect(chat.runs[0]!.workStartedAt).toBe(chat.runs[0]!.startedAt);
    expect(chat.capabilities).toEqual({ steer: true, queue: true });
    expect(chat.runtimeMode).toBe("approval-required");
  });

  it("shows a pending approval from its runtime request while the run waits", () => {
    const mapper = chatReplayMapper();
    let found = null as ReturnType<typeof replayThreadChat>;
    for (let upTo = 1; upTo <= recording.stream.length; upTo += 1) {
      const chat = replayThreadChat(recording.stream, upTo, mapper);
      if (chat && chat.pending.approvals.length > 0) {
        found = chat;
        break;
      }
    }
    expect(found).not.toBeNull();
    const pending = found!.pending.approvals[0]!;
    expect(pending).toMatchObject({ requestKind: "command", nativeId: "fake-tool-1", live: true });
    expect(pending.runId).toBe(found!.runs[0]!.id);
    expect(found!.activity.working).toBe(true);
    expect(found!.activity.interruptibleRunId).toBe(found!.runs[0]!.id);
    expect(found!.activity.workStartedAt).not.toBeNull();
  });

  it("keeps unchanged items (and the items array) identical between updates", () => {
    const steps = replayThreadChatSteps(recording.stream);
    expect(steps.length).toBeGreaterThan(10);
    let reused = 0;
    for (let index = 1; index < steps.length; index += 1) {
      const before = steps[index - 1]!;
      const after = steps[index]!;
      for (const item of after.items) {
        const previous = before.items.find((candidate) => candidate.id === item.id);
        if (previous && JSON.stringify(previous) === JSON.stringify(item)) {
          // Same content, same object: memoized rows do not re-render.
          if (previous === item) reused += 1;
        }
      }
      if (before.items.length === after.items.length && before.items.every((item, i) => item === after.items[i])) {
        expect(after.items).toBe(before.items);
      }
    }
    expect(reused).toBeGreaterThan(20);
    expect(steps.at(-1)!.items.map((item) => item.kind)).toEqual(replayThreadChat(recording.stream)!.items.map((item) => item.kind));
  });

  it("shares every unchanged part of the view while a reply streams", () => {
    // A recorded `/script markdown` run: the reply arrives paragraph by paragraph.
    const markdown = JSON.parse(fs.readFileSync(path.join(here, "../../fake-agent/fixtures/markdown.default.json"), "utf8")) as { stream: ReadonlyArray<unknown> };
    const steps = replayThreadChatSteps(markdown.stream);
    let textOnly = 0;
    for (let index = 1; index < steps.length; index += 1) {
      const before = steps[index - 1]!;
      const after = steps[index]!;
      // Equal content is the same object, part by part (and the whole view when nothing changed).
      for (const key of Object.keys(after) as Array<keyof typeof after>) {
        if (JSON.stringify(before[key]) === JSON.stringify(after[key])) expect(after[key]).toBe(before[key]);
      }
      if (JSON.stringify(before) === JSON.stringify(after)) expect(after).toBe(before);
      const streaming = after.items.find((item): item is Extract<typeof item, { kind: "assistant" }> => item.kind === "assistant" && item.streaming);
      const grew = streaming && before.items.some((item) => item.id === streaming.id && item.kind === "assistant" && item.streaming && item.text !== streaming.text);
      const othersEqual = JSON.stringify({ ...before, items: before.items.filter((item) => item.id !== streaming?.id) }) === JSON.stringify({ ...after, items: after.items.filter((item) => item.id !== streaming?.id) });
      if (grew && othersEqual) {
        expect(onlyStreamingTextChanged(before, after)).toBe(true);
        textOnly += 1;
      } else if (JSON.stringify(before) !== JSON.stringify(after)) {
        expect(onlyStreamingTextChanged(before, after)).toBe(false);
      }
    }
    expect(textOnly).toBeGreaterThan(2);
    // The reply settling (streaming → done) is not text-only.
    const last = steps.at(-1)!;
    const reply = last.items.find((item) => item.kind === "assistant")!;
    expect(reply.kind === "assistant" && reply.streaming).toBe(false);
  });
});

describe("onlyStreamingTextChanged", () => {
  const view = replayThreadChat(recording.stream)!;
  const reply = view.items.find((item) => item.kind === "assistant")!;
  const withReply = (patch: Record<string, unknown>) => ({ ...view, items: view.items.map((item) => (item === reply ? ({ ...item, ...patch } as typeof item) : item)) });

  it("is true only when items that stream in both grew their text", () => {
    const streaming = withReply({ streaming: true, text: "One" });
    expect(onlyStreamingTextChanged(streaming, withReply({ streaming: true, text: "One two", updatedAt: "2026-10-14T00:00:01.000Z" }))).toBe(true);
    expect(onlyStreamingTextChanged(streaming, withReply({ streaming: false, text: "One two" }))).toBe(false);
    expect(onlyStreamingTextChanged(withReply({ streaming: false, text: "One" }), withReply({ streaming: false, text: "One two" }))).toBe(false);
    expect(onlyStreamingTextChanged(streaming, withReply({ streaming: true, text: "One", status: "failed" }))).toBe(false);
    expect(onlyStreamingTextChanged(streaming, { ...withReply({ streaming: true, text: "One two" }), activity: { ...view.activity } })).toBe(false);
    expect(onlyStreamingTextChanged(streaming, { ...streaming, items: streaming.items.slice(1) })).toBe(false);
  });
});

describe("toToolInput", () => {
  it("recognises T3's wire summary of a >16 KB input", () => {
    expect(toToolInput({ summary: '{"to":"a@b"…', truncated: true })).toEqual({ kind: "truncated", preview: '{"to":"a@b"…' });
    expect(toToolInput({ to: "a@b", body: "hi" })).toEqual({ kind: "object", value: { to: "a@b", body: "hi" } });
    expect(toToolInput(undefined)).toEqual({ kind: "none" });
    expect(toToolInput("ls")).toEqual({ kind: "other", text: "ls" });
    // A real input that happens to have a `truncated` field is still an object.
    expect(toToolInput({ summary: "x", truncated: true, to: "y" }).kind).toBe("object");
  });
});

describe("toChatQuestions", () => {
  it("defaults free text on, required on, values to labels", () => {
    const [question] = toChatQuestions([{ id: "venue", header: "Venue", question: "Which?", options: [{ label: "Lisbon", description: "Lisbon" }] }]);
    expect(question).toEqual({
      id: "venue",
      header: "Venue",
      question: "Which?",
      options: [{ label: "Lisbon", description: "Lisbon", value: "Lisbon" }],
      multiSelect: false,
      allowCustomAnswer: true,
      required: true,
      initialAnswer: null,
    });
    const [strict] = toChatQuestions([{ id: "q", header: "H", question: "Q", options: [], multiSelect: true, allowCustomAnswer: false, required: false }]);
    expect(strict).toMatchObject({ multiSelect: true, allowCustomAnswer: false, required: false });
  });
});

describe("approval decisions (the adapter gate)", () => {
  const tool = (id: string, extra: Record<string, unknown>) =>
    ({ id, kind: "tool", type: "dynamic_tool", status: "running", runId: "r1", nativeId: id, toolSource: null, input: { kind: "none" }, ...extra }) as never;
  const approval = (requestId: string, nativeId: string | null, requestKind = "command") => ({
    requestId,
    requestKind,
    createdAt: "",
    prompt: null,
    appName: null,
    options: null,
    nativeId,
    providerTurnId: null,
    runId: "r1",
    live: true,
  });
  const chat = (items: unknown[], approvals: unknown[]) => ({ items, pending: { approvals, questions: [] }, model: { instanceId: "another", model: "m" } }) as never;

  it("never sends acceptAlways; Allow once and Deny always pass", () => {
    expect(checkApprovalDecision({ decision: "acceptAlways" as never, requestId: "q" }, null)).toMatch(/not an approval/);
    expect(checkApprovalDecision({ decision: "accept", requestId: "q" }, null)).toBeNull();
    expect(checkApprovalDecision({ decision: "decline", requestId: "q" }, null)).toBeNull();
  });

  it("session-allows only a native-linked built-in that says what it runs", () => {
    const bash = tool("call-1", { toolName: "Bash", input: { kind: "object", value: { command: "ls exports" } } });
    expect(checkApprovalDecision({ decision: "acceptForSession", requestId: "a", attended: true }, chat([bash], [approval("a", "call-1")]))).toBeNull();
    // A card of a handoff run (or one nobody can attribute): Allow once and Deny only.
    expect(checkApprovalDecision({ decision: "acceptForSession", requestId: "a" }, chat([bash], [approval("a", "call-1")]))).toMatch(/handoff/);
    // Nothing concrete to show: not for the session.
    const blank = tool("call-4", { toolName: "Bash" });
    expect(checkApprovalDecision({ decision: "acceptForSession", requestId: "d", attended: true }, chat([blank], [approval("d", "call-4")]))).toMatch(/says what it runs/);
    for (const toolName of ["connectors.gmail_send", "mcp__connectors__slack_post", "gmail_users_messages_send", "acme_crm_contacts_delete"]) {
      const connector = tool("call-2", { toolName, input: { kind: "object", value: { command: "x" } } });
      expect(checkApprovalDecision({ decision: "acceptForSession", requestId: "b" }, chat([connector], [approval("b", "call-2")])), toolName).not.toBeNull();
    }
    // A bare name T3 marks as coming from the connectors server.
    const sourced = tool("call-3", { toolName: "acme_widgets_delete", toolSource: { key: "mcp:connectors", name: "connectors", kind: "integration" } });
    expect(checkApprovalDecision({ decision: "acceptForSession", requestId: "c" }, chat([sourced], [approval("c", "call-3")]))).not.toBeNull();
  });

  it("a Claude Bot's: an edit only (the launcher keeps it), never a command, a web page, a file read, an app or an MCP elicitation", () => {
    const refusal = (call: unknown, requestKind: string) => checkApprovalDecision({ decision: "acceptForSession", requestId: "a", attended: true }, { ...(chat([call], [approval("a", "call-1", requestKind)]) as object), model: { instanceId: "claude-bots", model: "m" } } as never);
    const input = { kind: "object", value: { command: "ls", url: "https://a.test/", file_path: "/a" } };
    for (const [toolName, kind] of [["Bash", "command"], ["WebFetch", "command"], ["Read", "file-read"], ["mcp__t3-code__schedule_task", "permission"], ["Bash", "mcp-elicitation"]] as const) expect(refusal(tool("call-1", { toolName, input }), kind), `${toolName} ${kind}`).toBe(CLAUDE_SESSION_WIDE);
    expect(refusal({ id: "f1", kind: "file_change", status: "pending", runId: "r1", nativeId: "call-1", paths: ["/bots/scout/a.md"] }, "file-change")).toBeNull();
  });

  it("fails closed: unknown thread or request, unlinked, guessed link, MCP elicitation, UI says connector", () => {
    const bash = tool("call-1", { toolName: "Bash" });
    expect(checkApprovalDecision({ decision: "acceptForSession", requestId: "a" }, null)).not.toBeNull();
    expect(checkApprovalDecision({ decision: "acceptForSession", requestId: "zz" }, chat([bash], [approval("a", "call-1")]))).not.toBeNull();
    expect(checkApprovalDecision({ decision: "acceptForSession", requestId: "a" }, chat([], [approval("a", "call-1")]))).not.toBeNull();
    // Codex app-server: `mcp-elicitation:<server>` ids never match a tool, the link is a guess.
    expect(checkApprovalDecision({ decision: "acceptForSession", requestId: "a" }, chat([bash], [approval("a", "mcp-elicitation:notes")]))).not.toBeNull();
    expect(checkApprovalDecision({ decision: "acceptForSession", requestId: "a" }, chat([bash], [approval("a", "call-1", "mcp-elicitation")]))).not.toBeNull();
    expect(checkApprovalDecision({ decision: "acceptForSession", requestId: "a", connector: true }, chat([bash], [approval("a", "call-1")]))).not.toBeNull();
  });
});

describe("toChatItem for real-provider-only items", () => {
  const base = { id: "i1", threadId: "t1", runId: "r1", nodeId: null, providerThreadId: null, providerTurnId: "pt", nativeItemRef: { nativeId: "n1" }, parentItemId: null, ordinal: 1, status: "completed", title: null, startedAt: null, completedAt: null, updatedAt: "2026-10-14T10:00:00.000Z" };
  const map = (item: Record<string, unknown>) => toChatItem({ position: 3, visibility: "local", sourceThreadId: "t1", sourceItemId: "i1", item: { ...base, ...item } } as never);

  it("maps routine messages, subagents, notifications, retries, notices and handoffs", () => {
    expect(map({ type: "user_message", messageId: "m", text: "Morning scan", attachments: [], inputIntent: "turn_start", scheduledTaskId: "task-1" })).toMatchObject({ kind: "user", scheduledTaskId: "task-1", position: 3, nativeId: "n1" });
    expect(map({ type: "subagent", subagentId: "s", origin: "provider_native", driver: "claudeAgent", providerInstanceId: "c", childThreadId: "child", prompt: "Look", result: null })).toMatchObject({ kind: "subagent", childThreadId: "child" });
    expect(map({ type: "notification", source: { kind: "delegated_task", taskIds: [] }, outcome: "completed", summary: "Done" })).toMatchObject({ kind: "notification", source: "delegated_task", summary: "Done" });
    // What opened a turn has its message's id in its own (the server's IdAllocator); a note inside a turn has none.
    const note = { type: "notification", source: { kind: "background_task" }, outcome: "completed", summary: "Done" };
    expect(map({ ...note, id: "turn-item:message:message%3Athread%3At1%3Aordinal%3A1" })).toMatchObject({ standsForMessageId: "message:thread:t1:ordinal:1" });
    expect(map(note)).toMatchObject({ standsForMessageId: null });
    expect(map({ ...note, id: "turn-item:message:%zz" })).toMatchObject({ standsForMessageId: null });
    expect(map({ type: "error", failure: { class: "usage_limit", message: "Limit", code: null, retryable: false, resetAt: "2026-10-15T00:00:00Z" }, retry: { attempt: 2, maxAttempts: 5, retryDelayMs: 1000 } })).toMatchObject({
      kind: "error",
      failureClass: "usage_limit",
      resetAt: "2026-10-15T00:00:00Z",
      retry: { attempt: 2, maxAttempts: 5 },
    });
    expect(map({ type: "system_notice", message: "Provider restarted" })).toMatchObject({ kind: "notice", message: "Provider restarted" });
    expect(map({ type: "handoff", contextHandoffId: "h", fromProviderThreadIds: [], toProviderThreadId: "pt2", fromProviderInstanceIds: [], toProviderInstanceId: "codex", toModel: "gpt-5", strategy: "full_thread_summary" })).toMatchObject({ kind: "handoff", toModel: "gpt-5" });
    // Where it came from, so the feed can tell a switch from a fresh session of the same model.
    expect(
      map({ type: "handoff", contextHandoffId: "h", fromProviderThreadIds: ["pt1"], toProviderThreadId: "pt2", fromProviderInstanceIds: ["fake"], fromModelSelections: [{ instanceId: "fake", model: "default" }], toProviderInstanceId: "fake", toModel: "default", strategy: "full_thread_summary" }),
    ).toMatchObject({ kind: "handoff", fromProviderInstanceIds: ["fake"], fromModels: ["default"] });
    expect(map({ type: "brand_new_item" })).toMatchObject({ kind: "unknown", type: "brand_new_item" });
  });

  it("marks a call Claude Code refused before it started, from its full output, and never one that ran", () => {
    const failedCommand = (output: string | undefined, extra: Record<string, unknown> = {}) => map({ type: "command_execution", status: "failed", input: "touch x", ...(output === undefined ? {} : { output }), ...extra });
    // Claude Code's own words for a call it never started (measured with 2.1.351 against a stub model).
    expect(failedCommand("<tool_use_error>Error: No such tool available: Bash. Bash is disabled for this session, in subagents as well as here.</tool_use_error>")).toMatchObject({ kind: "command", failed: true, neverRan: true });
    expect(failedCommand("Permission to use Bash with command touch x has been denied.")).toMatchObject({ neverRan: true });
    expect(failedCommand("PreToolUse:Bash hook error: [guard]: blocked by the guard")).toMatchObject({ neverRan: true });
    // The same words as T3 keeps them (Claude's structured result: "Error: " and no tag).
    expect(failedCommand("Error: No such tool available: Bash. Bash is disabled for this session, in subagents as well as here.")).toMatchObject({ neverRan: true });
    expect(failedCommand("Error: Permission to use Bash with command touch x has been denied.")).toMatchObject({ neverRan: true });
    expect(failedCommand("Error: PreToolUse:Bash hook error: [guard]: blocked by the guard\n")).toMatchObject({ neverRan: true });
    expect(failedCommand("Error: Exit code 3\noops")).not.toHaveProperty("neverRan");
    // Claude's code for it, which T3 keeps on every item (no full item needed): a rule or a hook, a no.
    expect(failedCommand(undefined, { outputOmitted: true, toolNonExecutionKind: "permission-rule" })).toMatchObject({ neverRan: true });
    expect(failedCommand(undefined, { outputOmitted: true, toolNonExecutionKind: "user-rejected" })).toMatchObject({ neverRan: true });
    // A Stop is the item's own status, never "couldn't run"; a code on a call that ran (an exit code) is not trusted over it.
    expect(map({ type: "command_execution", status: "interrupted", input: "touch x", toolNonExecutionKind: "interrupted" })).not.toHaveProperty("neverRan");
    expect(failedCommand(undefined, { toolNonExecutionKind: "cancelled" })).not.toHaveProperty("neverRan");
    expect(failedCommand(undefined, { toolNonExecutionKind: "permission-rule", exitCode: 1 })).not.toHaveProperty("neverRan");
    // It ran and failed: its exit code, or Claude's "Exit code N" and its output.
    expect(failedCommand("Exit code 3\noops")).not.toHaveProperty("neverRan");
    expect(failedCommand("Exit code 127\n(eval):1: command not found: nope")).not.toHaveProperty("neverRan");
    expect(failedCommand("<tool_use_error>x</tool_use_error>", { exitCode: 1 })).not.toHaveProperty("neverRan");
    // A wire item has no output: it can't say, so it says nothing.
    expect(failedCommand(undefined, { outputOmitted: true })).not.toHaveProperty("neverRan");
    // A command that succeeded and printed those words ran.
    expect(map({ type: "command_execution", status: "completed", input: "cat notes", output: "<tool_use_error>quoted</tool_use_error>" })).not.toHaveProperty("neverRan");
    const tool = (output: unknown, status = "failed") => map({ type: "dynamic_tool", status, toolName: "mcp__t3__schedule_task", input: {}, output });
    expect(tool([{ type: "text", text: "PreToolUse:mcp__t3__schedule_task hook error: [guard]: denied" }])).toMatchObject({ kind: "tool", neverRan: true });
    expect(tool({ content: [{ type: "text", text: "<tool_use_error>Error: No such tool available: mcp__t3__schedule_task</tool_use_error>" }], isError: true })).toMatchObject({ neverRan: true });
    expect(tool("The calendar answered 500")).not.toHaveProperty("neverRan");
    expect(tool("Error: No such tool available: mcp__t3__schedule_task")).toMatchObject({ neverRan: true });
    expect(map({ type: "dynamic_tool", status: "failed", toolName: "mcp__t3__schedule_task", input: {}, toolNonExecutionKind: "permission-rule" })).toMatchObject({ neverRan: true });
    expect(tool("<tool_use_error>quoted</tool_use_error>", "completed")).not.toHaveProperty("neverRan");
  });

  it("reads a tool's own refusal of its input or its file, as T3 keeps it and as the model is told it, and never a tool that ran", () => {
    const failedCommand = (output: string) => map({ type: "command_execution", status: "failed", input: 'Bash: {"description":"no command"}', output });
    const failedTool = (toolName: string, output: unknown) => map({ type: "dynamic_tool", status: "failed", toolName, input: {}, output });
    // A Bash call with no `command` (nothing started): T3's kept text, then the model's (measured, a scratch stack's database and the stream).
    expect(failedCommand('InputValidationError: [\n  {\n    "expected": "string",\n    "code": "invalid_type",\n    "path": [\n      "command"\n    ]\n  }\n]')).toMatchObject({ neverRan: true });
    expect(failedCommand("<tool_use_error>InputValidationError: Bash failed due to the following issue:\nThe required parameter `command` is missing</tool_use_error>")).toMatchObject({ neverRan: true });
    // A Read of a file that isn't there (nothing read).
    expect(failedTool("Read", "Error: File does not exist. Note: your current working directory is /w.")).toMatchObject({ neverRan: true });
    // An Edit of a file not read yet, or whose old text isn't in it (nothing on disk changed).
    expect(failedTool("MultiEdit", "Error: File has not been read yet. Read it first before writing to it.")).toMatchObject({ neverRan: true });
    expect(failedTool("MultiEdit", "<tool_use_error>String to replace not found in file.\nString: not in the file</tool_use_error>")).toMatchObject({ neverRan: true });
    // An MCP tool that was called and failed in its own words ran: as today.
    expect(failedTool("mcp__probe__fail", "Error: The calendar answered 500")).not.toHaveProperty("neverRan");
    // The tag alone says nothing: only the measured words do.
    expect(failedTool("mcp__probe__fail", "<tool_use_error>The calendar answered 500</tool_use_error>")).not.toHaveProperty("neverRan");
    expect(failedCommand("<tool_use_error>Command timed out after 2m</tool_use_error>")).not.toHaveProperty("neverRan");
  });

  it("marks a wire-truncated dynamic tool input and keeps T3's tool source", () => {
    const mapped = map({ type: "dynamic_tool", toolName: "gmail_users_messages_send", input: { summary: '{"to":"a"…', truncated: true }, toolSource: { key: "mcp:connectors", name: "connectors", kind: "integration" } });
    expect(mapped).toMatchObject({ kind: "tool", input: { kind: "truncated" }, toolSource: { key: "mcp:connectors" } });
  });

  it("marks the server's own /compact of a quiet chat, and only that (#24334)", () => {
    const message = { type: "user_message", messageId: "m", text: "/compact", attachments: [], inputIntent: "turn_start" };
    expect(map({ ...message, createdBy: "agent", creationSource: "server", idleCompaction: "onReturn" })).toMatchObject({ kind: "user", idleCompaction: "onReturn" });
    // A server from before the field marked its own as agent-created by the server.
    expect(map({ ...message, createdBy: "agent", creationSource: "server" })).toMatchObject({ idleCompaction: "beforeCacheExpires" });
    expect(map({ ...message, createdBy: "user", creationSource: "web" })).not.toHaveProperty("idleCompaction");
    expect(map({ ...message, text: "please /compact", createdBy: "agent", creationSource: "server", idleCompaction: "onReturn" })).not.toHaveProperty("idleCompaction");
  });

  it("marks a message sent with Start fresh (T3's freshContext), and only that", () => {
    const message = { type: "user_message", messageId: "m", text: "Hi again", attachments: [], inputIntent: "turn_start", createdBy: "user", creationSource: "web" };
    expect(map({ ...message, freshContext: true })).toMatchObject({ kind: "user", freshContext: true });
    expect(map(message)).not.toHaveProperty("freshContext");
    expect(map({ ...message, freshContext: false })).not.toHaveProperty("freshContext");
  });

  it("maps a collapsed work group's anchor (R7, #26240)", () => {
    const tool = { type: "dynamic_tool", toolName: "read_file", input: {}, toolSource: null };
    const anchor = map({ ...tool, deferredWork: { cursor: "c1", itemCount: 212, lastOrdinal: 400 } });
    expect(anchor.deferredWork).toEqual({ more: 211, anchorId: "i1" });
    expect(map(tool).deferredWork).toBeUndefined();
    expect(map({ ...tool, deferredWork: { cursor: "c1", itemCount: 1, lastOrdinal: 1 } }).deferredWork).toBeUndefined();
  });

  it("labels an action tool's call by its action (R8, #25423)", () => {
    const click = map({ type: "dynamic_tool", toolName: "mcp__t3-code__preview_act", input: { action: "click", ref: "e3" }, toolSource: null });
    const bare = map({ type: "dynamic_tool", toolName: "mcp__t3-code__preview_act", input: {}, toolSource: null });
    const clickLabel = resolveT3McpToolDefinition("preview_click")?.displayName;
    expect(clickLabel).toBeTruthy();
    expect(click).toMatchObject({ kind: "tool", t3Tool: "preview_act", t3ToolLabel: clickLabel });
    expect(bare).toMatchObject({ kind: "tool", t3Tool: "preview_act", t3ToolLabel: resolveT3McpToolDefinition("preview_act")?.displayName });
    expect(clickLabel).not.toBe(resolveT3McpToolDefinition("preview_act")?.displayName);
  });
});

describe("runWorkStartedAt", () => {
  const run = (fields: Record<string, unknown>) => ({ requestedAt: "2026-10-14T17:39:25.686Z", ...fields }) as never;

  it("counts a steered run from its first attempt, not the restart (QA-006)", () => {
    // T3 moves run.startedAt to the steering_restart attempt; attempt 1 began 2.7 s earlier.
    const steered = run({ startedAt: "2026-10-14T17:39:28.391Z", workStartedAt: undefined });
    expect(runWorkStartedAt(steered, Date.parse("2026-10-14T17:39:25.710Z"))).toBe("2026-10-14T17:39:25.710Z");
  });

  it("keeps the run's own start when it has one attempt, and null before it starts", () => {
    const plain = run({ startedAt: "2026-10-14T17:35:17.097Z", workStartedAt: undefined });
    expect(runWorkStartedAt(plain, Date.parse("2026-10-14T17:35:17.120Z"))).toBe("2026-10-14T17:35:17.097Z");
    expect(runWorkStartedAt(plain, undefined)).toBe("2026-10-14T17:35:17.097Z");
    expect(runWorkStartedAt(run({ startedAt: null, workStartedAt: undefined }), Date.parse("2026-10-14T17:35:17.120Z"))).toBeNull();
  });

  it("prefers a wake run's workStartedAt (the work it continues)", () => {
    const wake = run({ startedAt: "2026-10-14T18:00:00.000Z", workStartedAt: "2026-10-14T17:50:00.000Z" });
    expect(runWorkStartedAt(wake, Date.parse("2026-10-14T18:00:00.010Z"))).toBe("2026-10-14T17:50:00.000Z");
  });
});

describe("requestInterruption (B13)", () => {
  const closed = (status: string, reason: string, decision?: string) => ({ status, decision, responseCapability: { type: "not_resumable", reason } }) as never;
  it("tells a server restart or shutdown from a Stop, a deleted thread and an ended session", () => {
    expect(requestInterruption(closed("expired", "The server restarted before this runtime request was resolved."))).toBe("restart");
    expect(requestInterruption(closed("cancelled", "The server shut down before this runtime request was resolved."))).toBe("shutdown");
    expect(requestInterruption(closed("cancelled", "The run was interrupted."))).toBe("stop");
    expect(requestInterruption(closed("cancelled", "The thread was deleted."))).toBe("deleted");
    expect(requestInterruption(closed("expired", "Provider session released."))).toBe("session");
    // A real restart: T3 closes the sessions while it shuts down (cancelled, before the new process).
    expect(requestInterruption(closed("cancelled", "Provider session was closed before this runtime request was resolved."))).toBe("session-closed");
    expect(requestInterruption(closed("expired", "Provider session failed before this runtime request was resolved."))).toBe("session-failed");
  });
  it("is null for answered or open requests", () => {
    expect(requestInterruption(closed("resolved", "x", "decline"))).toBeNull();
    expect(requestInterruption(closed("expired", "The server restarted before this runtime request was resolved.", "accept"))).toBeNull();
    expect(requestInterruption({ status: "pending", decision: undefined, responseCapability: { type: "live", providerSessionId: "s" } } as never)).toBeNull();
    // Cancelled with no reason: the feed decides by the server's start time.
    expect(requestInterruption({ status: "cancelled", decision: undefined, responseCapability: { type: "live", providerSessionId: "s" } } as never)).toBe("unexplained");
  });
});

describe("providerReportedAt (RC2-01)", () => {
  it("is the newest usage report of the run's provider turns, else null", () => {
    const projection = {
      attempts: [
        { id: "attempt-1", runId: "run-1" },
        { id: "attempt-2", runId: "run-1" },
        { id: "attempt-3", runId: "run-2" },
      ],
      providerTurns: [
        // The empty thought's snapshot, then the text's (round-1 log, turn 3).
        { runAttemptId: "attempt-1", tokenUsage: { usedTokens: 1, inputTokens: 1, outputTokens: 0, updatedAt: "2026-10-15T18:29:20.781Z" } },
        { runAttemptId: "attempt-2", tokenUsage: { usedTokens: 2, inputTokens: 1, outputTokens: 1, updatedAt: "2026-10-15T18:29:26.227Z" } },
        { runAttemptId: "attempt-1" },
        { runAttemptId: "attempt-3", tokenUsage: { usedTokens: 3, inputTokens: 2, outputTokens: 1, updatedAt: "2026-10-15T18:40:00.000Z" } },
        { runAttemptId: null, tokenUsage: { usedTokens: 4, inputTokens: 3, outputTokens: 1, updatedAt: "2026-10-15T18:50:00.000Z" } },
        // A compaction's report: the context size only, no block's snapshot. Never "Writing".
        { runAttemptId: "attempt-3", tokenUsage: { usedTokens: 4_000, updatedAt: "2026-10-15T18:45:00.000Z" } },
      ],
    } as never;
    expect(providerReportedAt(projection, "run-1")).toBe("2026-10-15T18:29:26.227Z");
    expect(providerReportedAt(projection, "run-2")).toBe("2026-10-15T18:40:00.000Z");
    expect(providerReportedAt(projection, "run-9")).toBeNull();
    // Only a compaction report: nothing to go by.
    expect(providerReportedAt({ attempts: [{ id: "a", runId: "r" }], providerTurns: [{ runAttemptId: "a", tokenUsage: { usedTokens: 9, updatedAt: "2026-10-15T18:45:00.000Z" } }] } as never, "r")).toBeNull();
    // The view carries it only while a run works.
    expect(replayThreadChat(recording.stream)!.activity.providerReportedAt).toBeNull();
  });
});

describe("requests T3 left pending on a run that ended (RC-05)", () => {
  // T3's Claude adapter drops a Stop-cut permission callback without closing its request: replay
  // the fake recording to its first card, then end that run the way a Stop does.
  const decodeItem = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2ThreadStreamItem));
  const projectionAt = (predicate: (chat: ReturnType<typeof toThreadChatView>) => boolean) => {
    let projection: OrchestrationV2ThreadProjection | null = null;
    for (const raw of recording.stream) {
      const item = decodeItem(raw);
      if (item.kind === "snapshot") projection = item.projection;
      else if (item.kind === "event") projection = applyOrchestrationV2ProjectionEvent(projection, item.event);
      if (projection !== null && predicate(toThreadChatView(projection))) return projection;
    }
    throw new Error("no such point in the recording");
  };
  const waiting = projectionAt((chat) => chat.pending.approvals.length > 0);
  const ended = (status: string): OrchestrationV2ThreadProjection => ({
    ...waiting,
    runs: waiting.runs.map((candidate, index) => (index === 0 ? { ...candidate, status: status as never, completedAt: DateTime.makeUnsafe("2026-10-15T19:01:43Z") } : candidate)),
  });

  it("are not pending, and read cancelled by the Stop with the run's end as their time", () => {
    const before = toThreadChatView(waiting);
    const requestId = before.pending.approvals[0]!.requestId;
    const after = toThreadChatView(ended("interrupted"));
    expect(after.pending.approvals).toEqual([]);
    expect(after.requests.find((request) => request.id === requestId)).toMatchObject({ status: "cancelled", decision: null, interruption: "stop", resolvedAt: "2026-10-15T19:01:43.000Z", leftOpen: true });
    // Only such a request may be closed in T3 by `closeLeftOpen`; never one its run still waits on.
    expect(leftOpenRefusal(requestId, after)).toBeNull();
    expect(leftOpenRefusal(requestId, before)).toMatch(/not one the server left open/);
    expect(leftOpenRefusal("runtime-request:other", after)).toMatch(/No such request/);
    expect(leftOpenRefusal(requestId, null)).toMatch(/isn't loaded/);
    expect(before.requests.some((request) => request.leftOpen === true)).toBe(false);
    // Any other end: closed too, not as a Stop.
    expect(toThreadChatView(ended("failed")).requests.find((request) => request.id === requestId)).toMatchObject({ status: "cancelled", interruption: "run-ended" });
    // While the run still works (or waits on background work) the card stays.
    expect(toThreadChatView(ended("waiting")).pending.approvals.map((approval) => approval.requestId)).toEqual([requestId]);
  });

  it("names who made each queued message (the handoff worker judges it while it waits in view)", () => {
    const done = projectionAt((chat) => chat.runs.length === 2 && chat.runs.every((run) => run.status === "completed"));
    const last = done.runs.at(-1)!;
    const message = done.messages.find((candidate) => candidate.role === "user")!;
    const projection: OrchestrationV2ThreadProjection = {
      ...done,
      runs: [...done.runs, { ...last, id: "run:queued" as never, ordinal: last.ordinal + 1, status: "queued", userMessageId: "message:queued" as never, startedAt: null, completedAt: null }],
      messages: [...done.messages, { ...message, id: "message:queued" as never, runId: "run:queued" as never, text: "and another thing", creationSource: "server" as never, senderThreadId: "thread:other" as never }],
    };
    expect(toThreadChatView(projection).queue.messages).toEqual([
      expect.objectContaining({ runId: "run:queued", messageId: "message:queued", text: "and another thing", createdBy: message.createdBy, creationSource: "server", senderThreadId: "thread:other" }),
    ]);
  });

  it("carries the provider's reason and why a full-access chat still asks (T3 #22546)", () => {
    // The approval's turn item comes after its runtime request: the point where both are there.
    const both = projectionAt((chat) => chat.pending.approvals.length > 0 && chat.items.some((item) => item.kind === "approval" && item.requestId === chat.pending.approvals[0]!.requestId));
    const requestId = toThreadChatView(both).pending.approvals[0]!.requestId;
    expect(toThreadChatView(both).pending.approvals[0]).toMatchObject({ reason: null, fullAccessOverride: null });
    const asked = (extra: Record<string, unknown>): OrchestrationV2ThreadProjection => ({
      ...both,
      turnItems: both.turnItems.map((item) => (item.type === "approval_request" && item.requestId === requestId ? { ...item, ...extra } : item)) as never,
    });
    expect(toThreadChatView(asked({ reason: "Matched an ask rule: Bash(rm:*)", fullAccessOverride: "ask_rule" })).pending.approvals[0]).toMatchObject({ reason: "Matched an ask rule: Bash(rm:*)", fullAccessOverride: "ask_rule" });
    expect(toThreadChatView(asked({ fullAccessOverride: "provider_check" })).pending.approvals[0]).toMatchObject({ reason: null, fullAccessOverride: "provider_check" });
  });

  it("is what the interrupt command answers cancel: the live approvals of the run it stops", () => {
    const chat = toThreadChatView(waiting);
    const [approval] = chat.pending.approvals;
    expect(approvalsStopLeavesOpen(chat, null)).toEqual([approval!.requestId]);
    expect(approvalsStopLeavesOpen(chat, approval!.runId)).toEqual([approval!.requestId]);
    expect(approvalsStopLeavesOpen(chat, "run-other")).toEqual([]);
    expect(approvalsStopLeavesOpen({ ...chat, pending: { ...chat.pending, approvals: [{ ...approval!, live: false }] } }, null)).toEqual([]);
    expect(approvalsStopLeavesOpen(null, null)).toEqual([]);
  });

  it("names no run when helpers work, so T3's Stop is thread.stop and ends them too (B2)", () => {
    const chat = toThreadChatView(waiting);
    const [approval] = chat.pending.approvals;
    const helper = (status: string, childThreadId: string | null = "t-child") => ({ ...chat, items: [...chat.items, { kind: "subagent", id: "i-helper", status, childThreadId, prompt: "look", progress: null, result: null } as never] });
    expect(stopPlan({ chat }, approval!.runId)).toEqual({ runId: approval!.runId, open: [approval!.requestId] });
    for (const status of ["running", "pending", "waiting"]) expect(stopPlan({ chat: helper(status) }, approval!.runId)).toEqual({ runId: null, open: [approval!.requestId] });
    // A finished helper, or a provider's own subagent (no chat of its own), leaves the run named.
    expect(stopPlan({ chat: helper("completed") }, approval!.runId).runId).toBe(approval!.runId);
    expect(stopPlan({ chat: helper("running", null) }, approval!.runId).runId).toBe(approval!.runId);
    // From the shell row (roster Stop): background work, helpers included, names no run.
    const row = { pendingRuntimeRequest: null, activeRunId: "run-1", backgroundTasks: 0 } as never;
    expect(stopPlan({ row }, "run-1")).toEqual({ runId: "run-1", open: [] });
    expect(stopPlan({ row: { ...(row as object), backgroundTasks: 2 } as never }, "run-1")).toEqual({ runId: null, open: [] });
    expect(stopPlan({ row: null }, null)).toEqual({ runId: null, open: [] });
  });

  it("ends a command or tool T3 still shows running once its run ended: nothing will report it (RC3-03)", () => {
    // The recording's first command or tool call, as T3 shows one Codex never closed: still running.
    const isCall = (item: { readonly kind: string; readonly runId: string | null }) => (item.kind === "command" || item.kind === "tool") && item.runId !== null;
    const found = projectionAt((chat) => chat.items.some(isCall));
    const running = toThreadChatView(found).items.find(isCall)!;
    const at: OrchestrationV2ThreadProjection = {
      ...found,
      visibleTurnItems: found.visibleTurnItems.map((row) => (row.item.id === running.id ? { ...row, item: { ...row.item, status: "running" } } : row)) as never,
    };
    const runIndex = at.runs.findIndex((run) => run.id === running.runId);
    const endRun = (status: string): OrchestrationV2ThreadProjection => ({ ...at, runs: at.runs.map((run, index) => (index === runIndex ? { ...run, status: status as never } : run)) });
    const settled = toThreadChatView(endRun("completed")).items.find((item) => item.id === running.id)!;
    expect(settled.status).toBe(UNREPORTED_STATUS);
    expect(settled.kind).toBe(running.kind);
    // While the run still works, or waits, it is running as T3 says.
    expect(toThreadChatView(endRun("running")).items.find((item) => item.id === running.id)!.status).toBe("running");
    expect(toThreadChatView(endRun("waiting")).items.find((item) => item.id === running.id)!.status).toBe("running");
    // Pure: commands and tools only, live statuses only, ended runs only.
    expect(itemEndedUnreported({ kind: "command", status: "running", runId: "r" }, "completed")).toBe(true);
    expect(itemEndedUnreported({ kind: "tool", status: "pending", runId: "r" }, "failed")).toBe(true);
    expect(itemEndedUnreported({ kind: "command", status: "completed", runId: "r" }, "completed")).toBe(false);
    expect(itemEndedUnreported({ kind: "assistant", status: "running", runId: "r" }, "completed")).toBe(false);
    expect(itemEndedUnreported({ kind: "command", status: "running", runId: "r" }, "running")).toBe(false);
    expect(itemEndedUnreported({ kind: "command", status: "running", runId: "r" }, undefined)).toBe(false);
  });

  it("keeps a question answered by message open after its run", () => {
    const live = { status: "pending", responseCapability: { type: "live", providerSessionId: "s" } } as never;
    expect(requestEndedWithRun(live, "interrupted")).toBe("stop");
    expect(requestEndedWithRun(live, "completed")).toBe("run-ended");
    expect(requestEndedWithRun(live, "running")).toBeNull();
    expect(requestEndedWithRun(live, undefined)).toBeNull();
    expect(requestEndedWithRun({ status: "pending", responseCapability: { type: "message" } } as never, "completed")).toBeNull();
    expect(requestEndedWithRun({ status: "resolved", responseCapability: { type: "live", providerSessionId: "s" } } as never, "interrupted")).toBeNull();
  });
});

describe("open requests the server has not confirmed (a reload from the cache)", () => {
  const decodeItem = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2ThreadStreamItem));
  let waiting: OrchestrationV2ThreadProjection | null = null;
  for (const raw of recording.stream) {
    const item = decodeItem(raw);
    if (item.kind === "snapshot") waiting = item.projection;
    else if (item.kind === "event") waiting = applyOrchestrationV2ProjectionEvent(waiting, item.event);
    if (waiting !== null && toThreadChatView(waiting).pending.approvals.length > 0) break;
  }
  const projection = waiting!;
  const requestId = toThreadChatView(projection).pending.approvals[0]!.requestId;
  const meta = (status: string) => ({ status, error: null, history: { hasMoreHistory: false, loading: false, error: null } });
  const hasCard = (chat: ReturnType<typeof toThreadChatView>) =>
    chat.pending.approvals.some((approval) => approval.requestId === requestId) || chat.items.some((item) => item.kind === "approval" && item.requestId === requestId);
  // A secret request still waiting, as its turn item (the same row shape the server sends).
  const lastRow = projection.visibleTurnItems.at(-1)!;
  const secretRow = {
    ...lastRow,
    position: lastRow.position + 1,
    sourceItemId: "secret-item",
    item: { ...lastRow.item, id: "secret-item", type: "secret_request", label: "API key", reason: "to call the API", secretStatus: "pending" },
  } as never;
  const withSecret: OrchestrationV2ThreadProjection = { ...projection, visibleTurnItems: [...projection.visibleTurnItems, secretRow] };

  it("shows no card and no answerable row until the thread is live, then shows them", () => {
    const mapper = createChatViewMapper();
    for (const status of ["empty", "cached", "synchronizing"]) {
      const chat = mapper(withSecret, meta(status));
      expect(chat.sync.status).toBe(status);
      expect(chat.pending).toEqual({ approvals: [], questions: [] });
      expect(hasCard(chat)).toBe(false);
      expect(chat.items.some((item) => item.kind === "secret")).toBe(false);
      // The rest of the chat paints from the cache as it was.
      expect(chat.items.some((item) => item.kind === "user")).toBe(true);
    }
    const live = mapper(withSecret, meta("live"));
    expect(hasCard(live)).toBe(true);
    expect(live.items.some((item) => item.kind === "secret" && item.secretStatus === "pending")).toBe(true);
    // A reconnect after that is not the server's word either.
    expect(hasCard(mapper(withSecret, meta("synchronizing")))).toBe(false);
  });

  it("keeps answered requests' outcome rows while cached", () => {
    const done = replayThreadChat(recording.stream)!;
    const answered = done.items.filter((item) => item.kind === "approval");
    expect(answered).toHaveLength(2);
    let finalProjection: OrchestrationV2ThreadProjection | null = null;
    for (const raw of recording.stream) {
      const item = decodeItem(raw);
      if (item.kind === "snapshot") finalProjection = item.projection;
      else if (item.kind === "event") finalProjection = applyOrchestrationV2ProjectionEvent(finalProjection, item.event);
    }
    const cached = createChatViewMapper()(finalProjection!, meta("cached"));
    expect(cached.items.filter((item) => item.kind === "approval").map((item) => item.id)).toEqual(answered.map((item) => item.id));
  });
});

describe("a reply that repeats the server's sender line, as the launcher reads it", () => {
  // The launcher relays a reply to Slack, Telegram, a room or a handoff's answer from the script
  // client's `threadChat`, which is this view (script.ts): the line never leaves with it.
  it("is without it in the chat view", () => {
    const name = ["T", "3"].join("");
    const note = `[${name} Code: scheduled task "scheduled-task:abc" sent this prompt, not the user typing in this chat.]`;
    const stream = (JSON.parse(JSON.stringify(recording.stream)) as Array<{ kind: string; event?: { type: string; payload: { type?: string; text?: string } } }>).map((raw) => {
      const payload = raw.event?.type === "turn-item.updated" ? raw.event.payload : null;
      if (payload?.type === "assistant_message" && typeof payload.text === "string") payload.text = `${note}\n\n${payload.text}`;
      return raw;
    });
    const replies = replayThreadChat(stream)!.items.flatMap((item) => (item.kind === "assistant" ? [item.text] : []));
    const original = replayThreadChat(recording.stream)!.items.flatMap((item) => (item.kind === "assistant" ? [item.text] : []));
    expect(replies.length).toBeGreaterThan(0);
    expect(replies).toEqual(original);
  });
});

