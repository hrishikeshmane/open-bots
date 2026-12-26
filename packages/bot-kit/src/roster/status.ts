/**
 * What a roster row says about its Bot (mockup sidebar and phone home): one of five states, a
 * status word for phones and pins, and a one-line status: the pending request, else a short
 * summary of the latest message. Pure, from the home thread's summary (the adapter's
 * `ThreadSummary` fits `RosterThread`), so it needs no thread detail and every surface agrees.
 */
import { isConnectorTool } from "@open-bots/t3-adapter/policy";
import type { AttentionInput, ThreadPendingPreview } from "@open-bots/t3-adapter/types";

import { INTRO_TITLE, introAttemptOf, isIntroMessage } from "../bots/intro.ts";
import { webCallLabel } from "../chat/approvals.ts";
import { classifyConnectorTool, connectorTool } from "../chat/connectors.ts";
import { isComputerConfirm } from "../chat/computer.ts";
import { splitFileTrailers } from "../files/index.ts";
import { explainRunFailure, type RunBlocker } from "../readiness/runFailure.ts";
import { displayRecipient, presentOutboundDraft } from "../chat/drafts.ts";
import { dayKey, epochOf, previousDayKey } from "../chat/format.ts";
import { replyBlocks } from "../chat/fenced.ts";
import { withoutQuote } from "../chat/messageActions.ts";
import { failureAction, failureWords, GATE_STOP_CODE, GATE_STOP_TITLE, modelUnavailable, providerErrorReply, type FailureAction } from "../chat/providerErrors.ts";
import { planLimitLabel, replyMarker } from "../routines/outcome.ts";
import { deriveAttention, type Attention } from "./attention.ts";

import { appLocale } from "../locale/index.ts";
/** A computer confirm (preview_confirm) on the sidebar and in pushes: never its summary or token. */
const BROWSER_ASK = "Wants to use the browser";

/**
 * The roster's five states, in triage order (research 02 §S4: needs attention > unread > working):
 *   needs-you  a pending approval, question or secret (amber)
 *   error      the last run failed and nobody has looked yet
 *   unread     something finished since the last visit (strong dot)
 *   working    a run is preparing, running or draining background work (green)
 *   idle       nothing going on
 */
export type RosterStatus = "needs-you" | "error" | "unread" | "working" | "idle";

/** Lower sorts first wherever "what needs me" ordering applies (palette, counts). */
export const ROSTER_STATUS_PRIORITY: Readonly<Record<RosterStatus, number>> = {
  "needs-you": 0,
  error: 1,
  unread: 2,
  working: 3,
  idle: 4,
};

/**
 * The home-thread facts a row needs: an adapter `ThreadSummary` plus its newest message. T3's
 * shell rows carry no message text, so `lastMessage` comes from `t3.thread.previewsAtom`:
 * undefined while unknown (loading, or not fetched), null when the thread has none.
 */
export interface RosterThread extends AttentionInput {
  readonly id: string;
  /** The thread's provider instance (T3's shell row), for failures a readiness blocker explains. */
  readonly model?: { readonly instanceId: string } | null;
  readonly updatedAt: string;
  readonly createdAt?: string | null;
  readonly latestRunStartedAt?: string | null;
  readonly latestUserMessageAt?: string | null;
  readonly activeRunId?: string | null;
  readonly lastMessage?: {
    /** Its T3 id: the creation intro is recognized by its fixed one (bots/intro.ts introIds). */
    readonly messageId?: string;
    readonly role: string;
    readonly text: string;
    /** Written by the person; user-role messages from routines and wakes are not. Default: role "user". */
    readonly fromUser?: boolean;
    /** OpenBots' own words in the Bot's place (OpenBot's first run, a new Bot's hello): it hands nothing back. */
    readonly scripted?: boolean;
  } | null | undefined;
  /**
   * What the pending request is about, read from the thread (`fetchPreview` with the request's
   * id): the shell names only its kind. Used only while it names the shell's pending request.
   */
  readonly pendingDetail?: ThreadPendingPreview | null;
}

export function rosterStatus(attention: Attention): RosterStatus {
  switch (attention.state) {
    case "waiting":
      return "needs-you";
    case "thinking":
    case "working":
      return "working";
    case "failed":
      // Red only until someone looks; the status line keeps saying it failed.
      return attention.unread ? "error" : "idle";
    case "done":
      return "unread";
    default:
      return "idle";
  }
}

/**
 * What a pending request is about, in the words of its chat card, or null when the detail says
 * nothing more than the kind. The connector rule is the chat's and the approval gate's (policy
 * `connectorTool`): an outbound connector call is the draft card ("Wants to send an email to
 * Lilet Park", "Wants to post in #team-ops"), another app call names the app ("Wants to use
 * Notes"); a command or file change says so.
 */
function pendingDetailLabel(detail: ThreadPendingPreview): string | null {
  const web = webCallLabel(detail.web);
  if (web !== null) return web;
  const tool = detail.tool;
  // Several of one ask wait together as one batch card in the chat ("Send 2 emails?"): the line counts them, never names one.
  const alike = detail.alike ?? 1;
  if (tool?.kind === "tool") {
    const source = tool.toolSource?.key ?? null;
    if (isComputerConfirm(tool.toolName, source)) return BROWSER_ASK;
    const connector = connectorTool(tool.toolName, source);
    if (connector !== null) {
      const draft = classifyConnectorTool(connector) === "outbound" ? presentOutboundDraft(tool.toolName, tool.input, source) : null;
      if (draft?.kind === "email") return alike > 1 ? `Wants to send ${alike} emails` : draft.to ? `Wants to send an email to ${displayRecipient(draft.to)}` : "Wants to send an email";
      if (draft?.kind === "message") return alike > 1 ? `Wants to post ${alike} messages` : draft.to ? `Wants to post in ${draft.to}` : "Wants to post a message";
      if (draft !== null) return `Wants to send via ${connector.app.label}`;
      return `Wants to use ${connector.app.label}`;
    }
    if (isConnectorTool(tool.toolName, source)) return "Wants to use an app";
    if (detail.requestKind === "mcp-elicitation" && detail.appName === "computer") return BROWSER_ASK;
    if (detail.requestKind === "mcp-elicitation" && detail.appName) return `Wants to use ${detail.appName}`;
    return "Wants to use a tool";
  }
  if (tool?.kind === "command") return "Wants to run a command";
  if (tool?.kind === "file_change") return alike > 1 ? `Wants to edit ${alike} files` : "Wants to edit files";
  if (detail.requestKind === "mcp-elicitation" && detail.appName === "computer") return BROWSER_ASK;
  if (detail.requestKind === "mcp-elicitation") return detail.appName ? `Wants to use ${detail.appName}` : "Wants to use an app";
  return null;
}

/**
 * The pending request as a status line: what it is about when the thread was read (`detail`),
 * else by T3 request kind. The shell carries only the kind (`pendingRuntimeRequest.kind`), and
 * T3 files every tool call under `command`, app and MCP tools included (QA-005), so that kind
 * alone stays neutral. Secrets arrive as `user_input` too (T3 stands one in for the shell).
 */
export function pendingRequestLabel(kind: string | null | undefined, detail?: ThreadPendingPreview | null): string {
  const about = detail ? pendingDetailLabel(detail) : null;
  if (about !== null) return about;
  switch (kind) {
    case "command":
      return "Needs your approval";
    case "file-change":
      return "Wants to edit files";
    case "file-read":
      return "Wants to read a file";
    case "permission":
      return "Needs your permission";
    case "mcp-elicitation":
      return "Wants to use an app";
    case "dynamic_tool_call":
      return "Wants to use a tool";
    case "user_input":
      return "Has a question";
    case "auth_refresh":
      return "Needs you to sign in again";
    default:
      return "Needs your approval";
  }
}

/** The phone row's and pin's status word (mockup `.st-word`), or null when the row shows time and dot. */
export function statusWord(status: RosterStatus, pendingKind: string | null | undefined): string | null {
  switch (status) {
    case "needs-you":
      return pendingKind === "user_input" ? "Question" : pendingKind === "auth_refresh" ? "Sign-in" : "Approval";
    case "working":
      return "Working";
    case "error":
      return "Failed";
    default:
      return null;
  }
}

/**
 * Markdown → one plain line for a preview: links keep their text, images their alt text,
 * headings, list markers, quotes, emphasis, code ticks and tags go, whitespace collapses. The
 * first non-empty line, cut to `max` characters with an ellipsis.
 */
export function summarizeMessage(markdown: string, max = 120): string {
  // Linear on any input (review of v0.3 polish: `[`×200k took 45 s): a tag or link scan stops at the
  // next opener, so no start rescans the rest of the line.
  const lines = markdown
    .replace(/```[^\n]*\n?/g, "")
    .replace(/<[^<>\n]+>/g, "")
    .replace(/!?\[([^[\]\n]*)\]\([^()\n]*\)/g, "$1")
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^[ \t]*(?:>[ \t]*)+/, "")
        .replace(/^[ \t]*(?:#{1,6}|[-*+]|\d+[.)])[ \t]+/, "")
        .replace(/^[ \t]*\[[ xX]\][ \t]+/, "")
        .replace(/`+|\*\*|__|~~/g, "")
        .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?![\w*])/g, "$1$2")
        .replace(/\s+/g, " ")
        .trim(),
    );
  const line = lines.find((candidate) => candidate !== "" && !/^[-*_=|: ]+$/.test(candidate)) ?? "";
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** What a card a Bot wrote as a fenced block says in one line, when its reply has no words of its own. */
const CARD_PREVIEW: Readonly<Record<"handoff" | "app" | "proposal", string>> = { handoff: "Handed off a task", app: "Asked for an app", proposal: "Proposed a routine" };

/**
 * A message as the chat reads it, for a one-line preview (CP-09): a Bot's reply without its card
 * blocks (handoffs, app requests, routine proposals: the feed's `replyBlocks`), its words if it has
 * any, else what its first card is; your message without its `[file] inbox/…` lines, else the
 * files' names, as the chat's file cards show them.
 */
function previewText(text: string, fromUser: boolean): string {
  if (fromUser) {
    const split = splitFileTrailers(text);
    return split.text.trim() !== "" || split.files.length === 0 ? split.text : split.files.map((file) => file.name).join(", ");
  }
  const blocks = replyBlocks(text, { streaming: false });
  const words = blocks.parts.flatMap((part) => (part.kind === "text" ? [part.text] : [])).join("\n\n");
  if (words.trim() !== "") return words;
  const card = blocks.parts.find((part) => part.kind !== "text");
  return card === undefined ? text : CARD_PREVIEW[card.kind as keyof typeof CARD_PREVIEW];
}

/**
 * What a failed chat's card asks for (chat `failureAction`), read from its shell row the way the
 * card reads its error item: by T3's class and code when the server sent them (an `api_error_401`
 * is a sign-in whatever it says; a `transport_error` is the network's), with T3's message and
 * Claude's error reply as the words, the only thing to go by when no class or code came. The
 * sidebar's line and Tasks both decide by it.
 */
export function threadFailureAction(thread: RosterThread): FailureAction | null {
  const errorReply = thread.lastMessage && thread.lastMessage.role !== "user" && providerErrorReply(thread.lastMessage.text) ? thread.lastMessage.text : null;
  return failureAction({ failureClass: thread.lastErrorClass ?? "unknown", code: thread.lastErrorCode ?? null, message: thread.lastError ?? null, retryable: null, words: errorReply });
}

/** The row's one-line status (mockup `.prev`): what needs you, what failed, else the latest message. */
export function statusLine(
  thread: RosterThread | null,
  attention: Attention = deriveAttention(thread),
  /** What stops Bot sessions now (readiness `botRunBlocker`) and the bots instance (QA-045). */
  blocked: { readonly blocker: RunBlocker | null; readonly botsInstanceId: string } | null = null,
  /** Who the thread's provider signs in with (chat `signInName`: "Amazon Bedrock", "Claude"…), for a signed-out error. */
  signInTo: string | null = null,
): string {
  if (thread === null) return "No chat yet";
  if (thread.pendingRuntimeRequest) {
    const detail = thread.pendingDetail?.requestId === thread.pendingRuntimeRequest.id ? thread.pendingDetail : null;
    return pendingRequestLabel(thread.pendingRuntimeRequest.kind, detail);
  }
  if (thread.status === "failed") {
    // While a blocker stands, the failure is the blocker, whatever T3 reported for the start.
    const cause = blocked
      ? explainRunFailure({ instanceId: thread.model?.instanceId ?? null, message: thread.lastError ?? null, at: thread.latestRunCompletedAt ?? null }, blocked.blocker, blocked.botsInstanceId)
      : null;
    if (cause) return cause.alone ?? cause.message;
    if (thread.lastErrorCode === GATE_STOP_CODE) return GATE_STOP_TITLE;
    // A model this account can't use, as the chat's card says it (fresh-install QA FI-12): T3's
    // error is the generic "Claude gave up…", the reason is in Claude's API-error reply.
    const errorReply = thread.lastMessage && thread.lastMessage.role !== "user" && providerErrorReply(thread.lastMessage.text) ? thread.lastMessage.text : null;
    if (modelUnavailable(thread.lastError, errorReply)) return "Model not available";
    // Anything else in the chat card's plain words (chat providerErrors `failureWords`), never the
    // provider's or the server's own ("Fake agent: scripted failure", "check the server logs", or
    // `claude auth login` whatever the Bots sign in with): QA Q-08. A sign-in names who to sign in to.
    const action = threadFailureAction(thread);
    if (action === null) return "Couldn't reply";
    const says = failureWords(action, { provider: signInTo ?? "your provider", resetsAt: null, retries: "", stillRetrying: false });
    return action === "sign-in" ? says.message : says.title;
  }
  // While it works the line comes from the shell: a message fetched earlier would be stale.
  if (attention.state === "working" || attention.state === "thinking") return attention.label;
  const message = thread.lastMessage;
  const text = message ? summarizeMessage(previewText(message.text, message.fromUser ?? message.role === "user")) : "";
  // Not known yet: an empty line beats a wrong "No messages yet".
  if (message === undefined) return "";
  if (message === null || text === "") return "No messages yet";
  // The creation intro open-bots sent (bots/intro.ts) is never "You: …". Only that message, by its
  // fixed ids (a restarted intro has its own): the owner typing the marker, or another agent's message, reads as it is.
  if (message.role === "user" && introAttemptOf(thread.id, message.messageId) !== null && isIntroMessage(message.text)) return INTRO_TITLE;
  // A quote-reply previews as what you wrote, not the quote above it.
  if (message.fromUser ?? message.role === "user") return `You: ${summarizeMessage(previewText(withoutQuote(message.text), true))}`;
  // The Bot's reply markers (routines/outcome): a limit notice is never the Bot's words, a quiet
  // reply reads as what it means, and a failure says so.
  const marker = replyMarker(message.text);
  if (marker?.kind === "limit") return planLimitLabel(marker);
  if (marker?.kind === "quiet") return marker.note ? `Nothing new · ${summarizeMessage(marker.note, 90)}` : "Nothing new";
  if (marker?.kind === "failure") return marker.reason ? `Failed: ${summarizeMessage(marker.reason, 90)}` : "A routine failed";
  return text;
}

/**
 * Latest activity of the home thread (epoch ms), for recency order and the row's time: the newest
 * of its latest run's start and completion, its newest user-role message and the request it asks
 * now. Never `updatedAt`: T3 also bumps that for things nobody sees (it reaps an idle agent 30
 * minutes after a run), which moved idle Bots to the top half an hour later (QA-031). A thread
 * with none of these yet counts from when it was made.
 */
export function activityAt(thread: RosterThread | null): number | null {
  if (thread === null) return null;
  const times = [thread.latestRunCompletedAt, thread.latestRunStartedAt, thread.latestUserMessageAt, thread.pendingRuntimeRequest?.createdAt]
    .map(epochOf)
    .filter((time): time is number => time !== null);
  if (times.length > 0) return Math.max(...times);
  return epochOf(thread.createdAt) ?? epochOf(thread.updatedAt);
}

/**
 * True while the Bot is working on a run T3 can interrupt (Stop all, the row's Stop): the row is
 * working and the shell names the active run (a queued-only row has none). A run that waits on
 * the user (a pending approval, question or secret) is not "running": stopping it would drop the
 * request unanswered, so that stays a choice in its chat.
 */
export function isStoppable(thread: RosterThread | null, attention: Attention = deriveAttention(thread)): boolean {
  if (thread === null || !thread.activeRunId) return false;
  return attention.state === "working" || attention.state === "thinking";
}

/**
 * The `visitedAt` to send when marking a thread read: the shell row's own newest timestamp
 * (`updatedAt`, or `latestRunCompletedAt` when later), as T3's web client does, so a client
 * clock behind the server's never leaves a finished run unread. Null without timestamps.
 */
export function visitWatermark(thread: Pick<RosterThread, "updatedAt" | "latestRunCompletedAt"> | null | undefined): string | null {
  if (!thread) return null;
  const candidates = [thread.updatedAt, thread.latestRunCompletedAt].filter((value): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)));
  if (candidates.length === 0) return null;
  return candidates.reduce((latest, value) => (Date.parse(value) > Date.parse(latest) ? value : latest));
}

/**
 * The phone row's time (mockup `.meta time`): "7:42 AM" today, "Yesterday", a short weekday
 * within the week ("Tue"), else "Oct 12" (or "Oct 12, 2025" in another year).
 */
export function rowTime(epoch: number | null, now: number, locale?: string, timeZone?: string): string | null {
  if (epoch === null || !Number.isFinite(epoch)) return null;
  const day = dayKey(epoch, timeZone);
  if (day === dayKey(now, timeZone)) return timeFormat("clock", locale, timeZone, { hour: "numeric", minute: "2-digit" }).format(epoch);
  // The day before by the calendar: after a 23-hour day (DST starts) 24 hours back is two days back.
  if (day === previousDayKey(dayKey(now, timeZone))) return "Yesterday";
  if (epoch < now && now - epoch < 6 * 86_400_000) return timeFormat("weekday", locale, timeZone, { weekday: "short" }).format(epoch);
  if (day.slice(0, 4) === dayKey(now, timeZone).slice(0, 4)) return timeFormat("day", locale, timeZone, { month: "short", day: "numeric" }).format(epoch);
  return timeFormat("day-year", locale, timeZone, { month: "short", day: "numeric", year: "numeric" }).format(epoch);
}

const timeFormats = new Map<string, Intl.DateTimeFormat>();
function timeFormat(kind: string, locale: string | undefined, timeZone: string | undefined, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${kind}|${locale ?? ""}|${timeZone ?? ""}`;
  let format = timeFormats.get(key);
  if (format === undefined) {
    format = new Intl.DateTimeFormat(locale ?? appLocale(), { ...options, ...(timeZone ? { timeZone } : {}) });
    timeFormats.set(key, format);
  }
  return format;
}
