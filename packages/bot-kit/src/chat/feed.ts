/**
 * The chat feed: the adapter's ThreadChatView (plus local state) → BotFeedRow[], the rows the
 * chat renders top to bottom. Pure TypeScript, no React or DOM, so web, RN and bridges share it.
 *
 * The shape follows docs/hld/mockup.html and research 14 §1/§2:
 *   - user messages are bubbles; a routine's message is a centered "Routine ran" chip, and the
 *     creation intro open-bots sent (bots/intro.ts INTRO_MARKER) shows nothing (its reply says it);
 *   - assistant text is bubble-less markdown under the Bot's header (first bot row of a turn);
 *   - tool calls, thoughts and answered requests are steps folded under "Worked for Xs ›" (shown
 *     once a run settles; while it runs the pending row stands in, and both expand the steps in
 *     place, in order);
 *   - routines created, memory edits, notifications, notices and Stop are centered chips;
 *   - pending approvals, questions and secrets are inline cards, driven by runtime requests (the
 *     item lags its request by an event) and placed by the tool call they are about;
 *   - outbound connector calls are draft cards; what was sent stays visible as an outcome line;
 *   - one live pending row ("Comparing offsite venues 12s") at the end, never two.
 *
 * `createBotFeedDeriver()` keeps per-instance caches (no module state) so unchanged rows keep
 * their identity between updates and only the streaming row re-renders.
 */
import {
  approvalDetail,
  isPermissionRequest,
  linkApprovalTool,
  mcpApprovalQuestion,
  safePermissionForm,
  sessionAllowRefusal,
  webCallOf,
  type ApprovalToolLink,
} from "@open-bots/t3-adapter/policy";
import type {
  ChatAnswers,
  ChatItem,
  ChatPendingApproval,
  ChatPendingQuestion,
  ChatToolInput,
  ThreadChatView,
} from "@open-bots/t3-adapter/types";

import { introAttemptOf, isIntroMessage } from "../bots/intro.ts";
import { EDIT_GRANT_INSTANCE_ID } from "@open-bots/t3-adapter/editGrant";
import { runStopCause, stoppedChip } from "./stops.ts";
import { approvalActions, approvalKindLabel, approvalOutcomeLabel, approvalReason, approvalRequestView, fullAccessAsk, shownApprovalTarget, webCallTitle } from "./approvals.ts";
import { classifyConnectorTool, connectorActionLabel, connectorTool, isConnectorItem, type ConnectorCatalog, type ConnectorClass } from "./connectors.ts";
import { destinationShortLabel, safeText } from "./destination.ts";
import { computerCallWhileOff, computerConfirmSummary, computerNavigateGates, isComputerConfirmApproval } from "./computer.ts";
import { CODEX_READ_ONLY_SHELL_NOTE, shellCommandWrites } from "./shellWrites.ts";
import { codexCommandResult, withCodexCall } from "./codexCalls.ts";
import type { CodexCallResult } from "../control/codexBots.ts";
import { draftEditable } from "./draftEdit.ts";
import { displayRecipient, draftEditKey, draftEditKeyOfMessageId, draftNeedsFullInput, presentOutboundDraft } from "./drafts.ts";
import { baseName, dayKey, epochOf, formatClock, formatResetTime } from "./format.ts";
import { relativeAt } from "../routines/markers.ts";
import { failureReply, mayBecomeQuiet, planLimitLabel, planLimitReply, quietReply, withoutClosingQuietStart, withoutClosingToken } from "../routines/outcome.ts";
import { ownerAttended, runOrigin, type RunOrigin } from "../handoffs/origin.ts";
import { replyBlocks } from "./fenced.ts";
import { stripBudgetLine } from "../limits/budgetLine.ts";
import { isTidyUpMessage } from "./maintenance.ts";
import { messageSender, senderAttribution } from "./sender.ts";
import { routineTitle } from "../routines/titles.ts";
import { ANSWERED_ELSEWHERE, answerPreview, sameAnswers } from "./questions.ts";
import { describeSchedule, withScheduleZone } from "./schedule.ts";
import { explainRunFailure } from "../readiness/runFailure.ts";
import { apiFailure, failureAction, failureWords, liveSignInRetry, providerErrorReply, RESTART_CUT_WORDS, retryCanHelp } from "./providerErrors.ts";
import { fallbackAnswering, fallbackAskingNotice, fallbackFeedMarks } from "../fallback/index.ts";
import { derivePendingStatus, isLiveItem, stepFor, todoProgress, WORKING, type StepRow } from "./steps.ts";
import { isLevelRuleId } from "../permissions/index.ts";
import { type BotRowLayout, ACK_EMOJI, type AckEmoji, type PeerSender, type BotFeedRow, type FeedOptions, type AssistantItem } from "./feedRows.ts";
import { modelNameKey, ALLOWED_BY_LEVEL, TIME_GAP_MS, timeCaption, TERMINAL_RUN, AWAY_DECLINED_TEXT, FRESH_BOUNDARY, NO_REPLY_TEXT, CODEX_GATE_CHECKING, CHANNEL_ATTRIBUTION, CHANNEL_PLACEHOLDER, looksLikeChannelFrame, handoffCardNote, cardRefusal, isServerCutNotice, STEER_CUT_CHIP, steerCutReplies, defaultIsMemoryPath, memoryEditLine, unnamedTargetDetail, UNSAFE_FORM_NOTE, FILE_CONTENT_NOTE, clampWords, waitingMs, deriveWorkedFor, foldsWithTurn, COMPUTER_CONFIRM_TITLE, COMPUTER_CONFIRM_NO_SUMMARY } from "./feedRules.ts";
import { sameReads, sameOptions, onlyStreamedTextChanged, onlyRepliesChanged, dayCaptionHolds } from "./feedChanges.ts";

// Moved out of this file; re-exported so every importer keeps the same names.
export { type BotRowLayout, ACK_EMOJI, type AckEmoji, type BotReaction, type PeerSender, type ChipIcon, type BotFeedRow, type BotFeedRowKind, type LocalMessage, type ChannelSurfaceName, type FeedOptions, type FeedEvent, isBotRow } from "./feedRows.ts";
export { modelNameKey, ALLOWED_BY_LEVEL, TIME_GAP_MS, timeCaption, AWAY_DECLINED_TEXT, FRESH_BOUNDARY, NO_REPLY_TEXT, CODEX_GATE_CHECKING, CHANNEL_ATTRIBUTION, CHANNEL_PLACEHOLDER, looksLikeChannelFrame, ONCE_ONLY_NOTE, withoutOnceOnly, CHANNEL_NAMES, handoffCardNote, cardRefusal, isServerCutNotice, STEER_CUT_CHIP, steerCutReplies, defaultIsMemoryPath, memoryEditLine, NO_COMMAND_DETAIL, NO_DETAIL, unnamedTargetDetail, UNSAFE_FORM_NOTE, FILE_CONTENT_NOTE, clampWords, waitingMs, deriveWorkedFor, foldsWithTurn, COMPUTER_CONFIRM_TITLE, COMPUTER_CONFIRM_NO_SUMMARY, draftDeliveries } from "./feedRules.ts";
export { FEED_READS, onlyStreamedTextChanged, dayCaptionHolds } from "./feedChanges.ts";

const freshBoundary = (messageId: string): Extract<BotFeedRow, { kind: "boundary" }> => ({ kind: "boundary", key: `boundary:${messageId}`, text: FRESH_BOUNDARY.started, note: FRESH_BOUNDARY.note, next: false });

/** Why an app's card asked, in the owner's words ("Slack · asked because sending asks first"). */
const CLASS_ASKS: Readonly<Record<ConnectorClass, string>> = {
  read: "reading asks",
  write: "changes ask",
  outbound: "sending asks",
  destructive: "deleting asks",
  financial: "payments ask",
};

/** Who started `runId` when the feed has no ledger (a chat that is no Bot's): its own message decides, never a default. */
const NO_LEDGER = { readable: true, delivered: new Set<string>() } as const;

/** How long before the server's start a session close still counts as that restart's. */
const RESTART_WINDOW_MS = 60_000;

const T3_ROUTINE_TOOLS: Readonly<Record<string, string>> = {
  schedule_task: "Created routine",
  update_scheduled_task: "Updated routine",
  delete_scheduled_task: "Deleted routine",
  run_scheduled_task_now: "Ran routine",
};

type Pre =
  // `item`: what made the row (`bot`); `reasoning`: the step is a thought (both read by `foldAcknowledgements`).
  | { readonly bot: true; readonly runId: string | null; readonly at: string | null; readonly row: DistributiveOmit<BotRowOf, "header" | "continues">; readonly item?: ChatItem | null }
  | { readonly bot: false; readonly runId: string | null; readonly at: string | null; readonly row: Exclude<BotFeedRow, BotRowOf> }
  | { readonly step: StepRow; readonly runId: string | null; readonly at: string | null; readonly reasoning?: boolean };

type BotRowOf = Extract<BotFeedRow, BotRowLayout>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function shallowEqual(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) {
    const a = left[key];
    const b = right[key];
    if (a === b) continue;
    if (key === "header" && a && b && typeof a === "object" && typeof b === "object" && (a as { at: unknown }).at === (b as { at: unknown }).at) continue;
    if (key === "steps" && Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((step, index) => step === b[index])) continue;
    if ((key === "actions" || key === "request" || key === "reaction" || key === "senders" || key === "mentions") && a && b && typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b)) continue;
    return false;
  }
  return true;
}

export { linkApprovalTool, type ApprovalToolLink } from "@open-bots/t3-adapter/policy";

export { realCommand } from "./steps.ts";

/**
 * What the last full derive saw and made, for `patchStream`: the inputs, the rows, and the parts
 * of its work a reply's growing text cannot change.
 */
interface LastDerive {
  readonly chat: ThreadChatView;
  readonly options: FeedOptions;
  readonly rows: ReadonlyArray<BotFeedRow>;
  /** The chat's items with fetched inputs and Codex calls merged in (what the derive read). */
  readonly items: ReadonlyArray<ChatItem>;
  readonly localSending: boolean;
  /** Row key -> its index in `rows` (made when first needed). */
  indexByKey: Map<string, number> | null;
  readonly routineRuns: ReadonlySet<string>;
  readonly stepCounts: ReadonlyMap<string, number>;
  /** The epochs of the day captions, and `dayKey` of the clock they were read at. */
  readonly captionEpochs: ReadonlyArray<number>;
  readonly day: string;
  /** Every other text the clock decided (a plan limit's reset, a usage card's), and how to read it again. */
  readonly clockReads: ReadonlyArray<{ readonly read: (now: number) => string | null; readonly value: string | null }>;
  /** Where the layout stood after the last row before the live slot (`appendReply` lays out from there). */
  readonly tail: LayoutTail;
}

/** Mentions a reply placed next would carry; "peer": right after a peer run (made by `placePeerCaptions`, not here). */
type Mentions = ReadonlyArray<PeerSender> | null | "peer";

/** The derive's layout loop (headers, spacing, day captions) after a row: what it reads to place the next. */
interface LayoutTail {
  readonly lastSpeaker: { readonly bot: boolean; readonly runId: string | null } | null;
  readonly previousWasBot: boolean;
  readonly captionDay: string | null;
  readonly lastEpoch: number | null;
  readonly turnWords: boolean;
  readonly mentions: Mentions;
  /** How many rows came before (the live slot and the armed boundary follow them). */
  readonly rowCount: number;
}

/**
 * A new deriver with its own caches; make one per mounted thread. `observe.onDerive` hears which
 * way each call went: a full derive, or the patch of a reply streaming in (tests).
 */
export function createBotFeedDeriver(observe: { readonly onDerive?: (how: "full" | "stream" | "append" | "kept") => void } = {}) {
  let previousByKey = new Map<string, BotFeedRow>();
  let last: LastDerive | null = null;
  const stepCache = new WeakMap<ChatItem, { readonly outcome: string; readonly catalog: ConnectorCatalog | null; readonly step: StepRow | null }>();
  const mergedCache = new WeakMap<ChatItem, { readonly input: ChatToolInput; readonly merged: ChatItem }>();
  const codexCache = new WeakMap<ChatItem, { readonly call: CodexCallResult; readonly merged: ChatItem }>();
  // Permission forms shown without their remembering options (stable identity per request).
  const safeForms = new WeakMap<ChatPendingQuestion, ReturnType<typeof safePermissionForm>>();
  const safeRequests = new WeakMap<ChatPendingQuestion, ChatPendingQuestion>();
  // What a reply's text says of itself (a plan limit's notice, a failure, a quiet token): read once
  // per item object (its text never changes), not again for every reply on every full derive.
  const markerCache = new WeakMap<ChatItem, Record<string, unknown>>();
  const marker = <T>(item: ChatItem, key: string, read: () => T): T => {
    let known = markerCache.get(item);
    if (known === undefined) {
      known = {};
      markerCache.set(item, known);
    }
    if (key in known) return known[key] as T;
    const value = read();
    known[key] = value;
    return value;
  };

  const derive = (chat: ThreadChatView, options: FeedOptions): ReadonlyArray<BotFeedRow> => {
    const clockReads: Array<LastDerive["clockReads"][number]> = [];
    const clockRead = <T extends string | null>(read: (now: number) => T): T => {
      const value = read(options.now);
      clockReads.push({ read, value });
      return value;
    };
    const isMemoryPath = options.isMemoryPath ?? defaultIsMemoryPath;
    const fullInputs = options.fullInputs;
    // A fetched full input replaces only `input`: status and output stay live (review round 1).
    const fetched =
      fullInputs && fullInputs.size > 0
        ? chat.items.map((item) => {
            const input = item.kind === "tool" ? fullInputs.get(item.id) : undefined;
            if (input === undefined || item.kind !== "tool") return item;
            const cached = mergedCache.get(item);
            if (cached && cached.input === input) return cached.merged;
            const merged = { ...item, input };
            mergedCache.set(item, { input, merged });
            return merged;
          })
        : chat.items;
    const codexCalls = options.codexCalls;
    const items =
      codexCalls && codexCalls.size > 0
        ? fetched.map((item) => {
            const call = item.nativeId === null ? undefined : codexCalls.get(item.nativeId);
            if (call === undefined) return item;
            const cached = codexCache.get(item);
            if (cached && cached.call === call) return cached.merged;
            const merged = withCodexCall(item, call);
            codexCache.set(item, { call, merged });
            return merged;
          })
        : fetched;
    const runsById = new Map(chat.runs.map((run) => [run.id, run]));
    const itemsByRun = new Map<string, Array<ChatItem>>();
    for (const item of items) {
      if (item.runId === null) continue;
      const list = itemsByRun.get(item.runId);
      if (list) list.push(item);
      else itemsByRun.set(item.runId, [item]);
    }
    const requestById = new Map(chat.requests.map((request) => [request.id, request]));
    // Steer item id → the reply it cut (`steerCutReplies` is keyed the other way round).
    const steerCuts = new Set(steerCutReplies(items).values());
    // The fallback switch (docs/design/fallback.md): its retry reads as one note, the failed card goes.
    const fallbackMarks = fallbackFeedMarks(
      { runs: chat.runs, items },
      (instanceId, model) => options.modelNames?.get(modelNameKey(instanceId, model)) ?? model,
      (resetAt) => clockRead((now) => formatResetTime(resetAt, now, options.locale, options.timeZone)),
    );
    // Read off the clock, so the derive runs again when the wait is over (clockHolds).
    const fallbackDueKey = clockRead((now) => fallbackAnswering({ runs: chat.runs, items }, options.fallback, now)?.runId ?? null);
    const fallbackDue = fallbackDueKey === null ? null : fallbackAnswering({ runs: chat.runs, items }, options.fallback, options.now);
    const editKeys = new Set<string>();
    for (const item of items) {
      const key = item.kind === "user" ? draftEditKeyOfMessageId(item.messageId) : null;
      if (key !== null) editKeys.add(key);
    }
    const pendingApprovals = new Map(chat.pending.approvals.map((approval) => [approval.requestId, approval]));
    const pendingQuestions = new Map(chat.pending.questions.map((question) => [question.requestId, question]));
    const placedRequests = new Set<string>();
    const appAttentionKeys = new Set<string>();
    // Closed by the server with nobody's answer: neither a yes nor a no (B13). A restart closes
    // the provider sessions first (cancelled, no decision) and only then starts T3 again, so a
    // cancel shortly before the server's start (launcher `t3StartedAt`) is that restart's; a Stop
    // ("the run was interrupted") never is.
    const startedMs = epochOf(options.serverStartedAt ?? null);
    const closedAtRestart = (request: (typeof chat.requests)[number] | undefined) => {
      const closedMs = epochOf(request?.resolvedAt ?? null);
      return request?.status === "cancelled" && closedMs !== null && startedMs !== null && closedMs <= startedMs + 5_000 && startedMs - closedMs <= RESTART_WINDOW_MS;
    };
    const serverCut = (requestId: string): string | null => {
      const request = requestById.get(requestId);
      switch (request?.interruption ?? null) {
        case "restart":
          return "Interrupted: the server restarted";
        case "shutdown":
          return "Interrupted: the server shut down";
        case "session-closed":
          return closedAtRestart(request) ? "Interrupted: the server restarted" : "Interrupted: the agent's session closed";
        case "unexplained":
          // No reason given: only its time can say; otherwise the card keeps its old outcome.
          return closedAtRestart(request) ? "Interrupted: the server restarted" : null;
        case "session-failed":
          return "Interrupted: the agent's session failed";
        default:
          return null;
      }
    };
    const outcomeOf = (requestId: string) => {
      const request = requestById.get(requestId);
      return serverCut(requestId) ?? approvalOutcomeLabel(request?.decision ?? null, request?.status ?? "resolved");
    };
    // Tool calls the user declined (or that a Stop cancelled while asking): not failures.
    const declined = new Map<string, "declined" | "stopped">();
    // When a tool's approval was answered: its log duration starts there (waiting on you is not work).
    const answeredAt = new Map<string, number>();
    // Approvals whose tool line already says "Declined …": no second "Denied" line.
    const foldedApprovals = new Set<string>();
    // A Deny's outcome row, by its key, and the declined call's step key (`dropSaidDeclines`).
    const declineOutcomes = new Map<string, string>();
    for (const item of items) {
      if (item.kind !== "approval" || pendingApprovals.has(item.requestId)) continue;
      const link = linkApprovalTool({ nativeId: item.nativeId, runId: item.runId }, items, item);
      if (!link || link.how !== "native") continue;
      const answered = epochOf(item.completedAt);
      if (answered !== null) answeredAt.set(link.tool.id, answered);
      const decision = requestById.get(item.requestId)?.decision ?? null;
      if (decision === "accept" || decision === "acceptForSession" || decision === "acceptAlways") continue;
      declined.set(link.tool.id, decision === "decline" ? "declined" : "stopped");
      foldedApprovals.add(item.id);
    }
    // Tool calls whose approval still waits on you: "Waiting for you", never "Running" with a spinner.
    const waitingTools = new Set<string>();
    for (const pending of chat.pending.approvals) {
      const asked = items.find((item) => item.kind === "approval" && item.requestId === pending.requestId) ?? null;
      const link = linkApprovalTool({ nativeId: pending.nativeId, runId: pending.runId }, items, asked);
      if (link) waitingTools.add(link.tool.id);
    }
    // An MCP approval sent as a form (codex-acp) waits as a question.
    for (const pending of chat.pending.questions) {
      const tool = mcpApprovalQuestion(pending, items)?.link?.tool;
      if (tool) waitingTools.add(tool.id);
    }
    // Gated browser navigates: "Asked to open …" until their confirm goes through (a later item decides).
    const navigateGates = computerNavigateGates(items);
    const step = (item: ChatItem) => {
      if (foldedApprovals.has(item.id)) return null;
      const navigateGate = navigateGates.get(item.id) ?? null;
      const result = item.kind === "command" && item.nativeId !== null ? codexCommandResult(codexCalls?.get(item.nativeId)) : null;
      const computerOff = computerCallWhileOff(item, options.computerOffSince);
      const waiting = waitingTools.has(item.id);
      const answered = answeredAt.get(item.id);
      // Everything the step reads besides the item itself: the cache holds it only while all of it is the same.
      const outcome = `${item.kind === "approval" ? outcomeOf(item.requestId) : `${declined.get(item.id) ?? ""}${navigateGate === null ? "" : ` ${navigateGate}`}${result === null ? "" : ` ${result}`}${computerOff ? " off" : ""}${waiting ? " waiting" : ""}${item.kind === "error" ? ` ${options.signInTo ?? ""}` : ""}`} ${answered ?? ""}`;
      const cached = stepCache.get(item);
      if (cached && cached.outcome === outcome && cached.catalog === (options.connectorCatalog ?? null)) return cached.step;
      let value = stepFor(item, { requestOutcome: outcomeOf, declined: declined.get(item.id) ?? null, connectorCatalog: options.connectorCatalog ?? null, navigateGate, result, computerOff, waiting, service: options.signInTo ?? null });
      const end = epochOf(item.completedAt);
      if (value !== null && value.durationMs !== null && answered !== undefined && end !== null) {
        value = { ...value, durationMs: Math.max(0, Math.min(value.durationMs, end - answered)) };
      }
      stepCache.set(item, { outcome, catalog: options.connectorCatalog ?? null, step: value });
      return value;
    };
    const runSettled = (runId: string | null) => runId === null || TERMINAL_RUN.has(runsById.get(runId)?.status ?? "completed");

    // Reply markers (routines/outcome.ts), for every run: a quiet final reply folds the run into
    // one chip (failures always show, so not in a failed run), a `[ROUTINE_FAILURE]` final reply is
    // a failure card, and a plan-limit notice is never the Bot's answer.
    const routineOfRunId = new Map<string, string>();
    for (const run of chat.runs) if (run.scheduledTaskId) routineOfRunId.set(run.id, run.scheduledTaskId);
    for (const item of items) if (item.kind === "user" && item.scheduledTaskId && item.runId !== null) routineOfRunId.set(item.runId, item.scheduledTaskId);
    const finalReplies = new Map<string, Extract<ChatItem, { kind: "assistant" }>>();
    for (const item of items) if (item.kind === "assistant" && item.runId !== null && item.text.trim() !== "") finalReplies.set(item.runId, item);
    const quietRuns = new Map<string, { readonly itemId: string; readonly note: string | null; readonly preamble: string | null }>();
    // Quiet replies in runs that can't fold (a failed step, a failed run): the run stays open, and
    // the token reads as what it means, never as the Bot's words (CP-02).
    const unfoldedQuiet = new Map<string, NonNullable<ReturnType<typeof quietReply>>>();
    const failedReplies = new Map<string, NonNullable<ReturnType<typeof failureReply>>>();
    for (const [runId, reply] of finalReplies) {
      const status = runsById.get(runId)?.status;
      if (!runSettled(runId) || marker(reply, "limit", () => planLimitReply(reply.text)) !== null) continue;
      const failure = marker(reply, "failure", () => failureReply(reply.text));
      if (failure) {
        failedReplies.set(reply.id, failure);
        continue;
      }
      // A lead-in then a closing token is quiet only in a routine's run (owner turns may quote it).
      const closing = routineOfRunId.has(runId);
      const quiet = marker(reply, closing ? "quiet-closing" : "quiet", () => quietReply(reply.text, { closing }));
      if (!quiet) continue;
      // Never fold away a failure: not a failed run, and not one with a failed step inside.
      const failedStep = (itemsByRun.get(runId) ?? []).some((item) => step(item)?.status === "fail" || (item.kind === "error" && item.status === "failed"));
      if (!failedStep && status !== "failed" && status !== "interrupted" && status !== "cancelled" && status !== "rolled_back") quietRuns.set(runId, { itemId: reply.id, note: quiet.note, preamble: quiet.preamble });
      else unfoldedQuiet.set(reply.id, quiet);
    }
    // A failed run's raw API error, which Claude records as the run's reply ("API Error (…): 400
    // The provided model identifier is invalid.", or its own sentence for a 404: "There's an issue
    // with the selected model…"): folded into the run's error card, never the Bot's own words
    // (fresh-install QA FI-12, QA-2 B4). Only where that card exists, and by the server's signal
    // first: the run failed on an API call (T3's `api_error[_<status>]`) and nothing of it came
    // after the reply but the failure; else by Claude's "API Error" wording.
    const failedCards = new Map<string, Extract<ChatItem, { kind: "error" }>>();
    for (const item of items) if (item.kind === "error" && item.status === "failed" && item.runId !== null) failedCards.set(item.runId, item);
    const errorReplies = new Map<string, Extract<ChatItem, { kind: "assistant" }>>();
    for (const [runId, reply] of finalReplies) {
      const failure = failedCards.get(runId);
      if (failure === undefined || !runSettled(runId)) continue;
      const run = itemsByRun.get(runId) ?? [];
      const after = run.slice(run.indexOf(reply) + 1);
      const lastWords = runsById.get(runId)?.status === "failed" && apiFailure(failure.code) !== null && after.every((item) => item.kind === "error");
      if (lastWords || marker(reply, "provider-error", () => providerErrorReply(reply.text))) errorReplies.set(runId, reply);
    }
    const routineTitleOf = (runId: string | null, routineId: string | null) => {
      const title = (runId !== null ? options.runTitles?.[runId] : undefined) ?? (routineId !== null ? options.routineTitles?.get(routineId) : undefined);
      return title === undefined ? null : routineTitle(title);
    };
    /** Runs folded into their quiet chip (not opened). */
    const foldedQuiet = new Set([...quietRuns.keys()].filter((runId) => !options.expandedRunIds.has(runId)));
    const quietChip = (runId: string, at: string | null, keyId: string, prompt: string | null) => {
      const quiet = quietRuns.get(runId)!;
      const title = routineTitleOf(runId, routineOfRunId.get(runId) ?? null);
      const clock = formatClock(at, options.locale, options.timeZone);
      return {
        kind: "chip" as const,
        key: `chip:${keyId}`,
        icon: "quiet" as const,
        text: title === null ? "Nothing new" : "",
        strong: title,
        after: title === null ? null : ": nothing new",
        detail: clock,
        tone: "default" as const,
        more: quiet.note ?? prompt,
        toggleRunId: runId,
        expanded: options.expandedRunIds.has(runId),
        tag: "quiet",
      };
    };

    /** The display name of the Bot whose handoff started `runId` (the ledger's delivery), or null. */
    const handoffSenderOf = (runId: string): string | null => {
      const messageId = runsById.get(runId)?.userMessageId ?? null;
      const delivered = messageId === null ? undefined : options.handoffs?.delivered.get(messageId);
      if (delivered === undefined) return null;
      const from = delivered.kind === "answer" ? delivered.record.target.botId : delivered.record.source.botId;
      return options.handoffs?.nameOf(from) ?? from;
    };
    /** Who started `runId`, for a card a Bot wrote into its reply (`cardRefusal`). */
    const actingOrigin = (runId: string | null): RunOrigin => {
      const ledger = options.handoffs;
      if (!ledger) return runOrigin(chat, runId, NO_LEDGER);
      const origin = ledger.origin(runId);
      return origin === "unknown" && ledger.readable === false ? runOrigin(chat, runId, NO_LEDGER) : origin;
    };
    const pre: Array<Pre> = [];
    const bot = (item: ChatItem | null, runId: string | null, row: DistributiveOmit<BotRowOf, "header" | "continues">) =>
      pre.push({ bot: true, runId, at: item?.startedAt ?? item?.updatedAt ?? null, row, item });
    const center = (item: ChatItem, row: Exclude<BotFeedRow, BotRowOf>) => pre.push({ bot: false, runId: item.runId, at: item.startedAt ?? item.updatedAt, row });
    const pushStep = (item: ChatItem) => {
      // A folded quiet run keeps its steps behind its chip.
      if (item.runId !== null && foldedQuiet.has(item.runId)) return;
      const value = step(item);
      if (value) pre.push({ step: value, runId: item.runId, at: item.startedAt, reasoning: item.kind === "reasoning" });
    };

    /** What a run was for, in the owner's words: its routine's title, else the message that started it (a card's fallback target). */
    const workingOnOf = (runId: string | null): string | null => {
      if (runId === null) return null;
      const routine = routineTitleOf(runId, routineOfRunId.get(runId) ?? null);
      if (routine !== null) return routine;
      const messageId = runsById.get(runId)?.userMessageId ?? null;
      const message = messageId === null ? undefined : items.find((item) => item.kind === "user" && item.messageId === messageId);
      return message?.kind === "user" ? message.text : null;
    };
    const approvalRow = (
      approval: ChatPendingApproval,
      approvalItem: ChatItem | null,
      viaQuestion: { readonly allow: ChatAnswers | null; readonly deny: ChatAnswers | null; readonly link: ApprovalToolLink | null } | null = null,
      ended: string | null = null,
    ) => {
      placedRequests.add(approval.requestId);
      const link = viaQuestion ? viaQuestion.link : linkApprovalTool(approval, items, approvalItem);
      const tool = link?.tool ?? null;
      const toolName = tool?.kind === "tool" ? tool.toolName : null;
      const sourceKey = tool?.kind === "tool" ? (tool.toolSource?.key ?? null) : null;
      const isConnector = tool?.kind === "tool" && isConnectorItem(tool);
      const connector = tool?.kind === "tool" ? connectorTool(toolName, sourceKey, options.connectorCatalog) : null;
      const toolClass = connector ? classifyConnectorTool(connector) : null;
      const runId = approval.runId ?? approvalItem?.runId ?? tool?.runId ?? null;
      // Claude's WebFetch and WebSearch: T3 asks with kind `command` about a web item (no tool item).
      const web = viaQuestion ? null : webCallOf(approval, items, approvalItem, options.webTools?.[approval.requestId] ?? null);
      if (!viaQuestion && tool?.kind === "tool" && connector && toolClass === "outbound") {
        const draft = presentOutboundDraft(toolName, tool.input, sourceKey, options.connectorCatalog);
        if (draft) {
          bot(approvalItem, runId, {
            kind: "draft",
            key: `request:${approval.requestId}`,
            approval,
            draft,
            request: approvalRequestView(approval, link),
            toolItemId: tool.id,
            toolName,
            needsFullInput: draftNeedsFullInput(tool.input),
            ended,
            // A live card's text can be edited in place (never one that ended, or a handoff's: see below).
            editable: ended === null ? draftEditable(connector, tool.input, { email: draft.kind === "email" }) : null,
          });
          return;
        }
      }
      const input = tool?.kind === "tool" && tool.input.kind === "object" ? tool.input.value : null;
      // The shared policy says what is asked (never T3's "Ran command" placeholder) …
      // A Codex patch asks before T3 has its item (it makes one on item/completed): the files from the rollout.
      const patchFiles = approval.requestKind === "file-change" && approval.nativeId !== null ? codexCalls?.get(approval.nativeId) : undefined;
      const shown = approvalDetail(approval, link) ?? (patchFiles?.kind === "file-change" && patchFiles.paths.length > 0 ? { text: patchFiles.paths.join("\n"), isCommand: false } : null);
      // … and the card is never empty: a connector card names its action in the title.
      // Nothing concrete (T3's "Ran command"): the card still names what is known (the tool, or what the run was for).
      const detail =
        shown?.text ??
        (connector && tool?.kind !== "command"
          ? null
          : unnamedTargetDetail({ requestKind: approval.requestKind, command: tool?.kind === "command" || (tool === null && approval.requestKind === "command"), toolName: tool?.kind === "tool" ? (tool.toolName ?? tool.title) : null, workingOn: workingOnOf(runId) }));
      // Fail closed (allowlist): "Allow this session" only for a native-linked, known non-connector
      // call that says what it runs. The adapter's gate runs the same check.
      // A handoff run (or one nobody can attribute) gets no "Allow this session" and no edit grant.
      const origin: RunOrigin = options.handoffs ? options.handoffs.origin(runId) : runOrigin(chat, runId, NO_LEDGER);
      const attended = ownerAttended(origin);
      const handoffFrom = origin === "handoff" && runId !== null ? (handoffSenderOf(runId) ?? null) : origin === "room" ? (options.handoffs?.roomName ?? null) : null;
      const handoffNote = handoffCardNote(origin, handoffFrom, options.channel && options.channel.unconfirmed !== true ? options.channel.surface : null);
      const sessionAllowed = attended && !viaQuestion && !isConnector && sessionAllowRefusal({ requestKind: approval.requestKind, link, prompt: approval.prompt }) === null;
      // codex-bots: only what the gate cleared may be allowed; until it answers, Deny only.
      const gate = options.approvalGate ?? null;
      const gateRefusal = gate === null ? null : gate.verdicts.has(approval.requestId) ? (gate.verdicts.get(approval.requestId) ?? null) : CODEX_GATE_CHECKING;
      // codex-bots' shell is read-only (FI-11): a command that writes would fail; say so, block nothing.
      const readOnlyShell = gate !== null && !viaQuestion && approval.requestKind === "command" && shown?.isCommand === true && shellCommandWrites(shown.text) ? CODEX_READ_ONLY_SHELL_NOTE : null;
      // The Bot's own browser asking to go ahead (docs/hld/computer-use.md `preview_confirm`): its summary, never the provider's
      // prompt or the call's input (Claude's carries the token), on the card or in View full request.
      if (!viaQuestion && isComputerConfirmApproval(approval, tool?.kind === "tool" ? { toolName, sourceKey } : null)) {
        const summary = computerConfirmOfLink(link) ?? options.computerPendingSummary ?? null;
        bot(approvalItem, runId, {
          kind: "approval",
          key: `request:${approval.requestId}`,
          approval,
          title: COMPUTER_CONFIRM_TITLE,
          subtitle: "",
          detail: summary ?? COMPUTER_CONFIRM_NO_SUMMARY,
          detailIsCommand: false,
          meta: null,
          app: null,
          toolName,
          connector: false,
          toolClass: null,
          web: null,
          actions: gateRefusal !== null
            ? [{ decision: "decline", label: "Deny", tone: "secondary", warning: null } as const]
            : approvalActions({ options: approval.options, sessionAllowed: false, editsForSession: false, requestKind: approval.requestKind }),
          via: "approval",
          answers: null,
          note: gateRefusal ?? handoffNote,
          request: { tool: "Computer", kind: approval.requestKind, prompt: null, inputLabel: summary === null ? null : "Asks", input: summary, inputTruncated: false },
          toolItemId: tool?.id ?? null,
          needsFullInput: false,
          ended,
        });
        return;
      }
      const appLabel = connector?.app.label ?? approval.appName;
      bot(approvalItem, runId, {
        kind: "approval",
        key: `request:${approval.requestId}`,
        approval,
        title: connector
          ? `${capitalize(connectorActionLabel(connector, "present"))}?`
          : viaQuestion
            ? "Allow this app request?"
            : web !== null
              ? webCallTitle(web.kind)
              : approval.requestKind === "mcp-elicitation" && appLabel
                ? `Let ${appLabel} act?`
                : approvalKindLabel(approval.requestKind),
        // A subtitle only when it says something (simplify-v04 change 3): the app or host it is about.
        // "Asked because this Bot runs Supervised" was the default reason, and every chat's header
        // now says "Asks first".
        subtitle: connector
          ? `${connector.app.label} · asked because ${toolClass === null ? "its actions ask" : CLASS_ASKS[toolClass]} first`
          : web?.kind === "fetch"
            ? web.host
            : appLabel && tool?.kind !== "command"
              ? `${appLabel} · asks before acting`
              : "",
        detail,
        detailIsCommand: shown?.isCommand === true,
        // A connector's card names its action and its main field; its prompt stays in View full request.
        reason: isConnector || connector !== null || viaQuestion ? null : approvalReason(approval.prompt, shown?.text ?? null, toolName),
        // Not on a connector's card: OpenBots writes those ask rules itself, so "remove the rule" would mislead.
        fullAccess: isConnector || connector !== null || viaQuestion ? null : fullAccessAsk(approval, shown?.text ?? null),
        meta: connector ? (input && typeof input.channel === "string" ? `To ${input.channel}` : null) : null,
        app: connector?.app ?? null,
        toolName,
        connector: isConnector,
        toolClass,
        web: web?.kind ?? null,
        actions: viaQuestion
          ? [
              ...(viaQuestion.allow ? [{ decision: "accept", label: "Allow once", tone: "primary", warning: null } as const] : []),
              { decision: "decline", label: viaQuestion.deny ? "Deny" : "Deny and stop", tone: "secondary", warning: viaQuestion.deny ? null : "Stops this reply" },
            ]
          : gateRefusal !== null
            ? [{ decision: "decline", label: "Deny", tone: "secondary", warning: null } as const]
            : approvalActions({
                options: approval.options,
                sessionAllowed: sessionAllowed && gate?.sessionRefused?.has(approval.requestId) !== true,
                // A Claude Bot's file change: the adapter keeps "Allow edits this session" for the Claude session (RC3-08).
                editsForSession: attended && approval.requestKind === "file-change" && chat.model.instanceId === EDIT_GRANT_INSTANCE_ID,
                requestKind: approval.requestKind,
              }),
        via: viaQuestion ? "question" : "approval",
        answers: viaQuestion ? { allow: viaQuestion.allow, deny: viaQuestion.deny } : null,
        // The gate's refusal (codex-bots) says why only Deny is offered; it wins over the other notes.
        note: viaQuestion && !viaQuestion.allow ? UNSAFE_FORM_NOTE : (gateRefusal ?? handoffNote ?? readOnlyShell ?? (approval.requestKind === "file-change" || tool?.kind === "file_change" ? FILE_CONTENT_NOTE : null)),
        request: patchFiles?.kind === "file-change" && patchFiles.paths.length > 0 && link === null ? { ...approvalRequestView(approval, link), inputLabel: "Files", input: patchFiles.paths.join("\n") } : approvalRequestView(approval, link),
        toolItemId: tool?.id ?? null,
        needsFullInput: tool?.kind === "tool" && draftNeedsFullInput(tool.input),
        ended,
        // An app write's text (a note, a page, a file's content) is edited in place like a draft's.
        editable: !viaQuestion && ended === null && connector !== null && toolClass === "write" && tool?.kind === "tool" && gateRefusal === null ? draftEditable(connector, tool.input, { email: false }) : null,
      });
    };

    const questionRow = (question: ChatPendingQuestion, item: ChatItem | null) => {
      const formApproval = (allow: ChatAnswers | null, deny: ChatAnswers | null, link: ApprovalToolLink | null, prompt: string | null) =>
        approvalRow(
          {
            requestId: question.requestId,
            requestKind: "mcp-elicitation",
            createdAt: question.createdAt,
            prompt,
            appName: null,
            options: null,
            nativeId: question.nativeId,
            providerTurnId: null,
            runId: question.runId,
            live: question.live,
          },
          item,
          { allow, deny, link },
        );
      const mcp = mcpApprovalQuestion(question, items);
      if (mcp !== null) {
        formApproval(mcp.allow, mcp.deny, mcp.link, mcp.prompt);
        return;
      }
      // Any other permission form shows without the options that would remember (the gate refuses
      // them too); one with nothing safe left can only be denied.
      let request = question;
      if (isPermissionRequest(question)) {
        const safe = safeForms.get(question) ?? safePermissionForm(question.questions);
        safeForms.set(question, safe);
        if (!safe.answerable) {
          const found = linkApprovalTool({ nativeId: null, runId: question.runId }, items);
          formApproval(null, null, found !== null && found.tool.kind === "tool" ? found : null, question.questions[0]?.question ?? null);
          return;
        }
        if (safe.questions.some((field, index) => field !== question.questions[index])) {
          const cached = safeRequests.get(question);
          request = cached ?? { ...question, questions: safe.questions };
          safeRequests.set(question, request);
        }
      }
      placedRequests.add(question.requestId);
      bot(item, question.runId ?? item?.runId ?? null, {
        kind: "question",
        key: `request:${question.requestId}`,
        request,
        answerable: question.live && (item === null || item.visibility === "local"),
      });
    };

    for (const item of items) {
      switch (item.kind) {
        case "user": {
          if (item.messageId.startsWith("async-answer:") || item.id.startsWith("async-answer:")) break;
          // A fallback's retry of the message above: the one note in its place, never the words twice.
          const fallbackNote = fallbackMarks.notices.get(item.messageId);
          if (fallbackNote !== undefined) {
            center(item, { kind: "chip", key: `chip:fallback:${item.id}`, icon: "switch", text: fallbackNote, strong: null, detail: null, tone: "default", more: null, tag: "fallback" });
            break;
          }
          // The reply this message cut while it was being written (a steer, or a Deny that redirects):
          // a mark under its words that says your message did it, never a Stop's "Stopped" (qa-2 b-03).
          if (steerCuts.has(item.id)) center(item, { kind: "chip", key: `chip:cut:${item.id}`, icon: "redirected", text: STEER_CUT_CHIP, strong: null, detail: null, tone: "default", more: null });
          // A message the ledger names as a handoff's delivery: a peer bubble (or, for an attempt that
          // never started, a quiet chip). Only the ledger decides: text that looks like an envelope stays the owner's.
          const delivered = options.handoffs?.delivered.get(item.messageId);
          if (delivered !== undefined) {
            const record = delivered.record;
            const from = delivered.kind === "answer" ? record.target.botId : record.source.botId;
            const fromName = options.handoffs?.nameOf(from) ?? from;
            if (delivered.kind === "withdrawn") {
              center(item, { kind: "chip", key: `chip:${item.id}`, icon: "info", text: `A handoff from ${fromName} that didn't start`, strong: null, detail: formatClock(item.startedAt ?? item.updatedAt, options.locale, options.timeZone), tone: "default", more: null, tag: "handoff-withdrawn" });
              break;
            }
            center(item, { kind: "peer", key: `peer:${item.id}`, messageId: item.messageId, role: delivered.kind, record, from, fromName, at: item.startedAt ?? item.updatedAt });
            break;
          }
          // A message the launcher delivered from a channel: the owner's words as they wrote them
          // there, on the owner's side, "via Slack". Only the launcher's map decides.
          const fromChannel = options.channel?.messages.get(item.messageId);
          if (fromChannel !== undefined && options.channel) {
            const at = fromChannel.at || item.startedAt || item.updatedAt;
            pre.push({
              bot: false,
              runId: item.runId,
              at: item.startedAt ?? item.updatedAt,
              row: {
                kind: "user",
                key: `user:${item.messageId}`,
                messageId: item.messageId,
                text: fromChannel.text,
                attachments: item.attachments,
                at,
                steered: false,
                attribution: CHANNEL_ATTRIBUTION[options.channel.surface],
                sender: null,
                local: null,
                error: null,
                channel: options.channel.surface,
              },
            });
            break;
          }
          // A delivered message the map hasn't named (the first read is on its way, or the launcher
          // no longer has it): a quiet placeholder, never the frame's tags. Not "via Slack": only the
          // map says that. Shape alone, and only for the server's own messages in the channel chat.
          if (options.channel && item.creationSource === "server" && item.createdBy !== "agent" && !item.senderThreadId && looksLikeChannelFrame(item.text)) {
            if (options.channel.pending === true) break;
            pre.push({
              bot: false,
              runId: item.runId,
              at: item.startedAt ?? item.updatedAt,
              row: {
                kind: "user",
                key: `user:${item.messageId}`,
                messageId: item.messageId,
                text: CHANNEL_PLACEHOLDER[options.channel.surface],
                attachments: item.attachments,
                at: item.startedAt ?? item.updatedAt,
                steered: false,
                attribution: null,
                sender: null,
                local: null,
                error: null,
                channel: options.channel.surface,
                placeholder: true,
              },
            });
            break;
          }
          // A routine run that found nothing: its chip says so and opens the run.
          if (item.scheduledTaskId && item.runId !== null && quietRuns.has(item.runId)) {
            center(item, quietChip(item.runId, item.startedAt ?? item.updatedAt, item.id, item.text));
            break;
          }
          if (item.scheduledTaskId) {
            center(item, {
              kind: "chip",
              key: `chip:${item.id}`,
              icon: "routine",
              text: "",
              strong: routineTitleOf(item.runId, item.scheduledTaskId) ?? "Routine",
              detail: formatClock(item.startedAt ?? item.updatedAt, options.locale, options.timeZone),
              tone: "default",
              more: item.text,
            });
            break;
          }
          // The creation intro open-bots sent (bots/intro.ts): never the owner's bubble, and no chip
          // either (simplify-v04 change 2: the Bot's intro reply says what it is). Only THE intro: its
          // fixed ids for this thread (one per attempt), unattributed, with the marker. The owner
          // typing the marker, or another agent's message, stays a bubble.
          if (
            introAttemptOf(chat.threadId, item.messageId) !== null &&
            item.createdBy !== "agent" &&
            !item.senderThreadId &&
            item.creationSource !== "server" &&
            isIntroMessage(item.text)
          ) {
            break;
          }
          // The server tidied a quiet chat up by itself (Claude's idle compaction, #24334): one quiet
          // chip in its own words, never a "/compact" bubble "sent by the server".
          if (item.idleCompaction !== undefined) {
            const text = item.idleCompaction === "onReturn" ? "Tidied up this chat before your message" : "Tidied up this chat while it was quiet";
            center(item, { kind: "chip", key: `chip:${item.id}`, icon: "compaction", text, strong: null, detail: formatClock(item.startedAt ?? item.updatedAt, options.locale, options.timeZone), tone: "default", more: null, tag: "idle-tidy-up" });
            break;
          }
          // The owner's Tidy up (`/compact`, chat/maintenance.ts): a chip, never a "/compact" bubble.
          // Another agent's or the server's stays a bubble with its attribution.
          if (isTidyUpMessage(item.text, item.attachments.length) && item.createdBy !== "agent" && !item.senderThreadId && item.creationSource !== "server") {
            center(item, { kind: "chip", key: `chip:${item.id}`, icon: "compaction", text: "You tidied up this chat", strong: null, detail: formatClock(item.startedAt ?? item.updatedAt, options.locale, options.timeZone), tone: "default", more: null, tag: "tidy-up" });
            break;
          }
          if (item.freshContext === true) center(item, freshBoundary(item.messageId));
          pre.push({
            bot: false,
            runId: item.runId,
            at: item.startedAt ?? item.updatedAt,
            row: {
              kind: "user",
              key: `user:${item.messageId}`,
              messageId: item.messageId,
              // The budget line OpenBots added for the Bot (limits/budgetLine.ts) is never the owner's words.
              text: stripBudgetLine(item.text),
              attachments: item.attachments,
              at: item.startedAt ?? item.updatedAt,
              steered: item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer",
              attribution: senderAttribution(messageSender(item)),
              sender: messageSender(item),
              local: null,
              error: null,
            },
          });
          break;
        }
        case "assistant": {
          if (!item.text.trim()) break;
          const runId = item.runId;
          if (runId !== null && errorReplies.get(runId)?.id === item.id) break;
          const streaming = item.streaming && !runSettled(runId);
          // A provider's plan-limit notice (Claude sends it as a successful reply): a neutral
          // notice, never the Bot's answer.
          const limit = streaming ? null : marker(item, "limit-at", () => planLimitReply(item.text, { at: item.completedAt ?? item.updatedAt }));
          if (limit) {
            // "Show reply" opens the reply as it came (the disclosure key `reply:<itemId>`).
            const revealKey = `reply:${item.id}`;
            const revealed = options.expandedRunIds.has(revealKey);
            center(item, {
              kind: "chip",
              key: `chip:${item.id}`,
              icon: "limit",
              text: clockRead((now) => planLimitLabel(limit, (iso) => relativeAt(iso, { nowMs: now, ...(options.timeZone ? { timeZone: options.timeZone } : {}), ...(options.locale ? { locale: options.locale } : {}) }))),
              strong: null,
              detail: null,
              tone: "default",
              more: limit.notice,
              tag: "plan-limit",
              toggleRunId: revealKey,
              expanded: revealed,
              toggleLabel: revealed ? "Hide reply" : "Show reply",
            });
            if (revealed) bot(item, runId, { kind: "assistant", key: `assistant:${item.id}`, itemId: item.id, messageId: item.messageId, runId, text: item.text, streaming: false, attachments: item.attachments, at: item.startedAt ?? item.updatedAt });
            break;
          }
          const quiet = runId === null ? undefined : quietRuns.get(runId);
          if (runId !== null && quiet !== undefined) {
            if (quiet.itemId === item.id) {
              // The quiet reply itself: a routine's chip already says it; an owner turn gets one here.
              if (!routineOfRunId.has(runId)) center(item, quietChip(runId, item.startedAt ?? item.updatedAt, item.id, null));
              else if (!foldedQuiet.has(runId)) {
                const words = [quiet.preamble, quiet.note].filter((part): part is string => part !== null).join("\n\n");
                if (words !== "") bot(item, runId, { kind: "assistant", key: `assistant:${item.id}`, itemId: item.id, messageId: item.messageId, runId, text: words, streaming: false, attachments: item.attachments, at: item.startedAt ?? item.updatedAt });
              }
              break;
            }
            if (foldedQuiet.has(runId)) break;
          }
          // While a reply streams, the start of a quiet token waits: the run may fold.
          if (streaming && mayBecomeQuiet(item.text)) break;
          // Only a settled run's reply is quiet, failed or an error's words (`streamingReplyRows` relies on it).
          const openQuiet = unfoldedQuiet.get(item.id);
          if (openQuiet) {
            if (openQuiet.preamble) bot(item, runId, { kind: "assistant", key: `assistant:${item.id}`, itemId: item.id, messageId: item.messageId, runId, text: openQuiet.preamble, streaming: false, attachments: item.attachments, at: item.startedAt ?? item.updatedAt });
            center(item, { kind: "chip", key: `chip:${item.id}`, icon: "quiet", text: "Nothing new", strong: null, detail: null, tone: "default", more: openQuiet.note, tag: "quiet-reply" });
            break;
          }
          const failure = failedReplies.get(item.id);
          if (failure) {
            if (failure.body) bot(item, runId, { kind: "assistant", key: `assistant:${item.id}`, itemId: item.id, messageId: item.messageId, runId, text: failure.body, streaming: false, attachments: item.attachments, at: item.startedAt ?? item.updatedAt });
            const title = routineTitleOf(runId, runId === null ? null : (routineOfRunId.get(runId) ?? null));
            bot(item, runId, {
              kind: "error",
              key: `error:failure:${item.id}`,
              runId,
              title: title ? `${title} failed` : "A routine failed",
              message: failure.reason ?? "The Bot gave no reason.",
              failureClass: "routine_failure",
              resetAt: null,
              canRetry: false,
              details: null,
              action: null,
              model: null,
            });
            break;
          }
          for (const row of replyRows(item, streaming, runId !== null && routineOfRunId.has(runId), () => actingOrigin(runId))) bot(item, runId, row);
          const answered = options.handoffs?.answers.get(item.id) ?? null;
          if (answered !== null && !streaming) bot(item, runId, { kind: "handoff-answer", key: `handoff-answer:${item.id}`, itemId: item.id, record: answered });
          break;
        }
        case "plan":
          if (item.runId !== null && foldedQuiet.has(item.runId)) break;
          if (!item.markdown.trim()) break;
          // ACP plans can stay "streaming" after the run settles (fidelity gap 5).
          bot(item, item.runId, { kind: "plan", key: `plan:${item.id}`, itemId: item.id, markdown: item.markdown, streaming: item.streaming && !runSettled(item.runId) });
          break;
        case "question": {
          const pending = pendingQuestions.get(item.requestId);
          const mcp = !pending && item.answers ? mcpApprovalQuestion({ nativeId: item.nativeId, runId: item.runId, questions: item.questions }, items) : null;
          const allowAnswers = mcp?.allow ?? null;
          if (pending) questionRow(pending, item);
          else if (mcp && allowAnswers && item.answers) {
            // An answered MCP approval form reads as the approval it was, not as form fields.
            const answers = item.answers;
            const allowed = Object.entries(allowAnswers).every(([id, value]) => answers[id] === value);
            const app = mcp.link?.tool.kind === "tool" ? (connectorTool(mcp.link.tool.toolName, mcp.link.tool.toolSource?.key ?? null)?.app ?? null) : null;
            bot(item, item.runId, { kind: "outcome", key: `outcome:${item.id}`, icon: allowed ? "allowed" : "denied", text: allowed ? "Allowed once" : "Denied", detail: mcp.prompt, app });
          } else if (item.answers) {
            // This tab sent other words than the ones used: another tab or device answered first.
            const sent = options.answersSentHere?.get(item.requestId);
            bot(item, item.runId, {
              kind: "outcome",
              key: `outcome:${item.id}`,
              icon: "answered",
              text: sent !== undefined && !sameAnswers(sent, item.answers) ? ANSWERED_ELSEWHERE : "You answered",
              detail: answerPreview(item.questions, item.answers),
              app: null,
            });
          } else {
            const cut = serverCut(item.requestId);
            if (cut) bot(item, item.runId, { kind: "outcome", key: `outcome:${item.id}`, icon: "interrupted", text: cut, detail: item.questions[0]?.header ?? null, app: null });
            pushStep(item);
          }
          break;
        }
        case "approval": {
          const pending = pendingApprovals.get(item.requestId);
          if (pending) {
            approvalRow(pending, item);
            break;
          }
          // Cut off by the server (a restart): the card stays, read-only, with what it asked (B13).
          const cutOff = serverCut(item.requestId);
          if (cutOff) {
            const asked: ChatPendingApproval = {
              requestId: item.requestId,
              requestKind: item.requestKind,
              createdAt: item.startedAt ?? item.updatedAt ?? "",
              prompt: item.prompt,
              appName: item.appName,
              options: item.options,
              nativeId: item.nativeId,
              providerTurnId: item.providerTurnId,
              runId: item.runId,
              live: false,
            };
            approvalRow(asked, item, null, cutOff);
            break;
          }
          const link = linkApprovalTool({ nativeId: item.nativeId, runId: item.runId }, items, item);
          const tool = link?.tool ?? null;
          const sourceKey = tool?.kind === "tool" ? (tool.toolSource?.key ?? null) : null;
          const connector = tool?.kind === "tool" ? connectorTool(tool.toolName, sourceKey, options.connectorCatalog) : null;
          const draft = tool?.kind === "tool" && connector ? presentOutboundDraft(tool.toolName, tool.input, sourceKey, options.connectorCatalog) : null;
          const request = requestById.get(item.requestId);
          if (draft && connector) {
            const accepted = request?.decision === "accept" || request?.decision === "acceptForSession";
            // Short and safe (R3-003, R3-006): "Lilet Park + 11 others", escaped, never the raw list.
            const to = destinationShortLabel(draft.destination) ?? (draft.to ? safeText(displayRecipient(draft.to)).slice(0, 60) : null);
            const ended = !accepted && request?.decision !== "decline";
            // A decline that came from Edit asked for changes; it didn't throw the draft away (QA-014).
            const edited = !accepted && !ended && (editKeys.has(draftEditKey(item.requestId)) || options.editedRequests?.has(item.requestId) === true);
            const noun = draft.kind === "message" ? "post" : draft.kind === "email" ? "email" : "draft";
            // A send a saved destination rule allowed (the launcher answered it): says so.
            const sentUse = accepted ? options.ruleAllowed?.[item.requestId] : undefined;
            const sentBy = isLevelRuleId(sentUse?.ruleId) ? "by its permissions" : "by rule";
            const sentByRule = sentUse !== undefined ? (options.ruleDenyLost?.has(item.requestId) === true ? ` ${sentBy}, before your Deny` : ` ${sentBy}`) : "";
            // Edited in place, then allowed: what went was the owner's text.
            const ownEdit = accepted ? options.ownerEdits?.get(item.requestId) : undefined;
            bot(item, item.runId, {
              kind: "outcome",
              key: `outcome:${item.id}`,
              icon: accepted ? "sent" : ended ? "ended" : edited ? "edited" : "discarded",
              text: accepted
                ? `${draft.kind === "message" ? "Posted" : "Sent"}${to ? ` to ${to}` : ""}${sentByRule}${ownEdit ? ", as you edited it" : ""}`
                : request?.decision === "decline" && options.awayDeclined?.has(item.requestId) === true
                  ? AWAY_DECLINED_TEXT
                  : ended
                    ? `${draft.kind === "message" ? "Post" : "Email"} not sent`
                    : `${edited ? "Asked for changes to" : "Discarded"} the ${noun}${to ? ` to ${to}` : ""}`,
              // A post says where it went; its text is already in the log (review round 1, item 10).
              detail: draft.kind === "email" ? (ownEdit?.subject ?? ownEdit?.title ?? draft.subject) : draft.kind === "message" ? null : ((body) => (body ? clampWords(body) : null))(editedBody(ownEdit) ?? draft.body),
              app: connector.app,
              ...(accepted && tool?.kind === "tool" ? { delivery: { requestId: item.requestId, succeeded: callSucceeded(tool) } } : {}),
              // Not sent, and nobody said no (a Stop, the run's end): "Allow next time" can still save its rule.
              ...(ended && request !== undefined ? { closedRequestId: item.requestId } : {}),
            });
          } else if (request !== undefined) {
            // A plain approval leaves a line where its card was, like a sent draft or a saved
            // secret: "Allowed once · Run rm -rf ./tmp/exports", "Denied · Edit MEMORY.md" (RC-14),
            // and for a card its run's end closed unanswered, "Stopped before you answered" (a
            // Stop, RC-05) or "Not answered". The log keeps the tool's own line ("Declined …").
            const decision = request.decision;
            const allowed = decision === "accept" || decision === "acceptForSession" || decision === "acceptAlways";
            const stopped = item.runId !== null && runsById.get(item.runId)?.status === "interrupted";
            // An edit the session's grant allowed by itself (Allow once, no card was shown): says so, and what it edited.
            const auto = allowed ? (options.autoAllowedEdits?.[item.requestId] ?? null) : null;
            // A card a saved rule answered (Allow once, by the launcher): says so, with the rule's summary.
            const byRule = allowed ? (options.ruleAllowed?.[item.requestId] ?? null) : null;
            const allowedBy = isLevelRuleId(byRule?.ruleId) ? ALLOWED_BY_LEVEL : "Allowed by rule";
            const ruleText = byRule === null ? null : options.ruleDenyLost?.has(item.requestId) === true ? `${allowedBy} before your Deny` : allowedBy;
            // "Allow for this site" on a computer card: the site it may now open, not the card's question.
            const savedSite = allowed && decision === "accept" && byRule === null && options.ruleSavedFrom?.has(item.requestId) === true ? (options.ruleSavedSites?.[item.requestId] ?? null) : null;
            // Your Deny of a call the log names in its own words ("Declined rm"): the fold may say it.
            if (decision === "decline" && link !== null && foldedApprovals.has(item.id) && options.awayDeclined?.has(item.requestId) !== true) declineOutcomes.set(`outcome:${item.id}`, `step:${link.tool.id}`);
            bot(item, item.runId, {
              kind: "outcome",
              key: `outcome:${item.id}`,
              icon: allowed ? "allowed" : decision === "decline" ? "denied" : "ended",
              text: ruleText ?? (savedSite !== null ? "Allowed for this site" : auto !== null ? "Allowed (this session)" : allowed ? (decision === "accept" ? (options.ruleSavedFrom?.has(item.requestId) === true ? "Always allowed" : "Allowed once") : "Allowed for the session") : decision === "decline" ? (options.awayDeclined?.has(item.requestId) === true ? AWAY_DECLINED_TEXT : "Denied") : stopped ? "Stopped before you answered" : "Not answered"),
              detail: byRule !== null ? (byRule.summary ?? approvalOutcomeDetail(connector, link, item.prompt, item)) : savedSite !== null ? savedSite : auto !== null ? editedDetail(auto, link) : approvalOutcomeDetail(connector, link, item.prompt, item),
              app: connector?.app ?? null,
              // Stopped (or its run ended) before anyone answered: "Allow next time" can still save its rule.
              ...(!allowed && decision !== "decline" ? { closedRequestId: item.requestId } : {}),
            });
            if (!allowed) pushStep(item);
          } else pushStep(item);
          break;
        }
        case "secret":
          if (item.secretStatus === "pending") {
            bot(item, item.runId, {
              kind: "secret",
              key: `secret:${item.id}`,
              itemId: item.id,
              label: item.label,
              reason: item.reason,
              placeholder: item.placeholder,
              answerable: item.visibility === "local",
            });
          } else {
            bot(item, item.runId, {
              kind: "outcome",
              key: `outcome:${item.id}`,
              icon: item.secretStatus === "saved" ? "secret-saved" : item.secretStatus === "declined" ? "secret-declined" : "ended",
              text: item.secretStatus === "saved" ? `${item.label} saved` : item.secretStatus === "declined" ? `Declined: ${item.label}` : `${item.label}: request ended`,
              detail: item.secretStatus === "saved" ? "Stored securely. The Bot never sees it." : null,
              app: null,
            });
          }
          break;
        case "file_change":
          pushStep(item);
          // Never "Memory updated" for an edit that was declined or whose card nobody answered,
          // whatever status the provider closed it with (an ACP turn end completes open calls).
          if (item.status === "completed" && !declined.has(item.id)) {
            const memory = item.paths.filter(isMemoryPath);
            if (memory.length > 0) {
              // Plain words for the owner's and the Bot's own memory; another memory file (SOUL.md…) by its name.
              const plain = memoryEditLine(memory);
              center(item, {
                kind: "chip",
                key: `chip:${item.id}`,
                icon: "memory",
                text: plain ?? "Memory updated",
                strong: null,
                detail: plain !== null ? null : memory.map((path) => path.split("/").at(-1) ?? path).join(", "),
                tone: "default",
                more: null,
              });
            }
          }
          break;
        case "tool": {
          if (item.t3Tool === "request_secret") break;
          const routineVerb = item.t3Tool ? T3_ROUTINE_TOOLS[item.t3Tool] : undefined;
          if (routineVerb && item.status === "completed" && !item.outputFailed) {
            const input = item.input.kind === "object" ? item.input.value : {};
            const raw = typeof input.title === "string" ? input.title : (item.outputIds.scheduledTaskId && options.routineTitles?.get(item.outputIds.scheduledTaskId)) || null;
            const title = raw === null ? null : routineTitle(raw);
            pushStep(item);
            center(item, {
              kind: "chip",
              key: `chip:${item.id}`,
              icon: "routine-created",
              text: routineVerb,
              strong: title,
              detail: withScheduleZone(describeSchedule(input.schedule, options.locale), input.schedule, options.routineZone),
              tone: "default",
              more: typeof input.prompt === "string" ? input.prompt : null,
            });
            break;
          }
          if (item.htmlRender && item.status === "completed") {
            bot(item, item.runId, { kind: "artifact", key: `artifact:${item.id}`, itemId: item.id, html: item.htmlRender });
            break;
          }
          pushStep(item);
          // A connector call that failed: one row per app per run, which bot-web turns into a
          // Reconnect card when the app needs signing in (connect-from-chat).
          if (isConnectorItem(item) && callSucceeded(item) === false) {
            const failed = connectorTool(item.toolName, item.toolSource?.key ?? null, options.connectorCatalog);
            const attentionKey = failed === null ? null : `app-attention:${item.runId ?? "none"}:${failed.app.slug}`;
            if (failed !== null && attentionKey !== null && !appAttentionKeys.has(attentionKey)) {
              appAttentionKeys.add(attentionKey);
              bot(item, item.runId, { kind: "app-attention", key: attentionKey, app: failed.app.slug, itemId: item.id, runId: item.runId });
            }
          }
          break;
        }
        case "notification":
          center(item, {
            kind: "chip",
            key: `chip:${item.id}`,
            icon: item.outcome === "failed" ? "fail" : item.outcome === "completed" ? "ok" : "info",
            text: item.summary,
            strong: null,
            detail: formatClock(item.startedAt ?? item.updatedAt, options.locale, options.timeZone),
            tone: item.outcome === "failed" ? "fail" : "default",
            more: item.detail,
            // The server's own note ("The server restarted and picked this up again") folds with its turn.
            ...(item.source === "system" && item.outcome !== "failed" ? { tag: "server-note" } : {}),
          });
          break;
        case "error": {
          // T3's providerErrorPresentation: a live retry is the pending row's "Retrying (2/5)", a
          // recovered or stopped retry is a log line, and only a failed error is a card. A live
          // retry on a sign-in refusal is the card at once (QA v0.4 bug 11: four minutes of
          // "Retrying (n/10)" first); the same item's card stays when the retries end in failure.
          const signingIn = liveSignInRetry(item, isLiveItem(item));
          if (item.retry && isLiveItem(item) && !signingIn) break;
          // A failure a fallback model answered again: the note says so; its card would ask for a fix nobody needs now.
          if (item.runId !== null && fallbackMarks.retriedRuns.has(item.runId)) break;
          // The launcher's switch is due: no card to press (a press would race it), one line saying who is asked.
          if (fallbackDue !== null && item.runId === fallbackDue.runId && options.fallback?.kind === "list" && options.fallback.models[0] !== undefined) {
            const run = runsById.get(item.runId);
            const to = options.fallback.models[0];
            const name = (instanceId: string, model: string) => options.modelNames?.get(modelNameKey(instanceId, model)) ?? model;
            center(item, {
              kind: "chip",
              key: `chip:fallback-asking:${item.id}`,
              icon: "switch",
              text: fallbackAskingNotice({ cause: fallbackDue.cause, from: run?.instanceId && run.model ? name(run.instanceId, run.model) : (run?.model ?? "Its model"), to: name(to.instanceId, to.model) }),
              strong: null,
              detail: null,
              tone: "default",
              more: null,
              tag: "fallback",
            });
            break;
          }
          if (item.code === "workspace_preparation_failed" && item.status === "cancelled") break;
          if (item.status !== "failed" && !signingIn) {
            pushStep(item);
            break;
          }
          const retries = item.retry ? ` after ${item.retry.attempt}${item.retry.maxAttempts ? `/${item.retry.maxAttempts}` : ""} retries` : "";
          // A readiness blocker (the sandbox missing) is why the session never started (QA-045).
          // Only a failure of this run's own instance, while the blocker stood, that reads like it (R3-013).
          const cause = explainRunFailure(
            {
              instanceId: (item.runId !== null ? runsById.get(item.runId)?.instanceId : undefined) ?? chat.model.instanceId,
              failureClass: item.failureClass,
              message: item.message,
              at: item.completedAt ?? item.updatedAt ?? item.startedAt,
            },
            options.runBlocker ?? null,
            options.botsInstanceId ?? "",
          );
          // The raw error Claude recorded as the reply: the provider's own words, read with T3's
          // message for the one thing the card asks for (providerErrors `failureAction`).
          const raw = item.runId !== null ? (errorReplies.get(item.runId)?.text.trim() ?? null) : null;
          // A readiness blocker keeps its own words; one that is the Bots' login asks for a sign-in.
          const classified = cause !== null ? (cause.checkId === "bots-login" ? "sign-in" : null) : failureAction({ ...item, words: raw });
          const unavailable = classified === "switch-model";
          // The intro's own turn: Restart intro (the chat's banner) starts it again with the intro's
          // ids; Try again would send its text as a plain message (FI-12).
          const introRun = item.runId !== null && introAttemptOf(chat.threadId, runsById.get(item.runId)?.userMessageId) !== null;
          // Try again only where it can help (QA-2 B4); on the model's card, once the chat runs on another
          // one; never against a usage limit, which the same message meets again.
          const canRetry = !signingIn && !introRun && classified !== "see-usage" && (unavailable ? item.failureClass !== "usage_limit" : retryCanHelp(item));
          // A retry that can't be offered here (the intro's turn) leaves the card with nothing to press.
          const action = classified === "retry" && !canRetry ? null : (classified ?? (cause !== null && canRetry ? "retry" : null));
          // An API refusal the same message meets again (a 4xx): said plainly, the provider's words folded.
          const refused = action === null && cause === null && apiFailure(item.code) !== null && !retryCanHelp(item);
          const says =
            cause !== null || action === null
              ? null
              : failureWords(action, {
                  provider: options.signInTo ?? "your provider",
                  resetsAt: clockRead((now) => formatResetTime(item.resetAt, now, options.locale, options.timeZone)),
                  retries,
                  stillRetrying: signingIn,
                });
          // The card's sentence is ours; what the provider said folds under Details (a blocker's: the
          // launcher's status word for it, H7).
          const details = cause?.details ?? raw ?? ((says !== null || refused) && item.message ? item.message : null);
          bot(item, item.runId, {
            kind: "error",
            key: `error:${item.id}`,
            runId: item.runId,
            title: cause
              ? cause.title
              : says
                ? says.title
                : refused
                  ? "The provider refused this message"
                  : `${item.failureClass === "permission_error" ? "Not allowed" : "Something went wrong"}${retries}`,
            message: cause ? cause.message : says ? says.message : refused ? `Trying it again won't help.${details ? " What it said is under Details." : ""}` : item.message,
            failureClass: item.failureClass,
            resetAt: item.resetAt,
            canRetry,
            details,
            action,
            model: (item.runId !== null ? runsById.get(item.runId)?.model : undefined) ?? chat.model.model ?? null,
          });
          break;
        }
        case "notice": {
          if (isServerCutNotice(item)) {
            // A reply a restart cut: its words stay, this card says so, and Try again (on the newest
            // run only, once nothing runs) sends the message again. The server's own sentence is under Details.
            const newest = chat.runs.reduce<(typeof chat.runs)[number] | null>((latest, run) => (latest === null || run.ordinal >= latest.ordinal ? run : latest), null);
            const canRetry = newest !== null && newest.id === item.runId && TERMINAL_RUN.has(newest.status) && !chat.activity.working && introAttemptOf(chat.threadId, newest.userMessageId) === null;
            bot(item, item.runId, {
              kind: "error",
              key: `error:cut:${item.id}`,
              runId: item.runId,
              ...RESTART_CUT_WORDS,
              failureClass: "server_restart",
              resetAt: null,
              canRetry,
              details: item.message || null,
              action: canRetry ? "retry" : null,
              model: (item.runId !== null ? runsById.get(item.runId)?.model : undefined) ?? null,
            });
            break;
          }
          center(item, { kind: "chip", key: `chip:${item.id}`, icon: "notice", text: item.message, strong: null, detail: null, tone: "warn", more: null });
          break;
        }
        case "interrupt_result":
          center(item, {
            kind: "chip",
            key: `chip:${item.id}`,
            icon: "stopped",
            text: stoppedChip(runStopCause(item.runId === null ? [item] : (itemsByRun.get(item.runId) ?? [item]))),
            strong: null,
            detail: formatClock(item.startedAt ?? item.updatedAt, options.locale, options.timeZone),
            tone: "default",
            more: null,
          });
          break;
        case "compaction":
          // A step in the fold ("Tidied up"): a centered chip would split the turn.
          if (!isLiveItem(item)) pushStep(item);
          break;
        case "handoff":
          if (fallbackMarks.quietItems.has(item.id)) break;
          center(item, { kind: "chip", key: `chip:${item.id}`, icon: "switch", text: "Switched to", strong: (item.toModel ? (options.modelNames?.get(modelNameKey(item.toProviderInstanceId, item.toModel)) ?? item.toModel) : null) ?? item.toProviderInstanceId, detail: null, tone: "default", more: null });
          break;
        case "fork":
          center(item, { kind: "chip", key: `chip:${item.id}`, icon: "thread", text: "Forked into a new chat", strong: null, detail: null, tone: "default", more: null });
          break;
        case "thread_created":
          center(item, { kind: "chip", key: `chip:${item.id}`, icon: "thread", text: "Started a chat", strong: null, detail: item.targetModel, tone: "default", more: null });
          break;
        case "unknown":
          if (item.runId === null) {
            center(item, { kind: "chip", key: `chip:${item.id}`, icon: "info", text: item.title ?? item.type.replace(/_/g, " "), strong: null, detail: null, tone: "default", more: null });
          } else pushStep(item);
          break;
        case "todo":
        case "checkpoint":
        case "interrupt_request":
          break;
        default:
          pushStep(item);
      }
    }
    foldAcknowledgements(pre, items);

    // The newest run failed and the server said why only in the chat's `lastError` (no error item):
    // a card in plain words, never silence (review g3 note 1: a folded 👍 left nothing after it).
    // The same mapping as an error item's card; the raw text itself is never shown.
    const latestRun = chat.runs.reduce<(typeof chat.runs)[number] | null>((latest, run) => (latest === null || run.ordinal >= latest.ordinal ? run : latest), null);
    const lastError = chat.activity.lastError?.trim() ?? "";
    if (latestRun !== null && latestRun.status === "failed" && lastError !== "" && !chat.activity.working && !failedCards.has(latestRun.id) && !foldedQuiet.has(latestRun.id) && !errorReplies.has(latestRun.id)) {
      const instanceId = latestRun.instanceId ?? chat.model.instanceId;
      const cause = explainRunFailure({ instanceId, failureClass: null, message: lastError, at: latestRun.completedAt }, options.runBlocker ?? null, options.botsInstanceId ?? "");
      const classified = cause !== null ? (cause.checkId === "bots-login" ? "sign-in" : null) : failureAction({ failureClass: "unknown", code: null, message: lastError, retryable: null });
      const canRetry = (classified === "retry" || classified === "check-connection") && introAttemptOf(chat.threadId, latestRun.userMessageId) === null;
      const action = classified === "retry" && !canRetry ? null : classified;
      const says = cause !== null || action === null ? null : failureWords(action, { provider: options.signInTo ?? "your provider", resetsAt: null, retries: "", stillRetrying: false });
      const row: DistributiveOmit<BotRowOf, "header" | "continues"> = {
        kind: "error",
        key: `error:run:${latestRun.id}`,
        runId: latestRun.id,
        title: cause ? cause.title : (says?.title ?? "Something went wrong"),
        message: cause ? cause.message : (says?.message ?? "The Bot stopped before it finished."),
        failureClass: "unknown",
        resetAt: null,
        canRetry,
        // The server's own text is never shown as it is (it may name a login the Bots don't use);
        // a blocker's status word is (H7).
        details: cause?.details ?? null,
        action,
        model: latestRun.model ?? chat.model.model ?? null,
      };
      const last = pre.findLastIndex((entry) => entry.runId === latestRun.id);
      pre.splice(last < 0 ? pre.length : last + 1, 0, { bot: true, runId: latestRun.id, at: latestRun.completedAt, row });
    }

    // Pending requests whose item has not arrived yet: after their tool call, else at the end of their run.
    const insertAfter = (runId: string | null, nativeId: string | null, push: () => void) => {
      const before = pre.length;
      push();
      const added = pre.splice(before, pre.length - before);
      let at = -1;
      if (nativeId) {
        const toolIndex = items.findIndex((item) => (item.kind === "tool" || item.kind === "command") && item.nativeId === nativeId);
        if (toolIndex >= 0) {
          const toolId = items[toolIndex]!.id;
          at = pre.findIndex((entry) => "step" in entry && entry.step.itemId === toolId);
          if (at >= 0) at += 1;
        }
      }
      if (at < 0 && runId !== null) {
        const last = pre.findLastIndex((entry) => entry.runId === runId);
        if (last >= 0) at = last + 1;
      }
      if (at < 0) at = pre.length;
      pre.splice(at, 0, ...added);
    };
    for (const approval of chat.pending.approvals) {
      if (!placedRequests.has(approval.requestId)) insertAfter(approval.runId, approval.nativeId, () => approvalRow(approval, null));
    }
    for (const question of chat.pending.questions) {
      if (!placedRequests.has(question.requestId)) insertAfter(question.runId, question.nativeId, () => questionRow(question, null));
    }

    // Outside events: by time, after any run they would split. An event older than the loaded
    // history waits for that page (it would otherwise sit above messages it came after).
    if (options.events && options.events.length > 0) {
      const first = items[0];
      const loadedFrom = chat.history.hasMore && first ? epochOf(first.startedAt ?? first.updatedAt) : null;
      const events = options.events.toSorted((a, b) => (epochOf(a.at) ?? 0) - (epochOf(b.at) ?? 0));
      for (const event of events) {
        const at = epochOf(event.at);
        if (at === null || (loadedFrom !== null && at < loadedFrom)) continue;
        let index = pre.findIndex((entry) => {
          const entryAt = epochOf(entry.at);
          return entryAt !== null && entryAt > at;
        });
        if (index === -1) index = pre.length;
        while (index > 0 && index < pre.length && pre[index - 1]!.runId !== null && pre[index - 1]!.runId === pre[index]!.runId) index += 1;
        pre.splice(index, 0, {
          bot: false,
          runId: null,
          at: event.at,
          row: { kind: "chip", key: `event:${event.key}`, icon: event.icon, text: event.text, strong: event.strong, detail: event.detail, tone: event.tone ?? "default", more: event.more, tag: event.tag ?? null },
        });
      }
    }

    // Optimistic messages the server has not echoed (queued ones show in the queue tray instead).
    const echoed = new Set<string>();
    for (const item of items) if (item.kind === "user") echoed.add(item.messageId);
    for (const queued of chat.queue.messages) echoed.add(queued.messageId);
    for (const local of options.localMessages ?? []) {
      if (echoed.has(local.messageId)) continue;
      // A Tidy up on its way: the run's own step says "Tidying up" (no "/compact" bubble).
      if (isTidyUpMessage(local.text) && local.status === "sending") continue;
      if (local.freshContext === true) pre.push({ bot: false, runId: null, at: local.createdAt, row: freshBoundary(local.messageId) });
      pre.push({
        bot: false,
        runId: null,
        at: local.createdAt,
        row: {
          kind: "user",
          key: `user:${local.messageId}`,
          messageId: local.messageId,
          text: local.text,
          attachments: [],
          at: local.createdAt,
          steered: false,
          attribution: null,
          sender: null,
          local: local.status,
          error: local.error ?? null,
        },
      });
    }

    // Routine runs in a fresh chat: a chip where each ran (never before the loaded history's start).
    const loadedFrom = chat.history.hasMore ? (pre.find((entry) => entry.at !== null)?.at ?? null) : null;
    const linkRoutines = new Map<string, string | null>();
    for (const link of options.chatLinks ?? []) {
      if (loadedFrom !== null && link.at < loadedFrom) continue;
      const key = `chat-link:${link.threadId}`;
      linkRoutines.set(key, link.routineId ?? null);
      const entry: Pre = { bot: false, runId: null, at: link.at, row: { kind: "chat-link", key, threadId: link.threadId, title: link.title, at: link.at, status: link.status, count: 1 } };
      const index = pre.findIndex((other) => other.at !== null && other.at > link.at);
      if (index < 0) pre.push(entry);
      else pre.splice(index, 0, entry);
    }
    // Back-to-back runs of one routine are one chip (it keeps the first's key: no row jumps as more run).
    const linkOf = (entry: Pre | undefined) => (entry !== undefined && "row" in entry && entry.row.kind === "chat-link" ? entry.row : null);
    for (let index = pre.length - 1; index > 0; index -= 1) {
      const row = linkOf(pre[index]);
      const before = linkOf(pre[index - 1]);
      if (row === null || before === null) continue;
      const routineId = linkRoutines.get(row.key) ?? null;
      if (routineId === null || routineId !== linkRoutines.get(before.key)) continue;
      const newer = row.at >= before.at ? row : before;
      pre[index - 1] = { bot: false, runId: null, at: newer.at, row: { ...before, threadId: newer.threadId, at: newer.at, status: newer.status, count: before.count + row.count } };
      pre.splice(index, 1);
    }

    // A Deny the fold line already says in the declined call's own words (its run's only work,
    // "Worked for <1s · Declined a command"): not said again as "Denied" under it (FLOW-WALK A11).
    if (declineOutcomes.size > 0) {
      const workOf = new Map<string, Array<string>>();
      for (const entry of pre) if ("step" in entry && entry.runId !== null && entry.step.icon !== "thought") workOf.set(entry.runId, [...(workOf.get(entry.runId) ?? []), entry.step.key]);
      for (let index = pre.length - 1; index >= 0; index -= 1) {
        const entry = pre[index]!;
        const stepKey = "step" in entry || entry.runId === null ? undefined : declineOutcomes.get(entry.row.key);
        const work = stepKey === undefined ? null : workOf.get(entry.runId!);
        if (work?.length === 1 && work[0] === stepKey) pre.splice(index, 1);
      }
    }

    // Runs: which have steps, which are settled, where the fold goes. A row that folds with its
    // turn counts like a step, so a turn whose only trace is "Allowed once" still folds.
    const stepCounts = new Map<string, number>();
    const stepFailures = new Set<string>();
    const runSteps = new Map<string, Array<StepRow>>();
    for (const entry of pre) {
      if (!("step" in entry) && entry.runId !== null && foldsWithTurn(entry.row)) stepCounts.set(entry.runId, (stepCounts.get(entry.runId) ?? 0) + 1);
      if ("step" in entry && entry.runId !== null) {
        // A collapsed group's first step stands for all of it (its "N more steps").
        stepCounts.set(entry.runId, (stepCounts.get(entry.runId) ?? 0) + 1 + (entry.step.deferred?.more ?? 0));
        const list = runSteps.get(entry.runId);
        if (list) list.push(entry.step);
        else runSteps.set(entry.runId, [entry.step]);
        if (entry.step.status === "fail") stepFailures.add(entry.runId);
      }
    }
    const activeRunId = chat.activity.working ? (chat.activity.activeRunId ?? chat.activity.interruptibleRunId) : null;

    // Assemble: steps (when expanded) grouped in place, the fold before a settled run's first bot row.
    type Out = { readonly bot: boolean; readonly runId: string | null; readonly at: string | null; readonly row: BotFeedRow | DistributiveOmit<BotRowOf, "header" | "continues"> };
    const out: Array<Out> = [];
    const foldPlaced = new Set<string>();
    let stepBuffer: Array<StepRow> = [];
    let stepRunId: string | null = null;
    let stepAt: string | null = null;
    const flushSteps = () => {
      if (stepBuffer.length === 0) return;
      out.push({ bot: true, runId: stepRunId, at: stepAt, row: { kind: "steps", key: `steps:${stepBuffer[0]!.itemId}`, runId: stepRunId, steps: stepBuffer, inFold: stepRunId !== null && foldPlaced.has(stepRunId) && stepBuffer.length === runSteps.get(stepRunId)?.length } });
      stepBuffer = [];
    };
    const placeFold = (runId: string | null, at: string | null) => {
      if (runId === null || foldPlaced.has(runId) || runId === activeRunId) return;
      const count = stepCounts.get(runId) ?? 0;
      if (count === 0) return;
      const worked = deriveWorkedFor(runsById.get(runId), itemsByRun.get(runId) ?? []);
      if (!worked) return;
      foldPlaced.add(runId);
      out.push({
        bot: true,
        runId,
        at,
        row: {
          kind: "worked",
          key: `worked:${runId}`,
          runId,
          label: worked.label,
          durationMs: worked.durationMs,
          expanded: options.expandedRunIds.has(runId),
          stepCount: count,
          failed: stepFailures.has(runId) || runsById.get(runId)?.status === "failed",
          steps: runSteps.get(runId) ?? [],
        },
      });
    };
    for (const entry of pre) {
      // Steps of a turn you already saw ("Allowed once", "You answered", "Memory updated", the
      // server's restart note) fold with its tool lines (simplify-v04 change 6, Fable decision 3).
      // What happened without you or against you never does (`foldsWithTurn`).
      if (!("step" in entry) && entry.runId !== null && foldsWithTurn(entry.row)) {
        placeFold(entry.runId, entry.at);
        if (foldPlaced.has(entry.runId) && !options.expandedRunIds.has(entry.runId)) continue;
      }
      if ("step" in entry) {
        placeFold(entry.runId, entry.at);
        const expanded = entry.runId === null || options.expandedRunIds.has(entry.runId);
        // A failed step never folds (simplify-v04 change 6, T3's turn folds): it stays under the line.
        const failedOutside = !expanded && entry.step.status === "fail" && entry.runId !== null && foldPlaced.has(entry.runId);
        if (!expanded && !failedOutside) continue;
        if (stepBuffer.length > 0 && stepRunId !== entry.runId) flushSteps();
        if (stepBuffer.length === 0) {
          stepRunId = entry.runId;
          stepAt = entry.at;
        }
        stepBuffer.push(entry.step);
        continue;
      }
      if (entry.bot) placeFold(entry.runId, entry.at);
      flushSteps();
      out.push(entry);
    }
    flushSteps();

    // A run that did work, then ended without a word (QA round 3 RC3-03: Codex ended a turn with an
    // empty reply after an approved command it never reported back): say so, or the chat just stops
    // after "Allowed once". Only a run that completed; a Stop, a failure or a quiet reply say their own.
    const SAYS = new Set(["assistant", "plan", "proposal", "app-request", "handoff", "handoff-answer", "question", "approval", "draft", "secret", "artifact", "error", "chip"]);
    const lastRowOf = new Map<string, number>();
    const spoke = new Set<string>();
    const didWork = new Set<string>();
    out.forEach((entry, index) => {
      if (entry.runId === null) return;
      lastRowOf.set(entry.runId, index);
      if (SAYS.has(entry.row.kind)) spoke.add(entry.runId);
      if (entry.row.kind === "worked" || entry.row.kind === "steps" || entry.row.kind === "outcome") didWork.add(entry.runId);
    });
    const silent = [...didWork].filter((runId) => !spoke.has(runId) && runId !== activeRunId && runsById.get(runId)?.status === "completed");
    for (const runId of silent.sort((a, b) => lastRowOf.get(b)! - lastRowOf.get(a)!)) {
      out.splice(lastRowOf.get(runId)! + 1, 0, {
        bot: false,
        runId,
        at: runsById.get(runId)?.completedAt ?? null,
        row: { kind: "chip", key: `no-reply:${runId}`, icon: "notice", text: NO_REPLY_TEXT, strong: null, detail: null, tone: "default", more: null, tag: "no-reply" },
      });
    }

    placePeerCaptions(out);

    // The single live slot.
    const localSending = (options.localMessages ?? []).some((local) => local.status === "sending" && !echoed.has(local.messageId));
    const pending = pendingRow(chat, items, options, localSending, (runId) => itemsByRun.get(runId) ?? [], stepCounts);
    if (pending !== null) out.push({ bot: false, runId: pending.runId, at: null, row: pending });

    // Headers, spacing and day captions.
    const rows: Array<BotFeedRow> = [];
    let lastSpeaker: { bot: boolean; runId: string | null } | null = null;
    let previousWasBot = false;
    let captionDay: string | null = null;
    let lastEpoch: number | null = null;
    const captionEpochs: Array<number> = [];
    // Whether the turn under way has a row besides its steps (its header's time is then decided: `headerAt`).
    let turnWords = false;
    // The mentions a Bot reply placed now would carry: none after your message, a reply's own after a peer run.
    let mentions: Mentions = null;
    let tail: LayoutTail | null = null;
    // A turn's header shows when its first message or card arrived, so it does not change when
    // the fold appears above it at the end of the run.
    const headerAt = (index: number): string | null => {
      const first = out[index]!;
      for (let next = index; next < out.length; next += 1) {
        const entry = out[next]!;
        if (!entry.bot || entry.runId !== first.runId) break;
        if (entry.row.kind !== "worked" && entry.row.kind !== "steps") return entry.at ?? first.at;
      }
      return first.at;
    };
    for (const [index, entry] of out.entries()) {
      const row = entry.row;
      if (row.kind === "pending") tail = { lastSpeaker, previousWasBot, captionDay, lastEpoch, turnWords, mentions, rowCount: rows.length };
      const centered = row.kind === "chip" || row.kind === "caption" || row.kind === "peers" || row.kind === "pending" || row.kind === "boundary";
      const epoch = epochOf(entry.at);
      if (epoch !== null && !(entry.bot && previousWasBot)) {
        const day = dayKey(epoch, options.timeZone);
        if (day !== captionDay || (lastEpoch !== null && epoch - lastEpoch > TIME_GAP_MS)) {
          captionDay = day;
          rows.push({ kind: "caption", key: `caption:${row.key}`, text: timeCaption(epoch, options) });
          captionEpochs.push(epoch);
          previousWasBot = false;
          lastSpeaker = null;
        }
      }
      if (epoch !== null) lastEpoch = epoch;
      if (entry.bot) {
        const newTurn = lastSpeaker === null || !lastSpeaker.bot || lastSpeaker.runId !== entry.runId;
        const layout: BotRowLayout = {
          header: newTurn ? { at: formatClock(headerAt(index), options.locale, options.timeZone) } : null,
          continues: previousWasBot && !newTurn,
        };
        rows.push({ ...(row as DistributiveOmit<BotRowOf, "header" | "continues">), ...layout } as BotFeedRow);
        const words = row.kind !== "worked" && row.kind !== "steps";
        turnWords = newTurn ? words : turnWords || words;
        lastSpeaker = { bot: true, runId: entry.runId };
        previousWasBot = true;
      } else {
        rows.push(row as BotFeedRow);
        if (!centered) lastSpeaker = { bot: false, runId: entry.runId };
        previousWasBot = false;
      }
      mentions = row.kind === "user" ? null : PEER_RUN.has(row.kind) ? "peer" : row.kind === "assistant" ? (row.mentions ?? null) : mentions;
    }
    tail ??= { lastSpeaker, previousWasBot, captionDay, lastEpoch, turnWords, mentions, rowCount: rows.length };

    if (options.freshArmed === true) rows.push({ kind: "boundary", key: "boundary:next", text: FRESH_BOUNDARY.next, note: FRESH_BOUNDARY.note, next: true });

    // Keep row identity for rows that did not change, so memoized components skip them.
    const nextByKey = new Map<string, BotFeedRow>();
    const stable = rows.map((row) => {
      const previous = previousByKey.get(row.key);
      const value = previous && previous.kind === row.kind && shallowEqual(previous as never, row as never) ? previous : row;
      nextByKey.set(row.key, value);
      return value;
    });
    previousByKey = nextByKey;
    last = { chat, options, rows: stable, items, localSending, indexByKey: null, routineRuns: new Set(routineOfRunId.keys()), stepCounts, captionEpochs, day: dayKey(options.now, options.timeZone), clockReads, tail };
    return stable;
  };

  /**
   * The rows again after a change that only grew the text of replies still being written (a
   * streamed token: the adapter keeps every other item and part of the chat the same object), or
   * null when the change is anything else and the full derive must run. Such a reply's rows
   * depend on its own text and on nothing that text can change elsewhere, so only they and the
   * live slot are made again; every other row is the last derive's own object. Anything this
   * can't vouch for (other options, a settled run, a reply turning into a 👍, a card appearing,
   * the clock reaching a day caption's edge) goes the full way.
   */
  const patchStream = (state: LastDerive, chat: ThreadChatView, options: FeedOptions): ReadonlyArray<BotFeedRow> | null => {
    if (!sameOptions(state.options, options, chat) || !onlyRepliesChanged(state.chat, chat, options)) return null;
    const before = state.chat.items;
    const after = chat.items;
    const grown: Array<number> = [];
    for (let index = 0; index < after.length; index += 1) {
      if (before[index] === after[index]) continue;
      const item = after[index]! as AssistantItem;
      // Finished while its run goes on: its rows as a written reply. Not a plan limit's notice (a
      // chip then), a reply a handoff answers (a card under it), one a later message of yours cut
      // short (`steerCutReplies`), or one with no words (no row at all).
      if (!item.streaming) {
        if (!item.text.trim() || planLimitReply(item.text, { at: item.completedAt ?? item.updatedAt }) !== null || options.handoffs?.answers.get(item.id) !== undefined) return null;
        for (let later = index + 1; later < after.length; later += 1) if (after[later]!.kind === "user") return null;
      }
      // It started at a known time (its rows' time stays), in a run, and isn't a lone 👍 (`foldAcknowledgements` folds those onto your message).
      if (item.kind !== "assistant" || item.startedAt === null || item.runId === null || ACKS.has(item.text.trim()) || ACKS.has((before[index] as AssistantItem).text.trim())) return null;
      // A reply in a settled run reads as its run's end (quiet, a failure, an error's words); one a Codex call merges into is another item.
      if (TERMINAL_RUN.has(chat.runs.find((run) => run.id === item.runId)?.status ?? "completed")) return null;
      if (item.nativeId !== null && options.codexCalls?.has(item.nativeId) === true) return null;
      grown.push(index);
    }
    const items = state.items.slice();
    for (const index of grown) items[index] = after[index]!;
    const day = clockHolds(state, options);
    if (day === null) return null;
    const indexByKey = (state.indexByKey ??= new Map(state.rows.map((row, index) => [row.key, index])));
    const rows = state.rows.slice();
    const changed: Array<BotFeedRow> = [];
    for (const index of grown) {
      const old = before[index] as AssistantItem;
      const item = after[index] as AssistantItem;
      const runId = item.runId!;
      const routineRun = state.routineRuns.has(runId);
      const origin = () => {
        const ledger = options.handoffs;
        if (!ledger) return runOrigin(chat, runId, NO_LEDGER);
        const found = ledger.origin(runId);
        return found === "unknown" && ledger.readable === false ? runOrigin(chat, runId, NO_LEDGER) : found;
      };
      const was = streamingReplyRows(old, routineRun, origin);
      const now = item.streaming ? streamingReplyRows(item, routineRun, origin) : replyRows(item, false, routineRun, origin);
      if (was.length !== now.length) return null;
      const at = was.length === 0 ? -1 : indexByKey.get(was[0]!.key);
      for (const [part, body] of now.entries()) {
        const slot = at === undefined || at < 0 ? undefined : at + part;
        const previous = slot === undefined ? undefined : rows[slot];
        if (previous === undefined || previous.key !== was[part]!.key || body.key !== previous.key || body.kind !== previous.kind || !("continues" in previous)) return null;
        const mentions = "mentions" in previous ? { mentions: previous.mentions } : {};
        const row = { ...body, ...mentions, header: previous.header, continues: previous.continues } as BotFeedRow;
        if (!shallowEqual(previous as never, row as never)) {
          rows[slot!] = row;
          changed.push(row);
        }
      }
    }
    // The live slot reads the newest item's time and kind: made again, never kept.
    const slot = indexByKey.get("pending");
    const pending = pendingRow(chat, items, options, state.localSending, (runId) => items.filter((item) => item.runId === runId), state.stepCounts);
    if ((pending === null) !== (slot === undefined)) return null;
    if (pending !== null && !shallowEqual(rows[slot!] as never, pending as never)) {
      rows[slot!] = pending;
      changed.push(pending);
    }
    for (const row of changed) previousByKey.set(row.key, row);
    const result = changed.length === 0 ? state.rows : rows;
    last = { ...state, chat, options, rows: result, items, indexByKey, day };
    return result;
  };

  /**
   * The same rows after a change to nothing the derive reads (the provider session, the context
   * window, the chat's title; the queue while no message of yours waits to be echoed), or null.
   */
  const keepRows = (state: LastDerive, chat: ThreadChatView, options: FeedOptions): ReadonlyArray<BotFeedRow> | null => {
    if (!sameOptions(state.options, options, chat) || !sameReads(state.chat, chat, options, null)) return null;
    const day = clockHolds(state, options);
    if (day === null) return null;
    last = { ...state, chat, options, day };
    return state.rows;
  };

  /**
   * The rows after a change that only appended a reply, still being written, to the end of a run
   * that has not settled, or null. Its rows go at the end, before the live slot, laid out from
   * where the last derive's layout stood (`LayoutTail`); every other row is the last derive's own.
   * Declined, for the full derive, wherever something else would move with it: a card or pending
   * request placed at the end of its run, a message of yours not echoed yet, an outside event or a
   * chat link in this run's time, a failed latest run's card, a 👍 in the run (it folds onto your
   * message once more follows), a turn whose header still waits for its first words.
   */
  const appendReply = (state: LastDerive, chat: ThreadChatView, options: FeedOptions): ReadonlyArray<BotFeedRow> | null => {
    if (!sameOptions(state.options, options, chat) || !sameReads(state.chat, chat, options, "items")) return null;
    const after = chat.items;
    // Appended, or its first words came to a reply that had no row yet (blank, or what may yet be a quiet token).
    const grown = after.length === state.chat.items.length && after.length > 0 && onlyStreamedTextChanged(state.chat, chat) && state.chat.items.at(-1) !== after.at(-1);
    const before = grown ? state.chat.items.slice(0, -1) : state.chat.items;
    if (after.length !== before.length + 1) return null;
    for (let index = 0; index < before.length; index += 1) if (before[index] !== after[index]) return null;
    const item = after.at(-1)!;
    if (grown) {
      const old = state.chat.items.at(-1) as AssistantItem;
      if (old.text.trim() !== "" && !mayBecomeQuiet(old.text)) return null;
    }
    if (item.kind !== "assistant" || !item.streaming || item.startedAt === null || item.runId === null || ACKS.has(item.text.trim())) return null;
    const runId = item.runId;
    const run = chat.runs.find((candidate) => candidate.id === runId);
    if (run === undefined || TERMINAL_RUN.has(run.status)) return null;
    if (chat.pending.approvals.length > 0 || chat.pending.questions.length > 0) return null;
    const latestRun = chat.runs.reduce<(typeof chat.runs)[number] | null>((latest, candidate) => (latest === null || candidate.ordinal >= latest.ordinal ? candidate : latest), null);
    if (latestRun?.status === "failed") return null;
    // The run's first item's time, and no 👍 of its (scanned back over the run's items, which come last).
    let runStart = epochOf(item.startedAt)!;
    for (let index = before.length - 1; index >= 0; index -= 1) {
      const other = before[index]!;
      if (other.runId !== runId) {
        if (other.runId !== null || other.kind === "user") break;
        continue;
      }
      if (other.kind === "assistant" && ACKS.has(other.text.trim())) return null;
      // An entry with no time is never where an event goes (events are placed by entries' times).
      const at = epochOf(other.startedAt ?? other.updatedAt);
      if (at !== null) runStart = Math.min(runStart, at);
    }
    const older = (at: string) => {
      const epoch = epochOf(at);
      return epoch !== null && epoch < runStart;
    };
    if (!(options.events ?? []).every((event) => older(event.at)) || !(options.chatLinks ?? []).every((link) => older(link.at))) return null;
    if ((options.localMessages ?? []).length > 0) {
      const echoed = new Set(chat.queue.messages.map((queued) => queued.messageId));
      for (const other of after) if (other.kind === "user") echoed.add(other.messageId);
      if (!(options.localMessages ?? []).every((local) => echoed.has(local.messageId))) return null;
    }
    const layout = state.tail;
    if (layout.mentions === "peer") return null;
    const continuing = layout.lastSpeaker !== null && layout.lastSpeaker.bot && layout.lastSpeaker.runId === runId;
    if (continuing && !layout.turnWords) return null;
    const day = clockHolds(state, options);
    if (day === null) return null;
    const origin = () => {
      const ledger = options.handoffs;
      if (!ledger) return runOrigin(chat, runId, NO_LEDGER);
      const found = ledger.origin(runId);
      return found === "unknown" && ledger.readable === false ? runOrigin(chat, runId, NO_LEDGER) : found;
    };
    const bodies = streamingReplyRows(item, state.routineRuns.has(runId), origin);
    const items = [...(grown ? state.items.slice(0, -1) : state.items), item];
    const placed: Array<BotFeedRow> = [];
    const captionEpochs = state.captionEpochs.slice();
    let { lastSpeaker, previousWasBot, captionDay, lastEpoch, turnWords } = layout;
    const epoch = epochOf(item.startedAt);
    for (const body of bodies) {
      if (epoch !== null && !previousWasBot) {
        const at = dayKey(epoch, options.timeZone);
        if (at !== captionDay || (lastEpoch !== null && epoch - lastEpoch > TIME_GAP_MS)) {
          captionDay = at;
          placed.push({ kind: "caption", key: `caption:${body.key}`, text: timeCaption(epoch, options) });
          captionEpochs.push(epoch);
          previousWasBot = false;
          lastSpeaker = null;
        }
      }
      if (epoch !== null) lastEpoch = epoch;
      const newTurn = lastSpeaker === null || !lastSpeaker.bot || lastSpeaker.runId !== runId;
      const mentions = layout.mentions === null ? {} : { mentions: layout.mentions };
      placed.push({ ...body, ...(body.kind === "assistant" ? mentions : {}), header: newTurn ? { at: formatClock(item.startedAt, options.locale, options.timeZone) } : null, continues: previousWasBot && !newTurn } as BotFeedRow);
      turnWords = newTurn ? body.kind !== "worked" && body.kind !== "steps" : turnWords || (body.kind !== "worked" && body.kind !== "steps");
      lastSpeaker = { bot: true, runId };
      previousWasBot = true;
    }
    // After the tail only the live slot and the armed boundary (`derive` captures the tail at the slot).
    const rest = state.rows.slice(layout.rowCount);
    const oldPending = rest[0]?.kind === "pending" ? rest[0] : null;
    const boundary = rest.at(-1)?.kind === "boundary" ? rest.at(-1)! : null;
    const pending = pendingRow(chat, items, options, state.localSending, (id) => items.filter((other) => other.runId === id), state.stepCounts);
    const live = pending === null ? null : oldPending !== null && shallowEqual(oldPending as never, pending as never) ? oldPending : pending;
    const rows = [...state.rows.slice(0, layout.rowCount), ...placed, ...(live === null ? [] : [live]), ...(boundary === null ? [] : [boundary])];
    for (const row of placed) previousByKey.set(row.key, row);
    if (live !== null) previousByKey.set(live.key, live);
    if (oldPending !== null && live === null) previousByKey.delete(oldPending.key);
    last = {
      ...state,
      chat,
      options,
      rows,
      items,
      indexByKey: null,
      captionEpochs,
      day,
      tail: { lastSpeaker, previousWasBot, captionDay, lastEpoch, turnWords, mentions: layout.mentions, rowCount: layout.rowCount + placed.length },
    };
    return rows;
  };

  return (chat: ThreadChatView, options: FeedOptions): ReadonlyArray<BotFeedRow> => {
    const kept = last === null ? null : keepRows(last, chat, options);
    const patched = kept ?? (last === null ? null : patchStream(last, chat, options));
    const appended = patched ?? (last === null ? null : appendReply(last, chat, options));
    observe.onDerive?.(kept !== null ? "kept" : patched !== null ? "stream" : appended !== null ? "append" : "full");
    return appended ?? derive(chat, options);
  };
}

/**
 * The day `options.now` falls on when the clock moving from the last derive's to it changes no
 * text the derive read off the clock (day captions while today and their "this week" stay, a plan
 * limit's reset), else null.
 */
function clockHolds(state: Pick<LastDerive, "options" | "day" | "captionEpochs" | "clockReads">, options: FeedOptions): string | null {
  if (options.now === state.options.now) return state.day;
  if (options.now < state.options.now) return null;
  const day = dayKey(options.now, options.timeZone);
  for (const epoch of state.captionEpochs) if (!dayCaptionHolds(epoch, state.options.now, options.now, state.day, day)) return null;
  for (const read of state.clockReads) if (read.read(options.now) !== read.value) return null;
  return day;
}

/** The single live slot ("Comparing offsite venues 12s"), or null when nothing is under way. */
function pendingRow(
  chat: ThreadChatView,
  items: ReadonlyArray<ChatItem>,
  options: FeedOptions,
  localSending: boolean,
  runItems: (runId: string) => ReadonlyArray<ChatItem>,
  stepCounts: ReadonlyMap<string, number>,
): Extract<BotFeedRow, { kind: "pending" }> | null {
  if (!chat.activity.working && !localSending) return null;
  const status = chat.activity.working ? derivePendingStatus(chat) : { label: WORKING, since: null };
  if (status === null) return null;
  const runId = chat.activity.activeRunId ?? chat.activity.interruptibleRunId;
  return {
    kind: "pending",
    key: "pending",
    label: status.label,
    startedAt: status.since,
    waitedMs: runId === null ? 0 : waitingMs(runItems(runId)),
    runId,
    expanded: runId !== null && options.expandedRunIds.has(runId),
    stepCount: runId === null ? 0 : (stepCounts.get(runId) ?? 0),
    progress: todoProgress(items, runId),
  };
}

/**
 * A reply's words and the cards written into it, in order (header and layout come later). The
 * cards a Bot writes as fenced blocks (routine proposals, app requests, handoffs) come out of the
 * text where they were written (an unclosed one is hidden while it streams), read by the one
 * function the launcher's worker reads handoffs with (chat/fenced.ts `replyBlocks`). The first
 * text part keeps the reply's own key. A routine's reply never shows a closing token (nor its
 * start while it streams).
 */
function replyRows(item: AssistantItem, streaming: boolean, routineRun: boolean, origin: () => RunOrigin): Array<DistributiveOmit<BotRowOf, "header" | "continues">> {
  const runId = item.runId;
  const shown = !routineRun ? item.text : streaming ? withoutClosingQuietStart(item.text) : withoutClosingToken(item.text);
  const split = replyBlocks(shown, { streaming });
  const at = item.startedAt ?? item.updatedAt;
  if (!split.parts.some((part) => part.kind !== "text")) {
    return [{ kind: "assistant", key: `assistant:${item.id}`, itemId: item.id, messageId: item.messageId, runId, text: split.text, streaming, attachments: item.attachments, at }];
  }
  const rows: Array<DistributiveOmit<BotRowOf, "header" | "continues">> = [];
  let texts = 0;
  for (const part of split.parts) {
    // Indexes count per kind across the reply, in the order written: each card keeps its identity as
    // text streams in, and a handoff's is the launcher's `handoff:<itemId>:<index>`.
    if (part.kind === "handoff") {
      rows.push({ kind: "handoff", key: `handoff:${item.id}:${part.index}`, itemId: item.id, runId, index: part.index, json: part.json, nested: part.nested });
      continue;
    }
    if (part.kind === "app") {
      rows.push({ kind: "app-request", key: `app:${item.id}:${part.index}`, itemId: item.id, runId, index: part.index, json: part.json, refused: cardRefusal("app-request", origin()) });
      continue;
    }
    if (part.kind === "proposal") {
      rows.push({ kind: "proposal", key: `proposal:${item.id}:${part.index}`, itemId: item.id, runId, index: part.index, json: part.json, refused: cardRefusal("proposal", origin()) });
      continue;
    }
    const key = texts === 0 ? `assistant:${item.id}` : `assistant:${item.id}:${texts}`;
    texts += 1;
    // Attachments go with the reply's first text (cards carry none).
    rows.push({ kind: "assistant", key, itemId: item.id, messageId: item.messageId, runId, text: part.text, streaming, attachments: texts === 1 ? item.attachments : [], at });
  }
  return rows;
}

/**
 * The rows a reply still being written makes in a run that has not settled (the full derive's
 * "assistant" case when `streaming`): none while it is blank or may yet turn out quiet, else
 * `replyRows`. A settled run's reply can be quiet, a failure or an error's words; this one can't.
 */
function streamingReplyRows(item: AssistantItem, routineRun: boolean, origin: () => RunOrigin): Array<DistributiveOmit<BotRowOf, "header" | "continues">> {
  if (!item.text.trim() || mayBecomeQuiet(item.text)) return [];
  return replyRows(item, true, routineRun, origin);
}

const PEER_RUN: ReadonlySet<BotFeedRow["kind"]> = new Set(["peer", "handoff", "handoff-answer"]);

/**
 * Before each run of messages from other Bots (consecutive peer, handoff and handoff-answer rows
 * with at least one peer), a "Messages from …" caption naming the peers in order of first
 * appearance; it sits right above the run's first peer bubble (never between the Bot's words and
 * its own handoff card). The Bot's replies after the run, up to your next message, get those
 * names as `mentions` (DESIGN §7). The handoff rows themselves stay as they are.
 */
function placePeerCaptions(out: Array<{ readonly bot: boolean; readonly runId: string | null; readonly at: string | null; readonly row: BotFeedRow | DistributiveOmit<BotRowOf, "header" | "continues"> }>): void {
  for (let start = 0; start < out.length; start += 1) {
    if (!PEER_RUN.has(out[start]!.row.kind)) continue;
    let end = start;
    let firstPeer = -1;
    const senders: Array<PeerSender> = [];
    for (; end < out.length && PEER_RUN.has(out[end]!.row.kind); end += 1) {
      const row = out[end]!.row;
      if (row.kind !== "peer") continue;
      if (firstPeer < 0) firstPeer = end;
      if (!senders.some((sender) => sender.id === row.from)) senders.push({ id: row.from, name: row.fromName });
    }
    if (firstPeer < 0) {
      start = end - 1;
      continue;
    }
    const peer = out[firstPeer]!;
    out.splice(firstPeer, 0, { bot: false, runId: null, at: peer.at, row: { kind: "peers", key: `peers:${peer.row.key}`, senders } });
    end += 1;
    for (let next = end; next < out.length; next += 1) {
      const entry = out[next]!;
      if (entry.row.kind === "user" || PEER_RUN.has(entry.row.kind)) break;
      if (entry.row.kind === "assistant") out[next] = { ...entry, row: { ...entry.row, mentions: senders } };
    }
    start = end - 1;
  }
}

const ACKS: ReadonlySet<string> = new Set(ACK_EMOJI);

/**
 * A Bot's lone 👍 (✅, 👀) that is its turn's first output after the owner's message is the
 * acknowledge rule's one-emoji form (bots/persona.ts, DESIGN §6): it becomes `reaction` on that
 * message instead of a bubble. Anywhere else (after a tool call, after words, with words of its
 * own, after someone else's message) it stays a message. Thinking isn't output. While it streams
 * with nothing after it, it shows nowhere: more words may follow, and a pill that turned into a
 * bubble would jump.
 */
function foldAcknowledgements(pre: Array<Pre>, items: ReadonlyArray<ChatItem>): void {
  // By id, made only for an entry that doesn't carry its item.
  let byId: Map<string, ChatItem> | null = null;
  const itemOf = (id: string) => (byId ??= new Map(items.map((item) => [item.id, item]))).get(id);
  for (let index = 0; index < pre.length; index += 1) {
    const owner = pre[index]!;
    if ("step" in owner || owner.row.kind !== "user" || owner.row.sender !== null || owner.row.local !== null || owner.row.placeholder === true || owner.runId === null) continue;
    const runId = owner.runId;
    let next = index + 1;
    for (; next < pre.length; next += 1) {
      const entry = pre[next]!;
      if (!("step" in entry) && entry.row.kind === "user") break;
      if (entry.runId !== runId) continue;
      if ("step" in entry && (entry.reasoning ?? itemOf(entry.step.itemId)?.kind === "reasoning")) continue;
      break;
    }
    const first = pre[next];
    if (first === undefined || "step" in first || first.runId !== runId || first.row.kind !== "assistant") continue;
    const found = first.bot && first.item?.id === first.row.itemId ? first.item : itemOf(first.row.itemId);
    if (found === undefined || found.kind !== "assistant" || first.row.key !== `assistant:${found.id}`) continue;
    const emoji = found.text.trim();
    if (!ACKS.has(emoji)) continue;
    pre.splice(next, 1);
    if (first.row.streaming && !items.slice(items.indexOf(found) + 1).some((other) => other.runId === runId)) continue;
    const row = owner.row;
    pre[index] = { bot: false, runId, at: owner.at, row: { ...row, reaction: { emoji: emoji as AckEmoji, by: found.id, at: found.startedAt ?? found.updatedAt } } };
  }
}

const capitalize = (text: string) => (text ? text[0]!.toUpperCase() + text.slice(1) : text);

/** The confirm's summary from its linked call's input (`preview_confirm {token, summary}`), or null. */
function computerConfirmOfLink(link: ApprovalToolLink | null): string | null {
  const tool = link?.tool ?? null;
  return tool?.kind === "tool" && tool.input.kind === "object" ? computerConfirmSummary(tool.input.value) : null;
}

/** What a resolved approval was about, for its outcome line: the app's action, "Run …", "Edit MEMORY.md". */
function approvalOutcomeDetail(connector: ReturnType<typeof connectorTool>, link: ApprovalToolLink | null, prompt: string | null, approval?: { readonly requestKind: string; readonly appName: string | null; readonly nativeId: string | null }): string | null {
  if (connector) return capitalize(connectorActionLabel(connector, "present"));
  const tool = link?.tool ?? null;
  // The computer's confirm: "Allowed once · Open shop.example?", never its prompt or token.
  if (isComputerConfirmApproval({ requestKind: approval?.requestKind ?? "", prompt, appName: approval?.appName ?? null, nativeId: approval?.nativeId ?? null }, tool?.kind === "tool" ? { toolName: tool.toolName, sourceKey: tool.toolSource?.key ?? null } : null)) {
    return computerConfirmOfLink(link);
  }
  if (tool?.kind === "file_change") {
    const first = tool.paths[0] ?? tool.fileName;
    return `Edit ${baseName(first)}${tool.paths.length > 1 ? ` +${tool.paths.length - 1}` : ""}`;
  }
  const found = approvalDetail({ prompt }, link);
  // Credentials masked, as the card showed it (research 29 #11).
  const shown = found ? { ...found, text: shownApprovalTarget(found.text).text } : null;
  return shown ? (shown.isCommand ? `Run ${shown.text}` : shown.text) : null;
}

/** "Edited notes.md" (+N more) for an edit a session grant allowed: its files as the grant checked them, else the call's. */
function editedDetail(files: ReadonlyArray<string>, link: ApprovalToolLink | null): string {
  const tool = link?.tool ?? null;
  const names = files.length > 0 ? files : tool?.kind === "file_change" ? (tool.paths.length > 0 ? tool.paths : [tool.fileName]) : [];
  if (names.length === 0) return "Edited a file";
  return `Edited ${baseName(names[0]!)}${names.length > 1 ? ` +${names.length - 1}` : ""}`;
}

/** Whether a tool call went through: completed without a failed output (true), ended otherwise (false), or still runs (null). */
/** The body an owner's edit sent (any edited field but a subject), or null. */
function editedBody(edit: Readonly<Record<string, string>> | undefined): string | null {
  if (edit === undefined) return null;
  const key = Object.keys(edit).find((name) => name !== "subject" && name !== "title");
  return key === undefined ? null : edit[key]!;
}

function callSucceeded(tool: Extract<ChatItem, { readonly kind: "tool" }>): boolean | null {
  if (tool.outputFailed || ["failed", "cancelled", "interrupted"].includes(tool.status)) return false;
  return tool.status === "completed" ? true : null;
}
