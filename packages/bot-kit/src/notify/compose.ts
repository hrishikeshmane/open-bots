/**
 * What a push says. A push leaves the machine (ntfy.sh is a public server), so it carries only:
 * the Bot's name, the event, and in "summary" mode a short detail from a FIXED vocabulary (the
 * kind of request, a connector app's label, a routine's title, a failure's category, when a plan
 * limit resets, a count). Never message text, email contents, tool arguments, commands, file
 * names, recipients, error or failure texts, or secrets.
 *
 *   needsYouDetail(kind, preview)          "Wants to send an email", "Wants to send 2 emails" (no recipient, no subject)
 *   classifyRun(chat, runId)               what a finished or failed run is, from its outcome
 *   failureCategory(reason, failureClass)  "an app needs reconnecting" (never the reason itself)
 *   composePush(items, { privacy, … })     one ntfy message for a batch (one Bot or several)
 */
import { isConnectorTool } from "@open-bots/t3-adapter/policy";
import type { ThreadChatView, ThreadPendingPreview } from "@open-bots/t3-adapter/types";

import { chatPathSegment } from "../bots/chats.ts";
import { slugSegmentOf } from "../domain/slug.ts";
import { stripHiddenChars } from "../bots/hidden.ts";
import { webCallLabel } from "../chat/approvals.ts";
import { classifyConnectorTool, connectorTool } from "../chat/connectors.ts";
import { isComputerConfirm } from "../chat/computer.ts";
import { asksYou } from "../roster/asksYou.ts";
import { needsYou, type NeedsYouFacts } from "../status/needsYou.ts";
import type { RunOutcome } from "../routines/outcome.ts";
import { outcomeOfRun, runReplies } from "../routines/runs.ts";
import { routineOfRun } from "../routines/waits.ts";
import type { PushPrivacy } from "./config.ts";
import type { PushCandidate } from "./events.ts";

/** A computer confirm (preview_confirm) on the sidebar and in pushes: never its summary or token. */
/**
 * What a saved rule did, the only details a "rule-sent" push shows (the launcher's
 * rulesAnswerer `RULE_PUSH_PHRASE`): anything else (a command, a recipient, a host) says "In a routine".
 */
export const RULE_SENT_PHRASES: ReadonlySet<string> = new Set(["Sent a message", "Fetched a web page", "Ran a command", "Edited a file", "Opened a site"]);

const BROWSER_ASK = "Wants to use the browser";

/** What a finished or failed run pushes as: a failure (with a category), a plan-limit hit, a routine done. */
export type RunPush =
  | { readonly kind: "failed"; readonly category: string | null }
  | { readonly kind: "limit"; readonly resets: string | null }
  /** `asksYou`: its reply hands the next step back (roster `asksYou`): "is waiting on you". */
  | { readonly kind: "done"; readonly asksYou?: true }
  /** A run the owner started finished with a reply nobody has seen (the opt-in "reply ready"). */
  | { readonly kind: "replied"; readonly asksYou?: true };

/** One event of a batch, with what the launcher looked up for "summary" mode. */
export interface PushItem {
  readonly slug: string;
  /** A side chat's thread (docs/hld/side-chats.md): the push opens that chat; absent for the home chat. */
  readonly chat?: string | null;
  /** The Bot's display name (bot.json), or its slug. */
  readonly name: string;
  readonly event: PushCandidate;
  /** needs-you and reminders: `needsYouDetail(...)`; null when unknown or in title-only mode. */
  readonly detail?: string | null;
  /** reminders: since when it waits, in words (chat `sinceText`: "9:14 AM", "yesterday, 9:14 PM"). */
  readonly since?: string | null;
  /** run-*: the routine that started the run, if any. */
  readonly routine?: { readonly title: string | null } | null;
  /** run-*: what the run's outcome says (`classifyRun`). Absent: run-failed is a failure, run-done a finish. */
  readonly run?: RunPush | null;
}

export interface NtfyMessage {
  readonly title: string | null;
  readonly message: string;
  /** ntfy priority: 2 low (a card that stopped waiting: no sound), 3 default, 4 high. */
  readonly priority: 2 | 3 | 4;
  /** ntfy tags (emoji shortcodes on the phone). */
  readonly tags: ReadonlyArray<string>;
  /** Where tapping the push goes (bot-web), or null. */
  readonly click: string | null;
}

/**
 * A name as one plain line: every character a person can't see out (bot-kit `stripHiddenChars`,
 * the import lint's rule: controls, zero-width and format characters, bidi controls, U+2060–2064,
 * tag characters, variation selectors that don't style an emoji, fillers), whitespace collapsed,
 * cut to `max` characters (never inside a surrogate pair).
 */
export function plainLabel(value: string, max = 60): string {
  const clean = stripHiddenChars(value).replace(/\s+/g, " ").trim();
  const chars = Array.from(clean);
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : clean;
}

/**
 * The pending request in a few safe words. Only names, kinds and a count are read from `preview`
 * (the tool's name, T3's request kind, how many alike wait together), never its input: an outbound
 * email says "Wants to send an email", not to whom or what, and a batch the chat shows as one card
 * says what the sidebar says ("Wants to send 2 emails", roster `statusLine`).
 */
export function needsYouDetail(kind: string | null | undefined, preview?: ThreadPendingPreview | null): string {
  const web = webCallLabel(preview?.web);
  if (web !== null) return web;
  const alike = preview?.alike ?? 1;
  const tool = preview?.tool ?? null;
  if (tool?.kind === "tool") {
    const source = tool.toolSource?.key ?? null;
    if (isComputerConfirm(tool.toolName, source)) return BROWSER_ASK;
    const connector = connectorTool(tool.toolName, source);
    if (connector !== null) {
      const label = plainLabel(connector.app.label, 30);
      switch (classifyConnectorTool(connector)) {
        case "outbound":
          if (connector.app.kind === "email") return alike > 1 ? `Wants to send ${alike} emails` : "Wants to send an email";
          if (connector.app.kind === "chat") return alike > 1 ? `Wants to post ${alike} messages` : "Wants to post a message";
          return `Wants to send something via ${label}`;
        case "destructive":
          return `Wants to delete something in ${label}`;
        case "read":
          return `Wants to read from ${label}`;
        default:
          return `Wants to use ${label}`;
      }
    }
    if (isConnectorTool(tool.toolName, source)) return "Wants to use an app";
    return "Wants to use a tool";
  }
  if (tool?.kind === "command") return "Wants to run a command";
  if (tool?.kind === "file_change") return alike > 1 ? `Wants to edit ${alike} files` : "Wants to edit files";
  if (preview?.requestKind === "mcp-elicitation") return preview.appName === "computer" ? BROWSER_ASK : "Wants to use an app";
  switch (kind) {
    case "file-change":
      return "Wants to edit files";
    case "file-read":
      return "Wants to read a file";
    case "mcp-elicitation":
      return "Wants to use an app";
    case "user_input":
      return "Has a question for you";
    case "auth_refresh":
      return "Needs you to sign in again";
    default:
      return "Waiting for your approval";
  }
}

// ---------------------------------------------------------------- run outcomes

/** Reason words → a category from this fixed list, first match wins. The reason itself never leaves. */
const REASON_CATEGORIES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:disconnected|reconnect\w*|not connected|unlinked|connection (?:expired|needs|was revoked)|sign(?:ing)? in again|re-?auth\w*)/i, "an app needs reconnecting"],
  [/\b(?:unauthori[sz]ed|forbidden|permission\w*|access denied|not allowed|credentials?|(?:expired|invalid) (?:token|key|session)|sign[- ]?in|log[- ]?in|401|403)\b/i, "a sign-in or permission problem"],
  [/\b(?:declined|rejected|denied)\b/i, "an approval was declined"],
  [/\b(?:time[sd]? ?out|timed out|unreachable|unavailable|network|offline|dns|5\d\d|rate[- ]?limit\w*|429|try again|is down|outage)\b/i, "a service was unavailable"],
  [/\b(?:not found|missing|no such|does(?:n't| not) exist|404|nothing to|was empty)\b/i, "something it needed was missing"],
  [/\b(?:quota|limit|budget|cap)\b/i, "a limit was reached"],
];

/** T3's provider failure classes (`OrchestrationV2ProviderFailureClass`) in the same words. */
const CLASS_CATEGORIES: Readonly<Record<string, string>> = {
  permission_error: "a sign-in or permission problem",
  transport_error: "a service was unavailable",
  validation_error: "the provider refused the request",
  provider_error: "a provider error",
  usage_limit: "a limit was reached",
};

/**
 * Why a run failed, as one of a few fixed categories: from the Bot's `[ROUTINE_FAILURE] <reason>`
 * (only matched, never quoted: a reason may name people, accounts or contents) or T3's failure
 * class; null when neither says.
 */
export function failureCategory(reason: string | null | undefined, failureClass?: string | null): string | null {
  if (reason) {
    for (const [pattern, category] of REASON_CATEGORIES) if (pattern.test(reason)) return category;
  }
  return failureClass ? (CLASS_CATEGORIES[failureClass] ?? null) : null;
}

/**
 * When a plan limit resets, for a push: the provider's own words ("4:10pm", "in 2h 5m"), else its
 * instant in `timeZone` ("Wed 4:10 PM"), else null.
 */
export function resetsText(outcome: Pick<RunOutcome, "resets" | "resetAt">, timeZone?: string): string | null {
  if (outcome.resets) return plainLabel(outcome.resets, 40) || null;
  if (outcome.resetAt) {
    const at = Date.parse(outcome.resetAt);
    if (Number.isFinite(at)) return new Intl.DateTimeFormat("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(at);
  }
  return null;
}

/**
 * What a finished or failed run pushes as, from its outcome in the thread's chat view (the
 * routines pane's own rules, routines/runs `outcomeOfRun`): a limit notice or T3's `usage_limit`
 * → "limit"; a `[ROUTINE_FAILURE]` line anywhere, or a T3 failure → "failed" (with its
 * category); a quiet reply, a stop or a still-running run → nothing; any other finish → "done"
 * when a routine started it, else "replied" with `replyReady` (the opt-in reply-ready push), else
 * nothing. `routineId` names that routine. A run the window no longer holds is a plain failure when
 * T3 said it failed (`failedInT3`), else nothing.
 */
export function classifyRun(
  chat: Pick<ThreadChatView, "runs" | "items"> | null,
  runId: string,
  options: { readonly failedInT3: boolean; readonly timeZone?: string; readonly replyReady?: boolean },
): { readonly push: RunPush | null; readonly routineId: string | null; readonly outcome: RunOutcome["kind"] | null } {
  const run = chat?.runs.find((candidate) => candidate.id === runId);
  if (!chat || !run) return { push: options.failedInT3 ? { kind: "failed", category: null } : null, routineId: null, outcome: null };
  const reply = runReplies(chat.items).get(runId);
  const routineId = routineOfRun(chat, runId);
  const outcome = outcomeOfRun(run, reply, { routine: routineId !== null });
  switch (outcome.kind) {
    case "limit":
      return { push: { kind: "limit", resets: resetsText(outcome, options.timeZone) }, routineId, outcome: outcome.kind };
    case "failed":
      return { push: { kind: "failed", category: failureCategory(outcome.reason) }, routineId, outcome: outcome.kind };
    case "error":
      return { push: { kind: "failed", category: failureCategory(null, reply?.error?.failureClass ?? null) }, routineId, outcome: outcome.kind };
    case "ok": {
      const asks = asksYou(reply?.text) ? ({ asksYou: true } as const) : {};
      return { push: routineId !== null ? { kind: "done", ...asks } : options.replyReady === true ? { kind: "replied", ...asks } : null, routineId, outcome: outcome.kind };
    }
    default:
      return { push: null, routineId, outcome: outcome.kind };
  }
}

// ---------------------------------------------------------------- composition

export type PushShown = "needs-you" | "model" | "reminder" | "failed" | "limit" | "paused" | "rule" | "done" | "replied";

/** What an item is shown as: its run's outcome decides for runs. */
export function pushShownAs(item: PushItem): PushShown {
  switch (item.event.kind) {
    case "needs-you":
    case "handoff-waiting":
      return "needs-you";
    case "reminder":
      return "reminder";
    case "auto-paused":
      return "paused";
    case "model-paused":
      return "model";
    case "rule-sent":
      return "rule";
    case "run-failed":
      return item.run?.kind === "limit" ? "limit" : "failed";
    case "run-done":
      return item.run?.kind === "limit" ? "limit" : item.run?.kind === "failed" ? "failed" : item.run?.kind === "replied" ? "replied" : "done";
  }
}

export const PUSH_RANK: Readonly<Record<PushShown, number>> = { "needs-you": 0, model: 1, reminder: 2, failed: 3, limit: 4, paused: 5, rule: 6, done: 7, replied: 8 };
const TAG: Readonly<Record<PushShown, string>> = { "needs-you": "bell", model: "pause_button", reminder: "bell", failed: "warning", limit: "hourglass_flowing_sand", paused: "pause_button", rule: "outbox_tray", done: "white_check_mark", replied: "speech_balloon" };

const countText = (metric: "runs" | "tokens", count: number) => {
  const value = metric === "runs" ? count : Math.round(count);
  const unit = metric === "runs" ? "run" : "weighted token";
  return `${value} ${value === 1 ? unit : `${unit}s`} today`;
};

/** One push item as status needsYou's facts. */
export function needsYouFacts(item: PushItem): NeedsYouFacts {
  const kind = item.event.kind;
  return {
    cards: kind === "needs-you" || kind === "reminder" || kind === "model-paused" ? 1 : 0,
    handoffs: kind === "handoff-waiting" ? 1 : 0,
    handBackAt: asksBack(item) ? item.event.at : null,
  };
}

/** A finished run whose reply hands the next step back to you. */
const asksBack = (item: PushItem): boolean => (item.run?.kind === "done" || item.run?.kind === "replied") && item.run.asksYou === true;

/** The event without the Bot's name: "needs you", "hit your plan limit · resets 4:10pm", … */
function eventPhrase(item: PushItem): string {
  if (asksBack(item)) return "is waiting on you";
  switch (pushShownAs(item)) {
    case "needs-you":
    case "model":
      return "needs you";
    case "reminder":
      return "is still waiting for you";
    case "failed":
      return item.routine ? "a routine failed" : "couldn't reply";
    case "limit": {
      const resets = item.run?.kind === "limit" ? item.run.resets : null;
      return resets ? `hit your plan limit · resets ${resets}` : "hit your plan limit";
    }
    case "paused":
      return "paused automatic work";
    case "rule":
      return "used a saved rule";
    case "done":
      return "finished a routine";
    case "replied":
      return "replied";
  }
}

/**
 * A waiting handoff's line (summary privacy): "A handoff to Inbox Concierge waits for you", "Its
 * answer to Research Analyst's handoff waits for you". Never a chat's internals ("thread", "run").
 */
export function handoffWaitingDetail(event: Extract<PushCandidate, { kind: "handoff-waiting" }>): string {
  const other = plainLabel(event.other, 60);
  return event.which === "handoff" ? `A handoff to ${other} waits for you` : `Its answer to ${other}'s handoff waits for you`;
}

/** "Chief of Staff needs you", "Chief of Staff: a routine failed", "Chief of Staff hit your plan limit · resets 4:10pm". */
function headline(item: PushItem): string {
  const name = plainLabel(item.name);
  return pushShownAs(item) === "failed" ? `${name}: ${eventPhrase(item)}` : `${name} ${eventPhrase(item)}`;
}

/** The summary-mode detail of one event, or null. */
function detailOf(item: PushItem): string | null {
  const title = item.routine?.title ? `“${plainLabel(item.routine.title)}”` : null;
  switch (pushShownAs(item)) {
    case "needs-you":
      return item.detail ? plainLabel(item.detail, 80) : null;
    case "reminder": {
      const since = item.since ? `Waiting since ${plainLabel(item.since, 40)}` : null;
      const detail = item.detail ? plainLabel(item.detail, 80) : null;
      return detail && since ? `${detail} · ${lowerFirst(since)}` : (detail ?? since);
    }
    case "failed": {
      const category = item.run?.kind === "failed" ? item.run.category : null;
      if (title) return category ? `${title} didn't finish: ${category}` : `${title} didn't finish`;
      return category ? `Reason: ${category}` : "Open the chat to see what happened";
    }
    case "limit":
      return title ? `${title} stopped at the limit` : null;
    case "paused":
      return item.event.kind === "auto-paused" ? `${countText(item.event.metric, item.event.count)} · routines resume at midnight` : null;
    case "model":
      return item.event.kind === "model-paused" ? `A routine is paused: ${plainLabel(item.event.model, 80)} isn't available on this computer` : null;
    case "rule":
      return item.event.kind === "rule-sent" && item.event.detail !== null && RULE_SENT_PHRASES.has(item.event.detail) ? `${item.event.detail} in a routine` : "In a routine";
    case "done":
      return title;
    case "replied":
      return null;
  }
}

const lowerFirst = (text: string) => (/^[A-Z][a-z]/.test(text) ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text);
const upperFirst = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const more = (count: number) => (count > 0 ? ` (+${count} more)` : "");

/** A Bot's segment in a bot-web address: its slug, or `~new` for a hand-made folder named like a page (`slugSegmentOf`). */
export const botSegment = (slug: string): string => encodeURIComponent(slugSegmentOf(slug));

/** A Bot's chat in bot-web: its home chat, or one side chat. */
export function botPath(slug: string, chat: string | null | undefined): string {
  const bot = `/bots/${botSegment(slug)}`;
  return chat ? `${bot}/chats/${encodeURIComponent(chatPathSegment(chat))}` : bot;
}

/** An event as one line: its headline (or phrase, without the name) and, in summary mode, its detail. */
function eventLine(item: PushItem, privacy: PushPrivacy, withName: boolean): string {
  const head = withName ? headline(item) : upperFirst(eventPhrase(item));
  const detail = privacy === "summary" ? detailOf(item) : null;
  return detail ? `${head} — ${lowerFirst(detail)}` : head;
}

const MAX_LINES = 4;

/**
 * One ntfy message for a batch. One Bot: its most urgent event as the title, its detail as the
 * body, further events as lines ("+N more"), a link to its chat. Several Bots: "3 Bots need you"
 * (`needsYou`: every Bot that needs you now, the badge's count, never fewer than the batch's) (or
 * "Updates from 3 Bots") with a line per Bot and a link to bot-web's home. "title-only" sends
 * no details and no title field (the phone shows the topic): only "Chief of Staff needs you".
 */
export function composePush(
  items: ReadonlyArray<PushItem>,
  options: { readonly privacy: PushPrivacy; readonly clickOrigin: string | null; readonly needsYou?: number },
): NtfyMessage {
  if (items.length === 0) throw new Error("composePush needs at least one item");
  const sorted = items.toSorted((a, b) => PUSH_RANK[pushShownAs(a)] - PUSH_RANK[pushShownAs(b)] || a.event.at - b.event.at);
  const bySlug = new Map<string, Array<PushItem>>();
  for (const item of sorted) bySlug.set(item.slug, [...(bySlug.get(item.slug) ?? []), item]);
  const urgent = pushShownAs(sorted[0]!);
  const priority = urgent === "done" || urgent === "replied" ? 3 : 4;
  const tags = [TAG[urgent]];
  const origin = options.clickOrigin?.replace(/\/+$/, "") ?? null;
  const titleOnly = options.privacy === "title-only";
  if (bySlug.size === 1) {
    const [slug, own] = [...bySlug.entries()][0]!;
    // It opens the chat its headline is about (the most urgent item's: a side chat, or the home chat).
    const click = origin === null ? null : `${origin}${botPath(slug, own[0]!.chat ?? null)}`;
    const [first, ...others] = own as [PushItem, ...Array<PushItem>];
    const title = headline(first);
    if (titleOnly) return { title: null, message: `${title}${more(others.length)}`, priority, tags, click };
    const shown = others.slice(0, MAX_LINES - 2).map((item) => eventLine(item, "summary", false));
    const lines = [detailOf(first) ?? (shown.length === 0 ? title : null), ...shown].filter((line): line is string => line !== null);
    if (others.length > shown.length) lines.push(`+${others.length - shown.length} more`);
    return { title, message: lines.join("\n"), priority, tags, click };
  }
  const groups = [...bySlug.values()];
  // "N Bots need you" only when each item needs you by the one rule (status needsYou): a card (a paused
  // routine waits on you like one), a handoff tap, a fresh hand-back.
  const allNeedYou = sorted.every((item) => needsYou(needsYouFacts(item), item.event.at));
  // The count is the one needs-you count across every Bot (the badge's, `options.needsYou`), not this
  // batch's: "2 Bots need you" while 4 wait would undersay it (QA design note on 0.6.0-alpha.10).
  const title = allNeedYou ? `${Math.max(groups.length, Math.floor(options.needsYou ?? 0))} Bots need you` : `Updates from ${groups.length} Bots`;
  const lines = groups.slice(0, MAX_LINES).map((own) => `${eventLine(own[0]!, options.privacy, true)}${more(own.length - 1)}`);
  if (groups.length > MAX_LINES) lines.push(`+${groups.length - MAX_LINES} more Bots`);
  const click = origin === null ? null : `${origin}/`;
  return titleOnly ? { title: null, message: [title, ...lines].join("\n"), priority, tags, click } : { title, message: lines.join("\n"), priority, tags, click };
}
