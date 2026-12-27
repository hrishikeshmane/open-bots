/**
 * The chat read model: one thread's projection (plus its sync and history state) mapped to our
 * plain ThreadChatView. Shared by the live `thread.chatAtom` and the fixture replays, so a test
 * sees exactly what the UI sees.
 *
 * T3 knowledge stays here: which helpers decide "working", the interruptible run, the queue, the
 * pending requests (runtime requests, not turn items: the item lags its request by an event),
 * question answers back-filled from requests, wire-truncated tool inputs, T3's own tool names.
 *
 * `createChatViewMapper()` keeps per-row caches, so items whose projected row did not change keep
 * their identity and only the streaming row re-renders. Make one mapper per thread.
 */
import { createQuestionHistoryProjector, derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import {
  deriveRunlessWorkStartedAt,
  deriveThreadActivityRun,
  deriveThreadRuntime,
  threadRuntimeHasInterruptibleRun,
} from "@t3tools/client-runtime/state/thread-execution";
import { resolveThreadWorkingStartedAt, threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { deriveThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
// Types only: declares `inlineMath` (remark-math adds it to mdast's node types). thread-workflows
// reaches T3's markdownLinks.ts, which compares with it but doesn't import what declares it, so a
// package that never shows a formula (bot-kit, fake-agent) could not compile that file.
import type {} from "@t3tools/shared/markdownMath";
import { turnItemIsWorkspacePreparation } from "@t3tools/client-runtime/state/turn-item-presentation";
import { commandProgramName } from "@t3tools/client-runtime/work-log/command-label";
import { idleCompactionOf, orchestrationV2RunWorkStartedAt, type OrchestrationV2ProjectedTurnItem, type OrchestrationV2ThreadProjection, type OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { resolveT3McpToolDefinition, resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { compactDynamicToolOutput, htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";

import { kindSaysNeverRan, resultSaysNeverRan, toolOutputText } from "./callOutcome.ts";
import { createCodexTurnFailureOverlay } from "./codexTurnFailure.ts";
import { createGateStopOverlay } from "./gateStop.ts";
import { contextWindowView, latestProviderTurnTokenUsage } from "./contextWindow.ts";
import { providerWords, serverCopy, serverNote, serverSentence, withoutSenderNote } from "./copy.ts";
import { presentResumeCompaction } from "./resumeCompaction.ts";
import { scheduledTaskIdOfMessageId } from "./scheduledRuns.ts";
import { shareStructure } from "./structural.ts";
import { helperParentOf } from "./threadView.ts";
import { isoOrNull } from "./time.ts";
import { UNREPORTED_STATUS } from "./types.ts";
import { modelRefOf } from "./modelSelection.ts";
import type {
  ChatAnswers,
  ChatApprovalOption,
  ChatAttachmentView,
  ChatItem,
  ChatQuestion,
  ChatRun,
  ChatToolInput,
  RequestInterruption,
  ThreadChatView,
} from "./types.ts";

type Projection = OrchestrationV2ThreadProjection;
type Row = OrchestrationV2ProjectedTurnItem;
type Item = OrchestrationV2TurnItem;

/** Thread state the mapper reads besides the projection (client-runtime's EnvironmentThreadState). */
export interface ChatStateMeta {
  readonly status: string;
  readonly error: string | null;
  readonly history: { readonly hasMoreHistory: boolean; readonly loading: boolean; readonly error: string | null };
}

const NO_PENDING: ThreadChatView["pending"] = { approvals: [], questions: [] };

export const LIVE_META: ChatStateMeta = { status: "live", error: null, history: { hasMoreHistory: false, loading: false, error: null } };

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

function attachments(value: unknown): ReadonlyArray<ChatAttachmentView> {
  if (!Array.isArray(value)) return [];
  return value.map((raw) => {
    const record = raw as Record<string, unknown>;
    return {
      id: String(record.id ?? ""),
      type: String(record.type ?? "file"),
      name: String(record.name ?? "attachment"),
      mimeType: String(record.mimeType ?? "application/octet-stream"),
      sizeBytes: num(record.sizeBytes),
    };
  });
}

export function toChatQuestions(value: unknown): ReadonlyArray<ChatQuestion> {
  if (!Array.isArray(value)) return [];
  return value.map((raw) => {
    const question = raw as Record<string, unknown>;
    return presentResumeCompaction({
      id: String(question.id),
      header: String(question.header ?? ""),
      question: String(question.question ?? ""),
      options: (Array.isArray(question.options) ? question.options : []).map((option) => {
        const record = option as Record<string, unknown>;
        const label = String(record.label ?? "");
        return { label, description: String(record.description ?? ""), value: str(record.value) ?? label };
      }),
      multiSelect: question.multiSelect === true,
      // T3 shows free text unless the provider turns it off (web/mobile `allowCustomAnswer !== false`).
      allowCustomAnswer: question.allowCustomAnswer !== false,
      required: question.required !== false,
      initialAnswer: str(question.initialAnswer),
    });
  });
}

function toAnswers(value: unknown): ChatAnswers | null {
  if (value === null || typeof value !== "object") return null;
  const out: Record<string, string | ReadonlyArray<string>> = {};
  for (const [key, answer] of Object.entries(value as Record<string, unknown>)) {
    if (typeof answer === "string") out[key] = answer;
    else if (Array.isArray(answer)) out[key] = answer.filter((entry): entry is string => typeof entry === "string");
    else if (answer && typeof answer === "object" && "text" in answer && typeof answer.text === "string") out[key] = answer.text;
  }
  return out;
}

function toApprovalOptions(value: unknown): ReadonlyArray<ChatApprovalOption> | null {
  if (!Array.isArray(value)) return null;
  return value.map((raw) => {
    const record = raw as Record<string, unknown>;
    return { decision: String(record.decision ?? ""), label: String(record.label ?? ""), warning: str(record.warning) };
  });
}

/** A JSON-safe copy of a tool input; T3's wire summary of a >16 KB input becomes `truncated`. */
export function toToolInput(value: unknown): ChatToolInput {
  if (value === undefined || value === null) return { kind: "none" };
  if (typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (record.truncated === true && typeof record.summary === "string" && keys.every((key) => key === "summary" || key === "truncated")) {
      return { kind: "truncated", preview: record.summary };
    }
    try {
      return { kind: "object", value: JSON.parse(JSON.stringify(record)) as Record<string, unknown> };
    } catch {
      return { kind: "other", text: "Unserializable input" };
    }
  }
  if (typeof value === "string") return { kind: "other", text: value };
  try {
    return { kind: "other", text: JSON.stringify(value) };
  } catch {
    return { kind: "other", text: String(value) };
  }
}

function outputIds(output: ReturnType<typeof compactDynamicToolOutput>): Readonly<Record<string, string>> {
  if (output === undefined) return {};
  const ids: Record<string, string> = {};
  for (const key of ["threadId", "messageId", "taskId", "scheduledTaskId"] as const) {
    const value = output[key];
    if (typeof value === "string") ids[key] = value;
  }
  return ids;
}

/** The message a turn item was made from, by the server's id for it (IdAllocator.ts `userTurnItem`); null for any other item. */
function messageIdOfItem(itemId: string): string | null {
  const encoded = /^turn-item:message:(.+)$/.exec(itemId)?.[1];
  try {
    return encoded === undefined ? null : decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

function notificationSource(value: unknown): string {
  return value && typeof value === "object" && "kind" in value && typeof value.kind === "string" ? value.kind : "background_task";
}

/** The `/compact` T3 sent on its own to a quiet chat (#21682, #24334), and why; absent for anyone's own. */
function idleCompactionField(item: Extract<Item, { type: "user_message" }>, record: Record<string, unknown>): { readonly idleCompaction?: string } {
  const why = idleCompactionOf({
    role: "user",
    text: item.text,
    attachments: item.attachments,
    createdBy: record.createdBy as never,
    creationSource: record.creationSource as never,
    idleCompaction: item.idleCompaction,
  });
  return why === undefined ? {} : { idleCompaction: why };
}

/** A collapsed work group's anchor (#26240): how many steps it hides, and the row id that loads them. */
function deferredWorkOf(row: Row): { readonly deferredWork?: { readonly more: number; readonly anchorId: string } } {
  const deferred = row.item.deferredWork;
  if (deferred === undefined || deferred.itemCount <= 1) return {};
  return { deferredWork: { more: deferred.itemCount - 1, anchorId: row.sourceItemId } };
}

/** One projected row to our ChatItem. Pure; unknown item types map to `kind: "unknown"`. */
export function toChatItem(row: Row): ChatItem {
  const item = row.item as Item;
  const record = item as unknown as Record<string, unknown>;
  const native = item.nativeItemRef as { nativeId?: unknown } | null;
  const common = {
    id: item.id,
    type: item.type,
    status: item.status,
    title: item.title,
    runId: item.runId,
    providerTurnId: item.providerTurnId,
    nativeId: str(native?.nativeId),
    parentItemId: item.parentItemId,
    position: row.position,
    visibility: row.visibility,
    startedAt: isoOrNull(item.startedAt),
    completedAt: isoOrNull(item.completedAt),
    updatedAt: isoOrNull(item.updatedAt),
    ...deferredWorkOf(row),
  };
  switch (item.type) {
    case "user_message":
      return {
        ...common,
        kind: "user",
        messageId: item.messageId,
        text: item.text,
        attachments: attachments(item.attachments),
        inputIntent: item.inputIntent,
        createdBy: str(record.createdBy),
        creationSource: str(record.creationSource),
        scheduledTaskId: item.scheduledTaskId ?? null,
        senderThreadId: item.senderThreadId ?? null,
        ...idleCompactionField(item, record),
        ...(item.freshContext === true ? { freshContext: true as const } : {}),
      };
    case "assistant_message":
      return { ...common, kind: "assistant", messageId: item.messageId, text: withoutSenderNote(item.text, item.streaming), streaming: item.streaming, attachments: attachments(item.attachments) };
    case "reasoning":
      return { ...common, kind: "reasoning", text: item.text, streaming: item.streaming };
    case "proposed_plan":
      return { ...common, kind: "plan", planId: item.planId, markdown: item.markdown, streaming: item.streaming };
    case "todo_list":
      return {
        ...common,
        kind: "todo",
        steps: item.steps.map((step) => ({ id: step.id, text: step.text, status: step.status })),
        explanation: item.explanation ?? null,
      };
    case "user_input_request":
      return {
        ...common,
        kind: "question",
        requestId: item.requestId,
        questions: toChatQuestions(item.questions),
        answers: item.questionAnswer ? toAnswers(item.questionAnswer.answers) : null,
      };
    case "approval_request":
      return {
        ...common,
        kind: "approval",
        requestId: item.requestId,
        requestKind: item.requestKind,
        prompt: item.prompt ?? null,
        appName: item.appName ?? null,
        options: toApprovalOptions(item.options),
      };
    case "secret_request":
      return { ...common, kind: "secret", label: item.label, reason: item.reason, placeholder: item.placeholder ?? null, secretStatus: item.secretStatus };
    case "command_execution":
      return {
        ...common,
        kind: "command",
        command: item.input,
        program: commandProgramName(item.input),
        exitCode: item.exitCode ?? null,
        failed: item.status === "failed" || item.outputIndicatesFailure === true || (item.exitCode !== undefined && item.exitCode !== 0),
        outputOmitted: item.outputOmitted === true,
        // Only a failure with no exit code can be one that never started (a command that ran has one or says "Exit code").
        ...((item.status === "failed" || item.outputIndicatesFailure === true) && item.exitCode === undefined && (kindSaysNeverRan(item.toolNonExecutionKind) || (typeof item.output === "string" && resultSaysNeverRan(item.output))) ? { neverRan: true as const } : {}),
        workspacePreparation: turnItemIsWorkspacePreparation(item),
      };
    case "file_change": {
      const paths = (item.changes ?? []).map((change) => change.path);
      return {
        ...common,
        kind: "file_change",
        fileName: item.fileName,
        paths: paths.length > 0 ? paths : [item.fileName],
        additions: item.additions ?? null,
        deletions: item.deletions ?? null,
      };
    }
    case "file_search":
      return { ...common, kind: "file_search", pattern: item.pattern ?? null, resultCount: item.results ? item.results.length : null };
    case "web_search":
      return {
        ...common,
        kind: "web_search",
        patterns: [...(item.patterns ?? [])],
        results: (item.results ?? []).map((result) => ({ title: result.title ?? null, url: result.url ?? null })),
      };
    case "dynamic_tool": {
      const output = compactDynamicToolOutput(item.output);
      const html = htmlRenderFromToolItem(item);
      const source = item.toolSource as { key?: unknown; name?: unknown; kind?: unknown } | undefined;
      return {
        ...common,
        kind: "tool",
        toolName: item.toolName,
        t3Tool: resolveT3McpToolId(item.toolName),
        // An action tool (preview_act, t3_queue…) labels each call by its action (#25423).
        t3ToolLabel: serverCopy(resolveT3McpToolDefinition(item.toolName, item.input)?.displayName ?? null),
        toolSource: source ? { key: String(source.key), name: String(source.name), kind: String(source.kind) } : null,
        input: toToolInput(item.input),
        outputFailed: output?.isError === true || item.status === "failed",
        outputOmitted: item.outputOmitted === true,
        ...((output?.isError === true || item.status === "failed") && (kindSaysNeverRan(item.toolNonExecutionKind) || resultSaysNeverRan(toolOutputText(item.output))) ? { neverRan: true as const } : {}),
        outputIds: outputIds(output),
        htmlRender: html
          ? { attachmentId: html.attachmentId, title: html.title, reference: JSON.parse(JSON.stringify(html)) as Record<string, unknown> }
          : null,
      };
    }
    case "subagent":
      return { ...common, kind: "subagent", prompt: item.prompt, progress: item.progress ?? null, result: item.result, childThreadId: item.childThreadId };
    case "notification":
      return {
        ...common,
        kind: "notification",
        standsForMessageId: messageIdOfItem(item.id),
        source: notificationSource(item.source),
        outcome: item.outcome,
        // Only the server's own row ("T3 Code restarted and resumed this turn", its fixed note line)
        // in OpenBots' words (copy.ts); a summary or detail built from the Bot's work (a command,
        // a delegated task's prompt) stays exactly as it is.
        summary: notificationSource(item.source) === "system" ? serverSentence(item.summary) : item.summary,
        detail: notificationSource(item.source) === "system" ? serverNote(item.detail ?? null) : (item.detail ?? null),
      };
    case "error":
      return {
        ...common,
        kind: "error",
        failureClass: item.failure.class,
        message: providerWords(item.failure.message),
        code: item.failure.code,
        retryable: item.failure.retryable,
        resetAt: item.failure.resetAt ?? null,
        retry: item.retry ? { attempt: item.retry.attempt, maxAttempts: item.retry.maxAttempts } : null,
      };
    case "system_notice":
      return { ...common, kind: "notice", message: serverSentence(item.message) };
    case "run_interrupt_request":
      return { ...common, kind: "interrupt_request", message: item.message };
    case "run_interrupt_result":
      return { ...common, kind: "interrupt_result", message: item.message };
    case "compaction":
      return { ...common, kind: "compaction", summary: item.summary ?? null };
    case "handoff":
      return {
        ...common,
        kind: "handoff",
        toModel: item.toModel ?? null,
        toProviderInstanceId: item.toProviderInstanceId,
        fromProviderInstanceIds: [...item.fromProviderInstanceIds],
        fromModels: (item.fromModelSelections ?? []).map((selection) => selection.model),
      };
    case "fork":
      return { ...common, kind: "fork", targetThreadId: item.targetThreadId };
    case "thread_created":
      return { ...common, kind: "thread_created", targetThreadId: item.targetThreadId, targetModel: item.targetModel };
    case "checkpoint":
      return { ...common, kind: "checkpoint" };
    default:
      // Shown as a chip by its title when it has no run (feed.ts).
      return { ...common, title: serverSentence(common.title), kind: "unknown" };
  }
}

/**
 * Why T3 closed a runtime request unanswered, from its `not_resumable` reason (T3's own wording:
 * ProviderRuntimeRecoveryService "The server restarted / shut down before this runtime request
 * was resolved.", Orchestrator "The run was interrupted.", ThreadDeletion "The thread was
 * deleted.", ProviderSessionManager's session release). Null when answered or still open.
 */
export function requestInterruption(request: Pick<Projection["runtimeRequests"][number], "status" | "decision" | "responseCapability">): RequestInterruption | null {
  if (request.decision !== undefined || (request.status !== "expired" && request.status !== "cancelled")) return null;
  // Closed with no word on why: the feed ties it to a restart only by its time (B13).
  if (request.responseCapability.type !== "not_resumable") return "unexplained";
  const reason = request.responseCapability.reason;
  if (/server restarted/i.test(reason)) return "restart";
  if (/server shut down/i.test(reason)) return "shutdown";
  if (/run was interrupted/i.test(reason)) return "stop";
  if (/thread was deleted/i.test(reason)) return "deleted";
  // ProviderSessionManager's release: closed (server shutdown, a provider that quit, a login
  // change; idle release expires them) or failed (the session crashed).
  if (/session was closed/i.test(reason)) return "session-closed";
  if (/session failed/i.test(reason)) return "session-failed";
  return "session";
}

/** Run statuses after which nothing the run asked can be answered any more. */
const ENDED_RUN: ReadonlySet<string> = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);

/**
 * Whether a command or tool item T3 still shows as running belongs to a run that has ended, so
 * nothing will ever report how it ended. Codex 0.162 sends no `item/completed` for an approved
 * command its read-only sandbox refused (verify-codex-bots-offline c3: a plain failure and a
 * success are closed, the refused write never is), and T3 keeps an open command after a completed
 * turn as background work (CodexAdapterV2 `finalizeCodexTurn` closes items only for interrupted or
 * failed turns). QA round 3 RC3-03: the step read "Running" for good. The view marks such an item
 * `unreported` (not live, not ok, not a failure: its result is unknown).
 */
export function itemEndedUnreported(item: Pick<ChatItem, "kind" | "status" | "runId">, runStatus: string | null | undefined): boolean {
  if (item.kind !== "command" && item.kind !== "tool") return false;
  if (item.status !== "running" && item.status !== "pending" && item.status !== "waiting") return false;
  return runStatus !== null && runStatus !== undefined && ENDED_RUN.has(runStatus);
}

type Request = Projection["runtimeRequests"][number];

/**
 * How a request T3 still lists as pending ended with its run, or null when it is really open.
 *
 * T3's Claude adapter drops the permission callback a Stop cuts off without closing its runtime
 * request (only live `user_input` requests are cancelled at turn end), so a file-change or command
 * approval stays "pending" and live after its run was interrupted (real-Claude QA RC-05; FOUNDATION
 * "Upstream asks"). Nothing can act on it any more, so the view reads it the way T3's own Stop
 * fallback (Orchestrator `settleInterruptedRun`) records it: cancelled, "the run was interrupted"
 * (`stop`), or `run-ended` for a run that ended any other way. A question answered by message
 * (`responseCapability: "message"`) outlives its run on purpose and stays open.
 */
export function requestEndedWithRun(request: Pick<Request, "status" | "responseCapability">, runStatus: string | null | undefined): "stop" | "run-ended" | null {
  if (request.status !== "pending" || request.responseCapability.type !== "live") return null;
  if (runStatus === null || runStatus === undefined || !ENDED_RUN.has(runStatus)) return null;
  return runStatus === "interrupted" ? "stop" : "run-ended";
}

/**
 * When a run's work began, for "Worked for Xs". T3 moves `run.startedAt` to the newest attempt's
 * start when a steer restarts the run (attempt reason `steering_restart`), so a run steered after
 * 3 s of work would read "<1s". The first attempt's start is the user-visible start; a wake run's
 * `workStartedAt` (the work it continues) is earlier still. Null until the run starts.
 */
export function runWorkStartedAt(
  run: Pick<Projection["runs"][number], "startedAt" | "workStartedAt" | "requestedAt">,
  firstAttemptStartMs: number | undefined,
): string | null {
  if (run.startedAt === null) return null;
  if (run.workStartedAt !== undefined) return isoOrNull(orchestrationV2RunWorkStartedAt(run));
  const started = isoOrNull(run.startedAt);
  const startedMs = started === null ? Number.NaN : Date.parse(started);
  if (firstAttemptStartMs !== undefined && (Number.isNaN(startedMs) || firstAttemptStartMs < startedMs)) {
    return new Date(firstAttemptStartMs).toISOString();
  }
  return started;
}

/**
 * When the provider last reported a run's token usage (ISO; the newest of its provider turns'
 * `tokenUsage.updatedAt`), or null. T3's Claude adapter sends one with every completed content
 * block's snapshot (ClaudeAdapterV2 `claudeProviderTurnTokenUsage`), the empty thought Bedrock
 * sends included, which shows no item: the only sign that the thought is over and the reply is
 * being written (real-Claude QA RC2-01).
 */
export function providerReportedAt(projection: Pick<Projection, "attempts" | "providerTurns">, runId: string): string | null {
  const attempts = new Set(projection.attempts.flatMap((attempt) => (attempt.runId === runId ? [attempt.id] : [])));
  let latest: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const turn of projection.providerTurns) {
    if (turn.runAttemptId === null || !attempts.has(turn.runAttemptId) || turn.tokenUsage === undefined) continue;
    // A report of the context size alone (`{ usedTokens, updatedAt }`, after a compaction) is no
    // block's snapshot: a compaction then an empty thought must not read as "Writing".
    if (turn.tokenUsage.inputTokens === undefined && turn.tokenUsage.outputTokens === undefined) continue;
    const ms = Date.parse(turn.tokenUsage.updatedAt);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latest = turn.tokenUsage.updatedAt;
    }
  }
  return latest;
}

/** Each run's earliest attempt start (epoch ms), from the projection's attempts. */
function firstAttemptStarts(attempts: Projection["attempts"]): ReadonlyMap<string, number> {
  const starts = new Map<string, number>();
  for (const attempt of attempts) {
    const iso = isoOrNull(attempt.startedAt);
    const at = iso === null ? Number.NaN : Date.parse(iso);
    if (Number.isNaN(at)) continue;
    const known = starts.get(attempt.runId);
    if (known === undefined || at < known) starts.set(attempt.runId, at);
  }
  return starts;
}

function toChatRun(run: Projection["runs"][number], firstAttemptStart: ReadonlyMap<string, number>): ChatRun {
  return {
    id: run.id,
    ordinal: run.ordinal,
    status: run.status,
    userMessageId: run.userMessageId,
    requestedAt: isoOrNull(run.requestedAt),
    startedAt: isoOrNull(run.startedAt),
    completedAt: isoOrNull(run.completedAt),
    workStartedAt: runWorkStartedAt(run, firstAttemptStart.get(run.id)),
    queueHeld: run.queueHeld === true,
    instanceId: run.providerInstanceId,
    model: run.modelSelection.model,
    scheduledTaskId: scheduledTaskIdOfMessageId(run.userMessageId),
  };
}

/** The field a streaming item grows, by kind. */
const STREAMED_FIELD: Readonly<Record<string, string>> = { assistant: "text", reasoning: "text", plan: "markdown" };

/**
 * True when `next` differs from `previous` only in the text of items that stream in both (a
 * reply growing token by token): every other field is the same object (the mapper shares
 * structure, so that holds whenever nothing else changed). `t3.thread.chatOutlineAtom` keeps
 * `previous` then, for readers that never show a reply as it streams.
 */
export function onlyStreamingTextChanged(previous: ThreadChatView, next: ThreadChatView): boolean {
  if (previous === next) return true;
  for (const key of Object.keys(next) as Array<keyof ThreadChatView>) {
    if (key !== "items" && previous[key] !== next[key]) return false;
  }
  if (previous.items.length !== next.items.length) return false;
  for (let index = 0; index < next.items.length; index += 1) {
    const before = previous.items[index] as unknown as Record<string, unknown>;
    const after = next.items[index] as unknown as Record<string, unknown>;
    if (before === after) continue;
    const field = STREAMED_FIELD[String(after.kind)];
    if (field === undefined || before.kind !== after.kind || before.id !== after.id || before.streaming !== true || after.streaming !== true) return false;
    for (const key of Object.keys(after)) {
      if (key !== field && key !== "updatedAt" && before[key] !== after[key]) return false;
    }
  }
  return true;
}

/**
 * A mapper with per-row caches and structural sharing: the same ChatItem objects for rows whose
 * projected object did not change, and every part of the view (runs, activity, pending, requests,
 * queue…) the same object while its content is equal. A projection change that alters nothing we
 * map returns the previous view itself.
 */
export function createChatViewMapper() {
  const projectQuestionHistory = createQuestionHistoryProjector();
  const itemCache = new WeakMap<Row, ChatItem>();
  // The `unreported` copy of an item (itemEndedUnreported), kept per item so rows stay identical.
  const unreportedCache = new WeakMap<ChatItem, ChatItem>();
  let previousView: ThreadChatView | null = null;
  let previousRuns: Projection["runs"] | null = null;
  let previousAttempts: Projection["attempts"] | null = null;
  let previousChatRuns: ReadonlyArray<ChatRun> = [];
  // A Codex turn whose end T3 couldn't read, stopped by the launcher: read as the failure it was.
  const codexTurnFailures = createCodexTurnFailureOverlay();
  const gateStops = createGateStopOverlay();

  return (raw: Projection, meta: ChatStateMeta = LIVE_META): ThreadChatView => {
    const projection = gateStops(codexTurnFailures(raw));
    const rows = projectQuestionHistory(projection);
    const items = rows.map((row) => {
      const cached = itemCache.get(row);
      if (cached) return cached;
      const mapped = toChatItem(row);
      itemCache.set(row, mapped);
      return mapped;
    });

    if (projection.runs !== previousRuns || projection.attempts !== previousAttempts) {
      previousRuns = projection.runs;
      previousAttempts = projection.attempts;
      const starts = firstAttemptStarts(projection.attempts);
      previousChatRuns = projection.runs.map((run) => toChatRun(run, starts));
    }

    const runtime = deriveThreadRuntime(projection);
    const activityRun = deriveThreadActivityRun(projection);
    const workStartedAt =
      resolveThreadWorkingStartedAt({ latestRun: activityRun, runtime }) ?? deriveRunlessWorkStartedAt(projection);
    const working = (threadRuntimeIsActive(runtime) || workStartedAt !== null) && activityRun?.status !== "preparing";

    const nodeRun = new Map(projection.nodes.map((node) => [node.id, node.runId]));
    const requestsById = new Map(projection.runtimeRequests.map((request) => [request.id, request]));
    const runsById = new Map(projection.runs.map((run) => [run.id, run]));
    const viewItems = items.map((item) => {
      if (item.runId === null || !itemEndedUnreported(item, runsById.get(item.runId as never)?.status)) return item;
      let settled = unreportedCache.get(item);
      if (settled === undefined) {
        settled = { ...item, status: UNREPORTED_STATUS };
        unreportedCache.set(item, settled);
      }
      return settled;
    });
    const runOfRequest = (request: Request | undefined) => {
      const runId = request ? (nodeRun.get(request.nodeId) ?? null) : null;
      return runId === null ? undefined : runsById.get(runId);
    };
    // Requests T3 left open on a run that already ended (see `requestEndedWithRun`).
    const endedWithRun = new Map<string, { readonly how: "stop" | "run-ended"; readonly at: string | null }>();
    for (const request of projection.runtimeRequests) {
      const run = runOfRequest(request);
      const how = requestEndedWithRun(request, run?.status);
      if (how !== null) endedWithRun.set(request.id, { how, at: isoOrNull(run?.completedAt) });
    }
    const open = <T extends { readonly requestId: string }>(list: ReadonlyArray<T>) => (endedWithRun.size === 0 ? list : list.filter((entry) => !endedWithRun.has(entry.requestId)));
    const pendingRequests = derivePendingThreadRequests(projection);
    // An open request read from the cache (or held over a reconnect) is not the server's word that
    // it is still open: until the thread is live it has no card, so nothing can answer it.
    const confirmed = meta.status === "live";
    const unconfirmed = confirmed ? null : new Set<string>([...pendingRequests.approvals, ...pendingRequests.userInputs].map((request) => request.requestId));
    const shownItems =
      unconfirmed === null
        ? viewItems
        : viewItems.filter((item) => !(((item.kind === "approval" || item.kind === "question") && unconfirmed.has(item.requestId)) || (item.kind === "secret" && item.secretStatus === "pending")));
    const queue = deriveThreadQueueWorkflowState(projection);
    const session = projection.providerSessions.findLast((candidate) => candidate.providerInstanceId === projection.thread.providerInstanceId);
    const turns = session?.capabilities.turns;

    const requestLink = (requestId: string) => {
      const request = requestsById.get(requestId as never);
      const nativeId = str((request?.nativeRequestRef as { nativeId?: unknown } | null)?.nativeId);
      const capability = request?.responseCapability as { readonly type?: unknown; readonly providerSessionId?: unknown; readonly supportsFeedback?: unknown } | undefined;
      return {
        nativeId,
        providerTurnId: request?.providerTurnId ?? null,
        runId: request ? (nodeRun.get(request.nodeId) ?? null) : null,
        // The provider session that asked (a live request only): an edit grant is that session's alone.
        providerSessionId: capability?.type === "live" ? str(capability.providerSessionId) : null,
        feedback: capability?.type === "live" && capability.supportsFeedback === true,
      };
    };

    const pending: ThreadChatView["pending"] = !confirmed
      ? NO_PENDING
      : {
          approvals: open(pendingRequests.approvals).map((approval) => {
            const link = requestLink(approval.requestId);
            return {
              requestId: approval.requestId,
              requestKind: approval.requestKind,
              createdAt: approval.createdAt,
              prompt: approval.detail ?? null,
              appName: approval.appName ?? null,
              options: toApprovalOptions(approval.options),
              nativeId: link.nativeId,
              providerTurnId: link.providerTurnId,
              runId: link.runId,
              live: approval.responseCapability === "live",
              providerSessionId: link.providerSessionId,
              reason: approval.reason ?? null,
              fullAccessOverride: approval.fullAccessOverride ?? null,
              feedback: link.feedback,
            };
          }),
          questions: open(pendingRequests.userInputs).map((question) => {
            const link = requestLink(question.requestId);
            return {
              requestId: question.requestId,
              createdAt: question.createdAt,
              questions: toChatQuestions(question.questions),
              dismissible: question.dismissible,
              nativeId: link.nativeId,
              runId: link.runId,
              live: question.responseCapability === "live" || question.responseCapability === "message",
            };
          }),
        };
    const view: ThreadChatView = {
      threadId: projection.thread.id,
      projectId: projection.thread.projectId,
      helperOf: helperParentOf(projection.thread),
      title: projection.thread.title,
      model: modelRefOf(projection.thread.modelSelection),
      runtimeMode: projection.thread.runtimeMode,
      interactionMode: projection.thread.interactionMode,
      sync: { status: meta.status, error: meta.error },
      history: { hasMore: meta.history.hasMoreHistory, loading: meta.history.loading, error: meta.history.error },
      runs: previousChatRuns,
      activity: {
        working,
        workStartedAt: working ? workStartedAt : null,
        runStatus: activityRun?.status ?? null,
        activeRunId: queue.activeRun?.id ?? null,
        interruptibleRunId: threadRuntimeHasInterruptibleRun(runtime) ? (runtime?.activeRunId ?? null) : null,
        lastError: providerWords(runtime?.lastError ?? null),
        providerReportedAt: working && activityRun ? providerReportedAt(projection, activityRun.runId) : null,
      },
      items: shownItems,
      // T3's ChatView: the newest live turn report, the active provider thread, the compactions.
      context: contextWindowView(
        rows,
        latestProviderTurnTokenUsage(projection.providerTurns),
        projection.providerThreads.find((thread) => thread.id === projection.thread.activeProviderThreadId),
      ),
      pending,
      requests: projection.runtimeRequests.map((request) => {
        const ended = endedWithRun.get(request.id);
        // The provider's id for what it asks about: the codex-bots gate refuses a second request for one call.
        const nativeId = str((request.nativeRequestRef as { nativeId?: unknown } | null)?.nativeId);
        return ended
          ? { id: request.id, kind: request.kind, status: "cancelled", nativeId, decision: null, interruption: ended.how, resolvedAt: ended.at, leftOpen: true }
          : {
              id: request.id,
              kind: request.kind,
              status: request.status,
              nativeId,
              decision: request.decision ?? null,
              interruption: requestInterruption(request),
              resolvedAt: isoOrNull(request.resolvedAt),
            };
      }),
      queue: {
        messages: queue.queuedRuns.map((queued) => {
          // T3 keeps every queued run's message in the window: who made it, for the handoff worker's count.
          const message = projection.messages.find((candidate) => candidate.id === queued.messageId);
          return {
            runId: queued.run.id,
            messageId: queued.messageId,
            text: queued.text,
            scheduledTaskId: scheduledTaskIdOfMessageId(queued.messageId),
            createdBy: message?.createdBy ?? null,
            creationSource: message?.creationSource ?? null,
            senderThreadId: message?.senderThreadId ?? null,
          };
        }),
        held: queue.isHeld,
        canPromoteToSteer: queue.canPromoteToSteer,
      },
      capabilities: {
        steer: turns?.supportsActiveSteering === true || turns?.supportsSteeringByInterruptRestart === true,
        queue: turns?.supportsQueuedMessages !== false,
      },
      // `createdAt`: T3 keeps the session id across a restart (it starts a new session record under it), so the record's start tells one session from the next.
      providerSession: session === undefined ? null : { id: String(session.id), instanceId: String(session.providerInstanceId), status: session.status, createdAt: isoOrNull(session.createdAt) },
    };
    // Items keep their identity through the row cache, so this compares only what changed.
    const shared = shareStructure(previousView, view);
    // A new row object with the same content: remember the shared item, so it is not compared again.
    // (Not an `unreported` copy: the row's own item stays what T3 sent.)
    for (let index = 0; shownItems === viewItems && index < items.length; index += 1) {
      if (viewItems[index] === items[index] && shared.items[index] !== items[index]) itemCache.set(rows[index]!, shared.items[index]!);
    }
    previousView = shared;
    return shared;
  };
}

/** One-shot mapping (no caches), for scripts and tests. */
export function toThreadChatView(projection: Projection, meta: ChatStateMeta = LIVE_META): ThreadChatView {
  return createChatViewMapper()(projection, meta);
}
