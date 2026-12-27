/**
 * One thread's plain view: messages, requests and the visible turn items,
 * flattened. The single mapper behind the live thread slice (thread.ts),
 * Node scripts (script.ts) and replayed fixtures (fixtures.ts). Pure
 * (contracts types only), so it runs under Node's type stripping.
 *
 * The chat builder grows FeedItem rendering on top of this; new T3 item
 * types arrive as plain `type` strings with their common fields.
 */
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";

import { latestRunCodexFailure } from "./codexTurnFailure.ts";
import { withoutSenderNote } from "./copy.ts";
import { latestRunGateStop } from "./gateStop.ts";
import { isoOrNull } from "./time.ts";
import type { ModelRef, ThreadPreview } from "./types.ts";
import { modelRefOf } from "./modelSelection.ts";

/** Run statuses after which a run no longer changes. */
export const TERMINAL_RUN_STATUSES: ReadonlySet<string> = new Set(["completed", "failed", "cancelled", "interrupted", "rolled_back"]);

export interface ThreadQuestionView {
  readonly id: string;
  readonly header: string;
  readonly question: string;
  readonly options: ReadonlyArray<{ readonly label: string; readonly description: string; readonly value: string | null }>;
  readonly multiSelect: boolean;
  readonly allowCustomAnswer: boolean;
  readonly required: boolean;
}

/** One visible turn item, flattened. Fields an item type does not have are null. */
export interface ThreadItemView {
  readonly id: string;
  readonly type: string;
  readonly status: string;
  readonly title: string | null;
  readonly runId: string | null;
  readonly providerTurnId: string | null;
  /** The provider's own id for the item (`nativeItemRef.nativeId`). */
  readonly nativeId: string | null;
  readonly toolName: string | null;
  /** Browser/computer/integration tools name their source. */
  readonly toolSource: { readonly key: string; readonly name: string; readonly kind: string } | null;
  readonly requestId: string | null;
  readonly requestKind: string | null;
  readonly prompt: string | null;
  readonly fileName: string | null;
  /** Command line, or the tool input as JSON (truncated). */
  readonly input: string | null;
  /** Message or reasoning text. */
  readonly text: string | null;
  readonly streaming: boolean | null;
  readonly questions: ReadonlyArray<ThreadQuestionView> | null;
  /** secret_request: "pending" | "saved" | "declined" | "cancelled" today. */
  readonly secretStatus: string | null;
}

export interface ThreadView {
  readonly threadId: string;
  /** The parent chat when this thread is a helper (`helperParentOf`), else null. */
  readonly helperOf: string | null;
  readonly title: string;
  readonly model: ModelRef;
  readonly runtimeMode: string;
  /** Status of the latest run, or null before the first run. */
  readonly runStatus: string | null;
  readonly running: boolean;
  readonly assistantText: string;
  readonly userMessages: number;
  readonly messages: ReadonlyArray<{ readonly id: string; readonly role: string; readonly text: string }>;
  readonly requests: ReadonlyArray<{ readonly id: string; readonly kind: string; readonly status: string; readonly decision: string | null }>;
  readonly items: ReadonlyArray<ThreadItemView>;
}

/**
 * The parent chat's id when a thread is a T3 subagent: a `delegate_task` helper, or a provider's
 * own subagent. T3 keeps these inside their parent's view, never in thread lists (contracts
 * `isListedThreadLineage`). Null for a top-level chat, a fork or a side chat.
 */
export function helperParentOf(thread: { readonly lineage: { readonly parentThreadId: string | null; readonly relationshipToParent: string | null } }): string | null {
  return thread.lineage.relationshipToParent === "subagent" ? thread.lineage.parentThreadId : null;
}

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

function inputText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  return raw.length > 2000 ? `${raw.slice(0, 2000)}…` : raw;
}

function questions(value: unknown): ReadonlyArray<ThreadQuestionView> | null {
  if (!Array.isArray(value)) return null;
  return value.map((raw) => {
    const question = raw as Record<string, unknown>;
    return {
      id: String(question.id),
      header: String(question.header ?? ""),
      question: String(question.question ?? ""),
      options: (Array.isArray(question.options) ? question.options : []).map((option) => {
        const record = option as Record<string, unknown>;
        return { label: String(record.label ?? ""), description: String(record.description ?? ""), value: text(record.value) };
      }),
      multiSelect: question.multiSelect === true,
      allowCustomAnswer: question.allowCustomAnswer === true,
      required: question.required === true,
    };
  });
}

export function toThreadItemView(item: OrchestrationV2ThreadProjection["turnItems"][number]): ThreadItemView {
  const record = item as unknown as Record<string, unknown>;
  const native = record.nativeItemRef as { nativeId?: unknown } | null;
  const source = record.toolSource as { key?: unknown; name?: unknown; kind?: unknown } | undefined;
  return {
    id: item.id,
    type: item.type,
    status: item.status,
    title: item.title,
    runId: item.runId,
    providerTurnId: item.providerTurnId,
    nativeId: text(native?.nativeId),
    toolName: text(record.toolName),
    toolSource: source ? { key: String(source.key), name: String(source.name), kind: String(source.kind) } : null,
    requestId: text(record.requestId),
    requestKind: text(record.requestKind),
    prompt: text(record.prompt),
    fileName: text(record.fileName),
    input: item.type === "command_execution" ? text(record.input) : inputText(record.input),
    text: text(record.text),
    streaming: typeof record.streaming === "boolean" ? record.streaming : null,
    questions: questions(record.questions),
    secretStatus: text(record.secretStatus),
  };
}

export function toThreadView(projection: OrchestrationV2ThreadProjection): ThreadView {
  const runStatus = projection.runs.at(-1)?.status ?? null;
  return {
    threadId: projection.thread.id,
    helperOf: helperParentOf(projection.thread),
    title: projection.thread.title,
    model: modelRefOf(projection.thread.modelSelection),
    runtimeMode: projection.thread.runtimeMode,
    runStatus,
    running: runStatus !== null && !TERMINAL_RUN_STATUSES.has(runStatus),
    assistantText: projection.messages
      .filter((message) => message.role === "assistant")
      .map((message) => message.text)
      .join("\n"),
    userMessages: projection.messages.filter((message) => message.role === "user").length,
    messages: projection.messages.map((message) => ({ id: message.id, role: message.role, text: message.text })),
    requests: projection.runtimeRequests.map((request) => ({
      id: request.id,
      kind: request.kind,
      status: request.status,
      decision: request.decision ?? null,
    })),
    // What the user sees, in order (inherited and synthetic rows included); raw turnItems also
    // carry hidden ones.
    items: projection.visibleTurnItems.map((row) => toThreadItemView(row.item)),
  };
}

const PREVIEW_MAX = 2_000;

/**
 * A prompt the server wrote for the model on no one's behalf: its restart prompt ("Continue where
 * you left off…", RestartContinuation.ts) or its own `/compact`. The chat shows them as notices,
 * never as words someone said, so a preview never reads one (QA Q-31). Another chat's message the
 * server delivers names its sender (`senderThreadId`); a channel's or handoff's is `createdBy: "user"`.
 */
function writtenForTheModel(message: Pick<OrchestrationV2ThreadProjection["messages"][number], "role" | "createdBy" | "creationSource" | "senderThreadId" | "linkedSender">): boolean {
  return message.role === "user" && message.createdBy === "agent" && message.creationSource === "server" && message.senderThreadId === undefined && message.linkedSender === undefined;
}

/**
 * The newest non-empty user or assistant message of a projection that was sent (roster previews),
 * or null. A queued message is not sent yet: its run waits (behind a run, or held after Stop), and
 * the chat shows it in the queue, so a preview never reads it as said (QA-025).
 */
/**
 * When the thread's newest-finishing run ended (ms; -Infinity before any), as the shell's
 * `latestRunCompletedAt` counts it. Not the last run listed: a queued message cancelled while the
 * reply before it still worked is listed after that reply and ended first.
 */
export function latestRunCompletion(runs: ReadonlyArray<{ readonly completedAt?: unknown }>): number {
  return Math.max(...runs.map((run) => Date.parse(isoOrNull(run.completedAt) ?? "")).filter(Number.isFinite));
}

export function toThreadPreview(
  projection: Pick<OrchestrationV2ThreadProjection, "messages"> & Partial<Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems">>,
): ThreadPreview | null {
  // The shell row says only "interrupted" for a Codex run the launcher stopped as failed (codexTurnFailure.ts),
  // and "completed" for one the Bots' gate stopped (gateStop.ts).
  const ran = projection.runs && projection.turnItems ? { runs: projection.runs, turnItems: projection.turnItems } : null;
  const runFailure = ran === null ? null : (latestRunCodexFailure(ran) ?? latestRunGateStop(ran));
  const unsent = new Set((projection.runs ?? []).filter((run) => run.status === "queued").map((run) => run.userMessageId));
  for (let index = projection.messages.length - 1; index >= 0; index -= 1) {
    const message = projection.messages[index]!;
    if (message.role === "system" || message.text.trim() === "" || unsent.has(message.id) || writtenForTheModel(message)) continue;
    // A reply that repeats the server's sender line reads without it (copy.ts), here as in the feed.
    const text = message.role === "assistant" ? withoutSenderNote(message.text, message.streaming) : message.text;
    if (text.trim() === "") continue;
    return {
      messageId: message.id,
      role: message.role,
      text: text.length > PREVIEW_MAX ? text.slice(0, PREVIEW_MAX) : text,
      at: isoOrNull(message.updatedAt),
      fromUser: message.role === "user" && message.createdBy === "user",
      streaming: message.streaming,
      ...(runFailure === null ? {} : { runFailure }),
    };
  }
  return null;
}

/** True when two previews read the same (so atoms can keep their last value). */
export function samePreview(a: ThreadPreview | null, b: ThreadPreview | null): boolean {
  if (a === null || b === null) return a === b;
  return a.messageId === b.messageId && a.role === b.role && a.text === b.text && a.at === b.at && a.fromUser === b.fromUser && a.streaming === b.streaming && (a.runFailure?.runId ?? null) === (b.runFailure?.runId ?? null);
}
