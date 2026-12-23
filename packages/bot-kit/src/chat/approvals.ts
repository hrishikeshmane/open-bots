/**
 * Approval-card buttons and labels. Pure.
 *
 * Mapping (PLAN plan-gate decision 3, research 14 §3.6):
 *   Allow once          → accept
 *   Allow this session  → acceptForSession, only when the shared policy allows it
 *                         (`sessionAllowRefusal`, an allowlist: a native-linked command, file edit,
 *                         Claude built-in or T3 tool that says what it runs; never MCP tools; a
 *                         Claude Bot's: a file edit only, kept by the launcher)
 *   Deny                → decline
 * `acceptAlways` is never offered (Claude treats it as a deny) and `cancel` is left to Stop.
 * "Allow this session" is T3's own wording: the grant ends with the provider session.
 */
import { fileLines, isPlaceholderText, type ApprovalToolLink } from "@open-bots/t3-adapter/policy";
import type { ApprovalDecision, ChatApprovalOption, ChatPendingApproval } from "@open-bots/t3-adapter/types";

import { stripHiddenChars, visibleText } from "../bots/hidden.ts";
import { maskCredentials } from "../secrets/index.ts";

export interface ApprovalAction {
  readonly decision: ApprovalDecision;
  readonly label: string;
  /** primary = filled, secondary = outlined, ghost = text. */
  readonly tone: "primary" | "secondary" | "ghost";
  readonly warning: string | null;
}

const DEFAULT_LABELS: Readonly<Record<ApprovalDecision, string>> = {
  accept: "Allow once",
  acceptForSession: "Allow this session",
  decline: "Deny",
  cancel: "Cancel",
};

/** A Claude Bot's file-change card: the grant lasts the Claude session (RC3-08), and says it is about edits. */
export const EDITS_SESSION_LABEL = "Allow edits this session";

/** "Allow this session" with what it covers, from the request's kind: never a grant without a scope. */
export function sessionLabel(requestKind: string | undefined): string {
  switch (requestKind) {
    case "file-change":
      return EDITS_SESSION_LABEL;
    case "command":
      return "Allow this command this session";
    case "file-read":
      return "Allow reads this session";
    default:
      return DEFAULT_LABELS.acceptForSession;
  }
}

const TONE: Readonly<Record<ApprovalDecision, ApprovalAction["tone"]>> = {
  accept: "primary",
  acceptForSession: "secondary",
  // Deny is as easy as Allow: a pill of its own, never text only (FLOW-WALK A9).
  decline: "secondary",
  cancel: "ghost",
};

const isSendable = (decision: string): decision is "accept" | "acceptForSession" | "decline" =>
  decision === "accept" || decision === "acceptForSession" || decision === "decline";

/**
 * The buttons for an approval. Provider-advertised options are kept (labels and warnings), minus
 * the decisions we never send; without options, Allow once / Allow this session / Deny. "Allow
 * this session" only when `sessionAllowed` (fail closed: callers pass the shared policy's verdict).
 */
export function approvalActions(input: {
  readonly options: ReadonlyArray<ChatApprovalOption> | null;
  readonly sessionAllowed: boolean;
  /** A Claude Bot's file change: "Allow edits this session" (the adapter keeps it for the Claude session, RC3-08). */
  readonly editsForSession?: boolean;
  /** What is asked (T3's request kind): the session grant names its scope from it (review r1 SHOULD 5). */
  readonly requestKind?: string;
}): ReadonlyArray<ApprovalAction> {
  const allowed = (decision: string) => isSendable(decision) && (decision !== "acceptForSession" || input.sessionAllowed);
  const label = (decision: ApprovalDecision) => (decision === "acceptForSession" ? (input.editsForSession === true ? EDITS_SESSION_LABEL : sessionLabel(input.requestKind)) : DEFAULT_LABELS[decision]);
  const fromOptions = (input.options ?? [])
    .filter((option) => allowed(option.decision))
    .map((option) => {
      const decision = option.decision as ApprovalDecision;
      // Our labels for the decisions we know; the provider's wording would mislabel "accept" as "Yes".
      return { decision, label: label(decision), tone: TONE[decision], warning: option.warning };
    });
  const unique = fromOptions.filter((action, index) => fromOptions.findIndex((other) => other.decision === action.decision) === index);
  const base: ReadonlyArray<ApprovalAction> =
    unique.some((action) => action.decision === "accept") && unique.some((action) => action.decision === "decline")
      ? unique
      : (["accept", "acceptForSession", "decline"] as const)
          .filter(allowed)
          .map((decision) => ({ decision, label: label(decision), tone: TONE[decision], warning: null }));
  const order: ReadonlyArray<ApprovalDecision> = ["accept", "acceptForSession", "decline"];
  return [...base].sort((a, b) => order.indexOf(a.decision) - order.indexOf(b.decision));
}

/** What an approval is about, from T3's request kind (web ComposerPendingApprovalPanel labels). */
export function approvalKindLabel(requestKind: string): string {
  switch (requestKind) {
    case "command":
      return "Run a command?";
    case "file-read":
      return "Read a file?";
    case "file-change":
      return "Change files?";
    case "mcp-elicitation":
      return "Use an app?";
    case "permission":
      return "Allow this?";
    default:
      return "Allow this?";
  }
}

/**
 * A web call's card title (policy `webCallOf`: T3 files Claude's WebFetch and WebSearch as
 * `command` requests, so `approvalKindLabel` would say "Run a command?").
 */
export function webCallTitle(kind: "fetch" | "search" | "web"): string {
  return kind === "fetch" ? "Fetch a web page?" : kind === "search" ? "Search the web?" : "Use the web?";
}

/**
 * A web call in a few safe words, for the roster's status line and pushes: never the URL or host
 * (a push carries no arguments). Null when it isn't one.
 */
export function webCallLabel(kind: "fetch" | "search" | "web" | null | undefined): string | null {
  return kind === "fetch" ? "Wants to fetch a web page" : kind === "search" ? "Wants to search the web" : kind === "web" ? "Wants to use the web" : null;
}

/** The past-tense outcome of a resolved approval: "Allowed", "Always allowed", "Denied", "Stopped". */
export function approvalOutcomeLabel(decision: string | null, status: string): string {
  switch (decision) {
    case "accept":
      return "Allowed";
    case "acceptForSession":
    case "acceptAlways":
      return "Allowed for the session";
    case "decline":
      return "Denied";
    case "cancel":
      return "Stopped";
    default:
      return status === "expired" ? "Expired" : status === "cancelled" ? "Cancelled" : "Answered";
  }
}

/**
 * "View full request": everything the approval asks, so nothing is approved unseen (QA-001). The
 * tool and every argument of the linked call (T3 trims inputs over 16 KB on the wire: then
 * `inputTruncated` and the caller fetches the item with `thread.getItem`), the command line, or
 * the files a change touches; plus the request's kind and the provider's prompt when it says more
 * than the tool's name.
 */
export interface ApprovalRequestView {
  readonly tool: string | null;
  readonly kind: string;
  readonly prompt: string | null;
  /** "Arguments" (a tool call), "Command" or "Files". */
  readonly inputLabel: string | null;
  readonly input: string | null;
  readonly inputTruncated: boolean;
  /** Why an app's call asked ("Changes ask first."): the app's card says it here, not beside its name. */
  readonly why?: string | null;
}

export function approvalRequestView(approval: Pick<ChatPendingApproval, "requestKind" | "prompt">, link: ApprovalToolLink | null): ApprovalRequestView {
  const tool = link?.tool ?? null;
  const toolName = tool?.kind === "tool" ? (tool.toolName ?? tool.title ?? null) : null;
  let inputLabel: string | null = null;
  let input: string | null = null;
  let inputTruncated = false;
  if (tool?.kind === "tool") {
    inputLabel = "Arguments";
    if (tool.input.kind === "object") input = JSON.stringify(tool.input.value, null, 2);
    else if (tool.input.kind === "truncated") {
      input = tool.input.preview;
      inputTruncated = true;
    } else if (tool.input.kind === "other") input = tool.input.text;
  } else if (tool?.kind === "command") {
    inputLabel = "Command";
    input = tool.command.trim() || null;
  } else if (tool?.kind === "file_change") {
    inputLabel = "Files";
    input = fileLines(tool.paths) || null;
  }
  const prompt = approval.prompt?.trim() || null;
  return {
    tool: toolName,
    kind: approval.requestKind,
    // A prompt that only repeats the tool's name or the command adds nothing.
    prompt: prompt !== null && prompt !== toolName && prompt !== input ? visibleText(prompt, { prose: true }) : null,
    inputLabel: input === null ? null : inputLabel,
    input: input === null ? null : visibleText(input, { prose: tool?.kind === "tool" }),
    inputTruncated,
  };
}

/** The longest reason a card shows (characters, with its "…"); View full request has all of it. */
export const APPROVAL_REASON_MAX = 280;

/**
 * Why it asks, under a card's target: the request's own words (T3's prompt: Claude's title or
 * description, Codex's reason), or null when there are none or they only repeat the target or the
 * tool (T3's fallback summary is `<Tool>: <command or path or JSON>`). Untrusted text, the Bot's
 * own claim: never proof of what runs, and never a reason to call a card safe (codex-bots.md §6.1).
 * One plain block, hidden characters out, capped at APPROVAL_REASON_MAX.
 */
export function approvalReason(prompt: string | null | undefined, detail: string | null, toolName: string | null): string | null {
  if (typeof prompt !== "string" || isPlaceholderText(prompt)) return null;
  const text = stripHiddenChars(prompt).replace(/\s+/g, " ").trim();
  if (text === "" || text === toolName) return null;
  // Read as the prompt is above: a target with a hidden character or a line break in it is still the same target.
  const target = stripHiddenChars(detail ?? "").replace(/(?:⟦U\+[0-9A-F]{4,6}⟧|\s)+/g, " ").trim();
  // T3's own summary, `<Tool>: <what>` (cut at 400 with "..."): the tool's name and the target again.
  const summary = /^[\w.-]+: ([\s\S]*?)(?:\.\.\.)?$/.exec(text)?.[1] ?? null;
  if (summary !== null && (summary.startsWith("{") || summary.startsWith("[") || (target !== "" && target.startsWith(summary)))) return null;
  if (target !== "" && target.includes(text)) return null;
  // A reason may quote the command: credentials masked as the target is (before the cap, never half a key).
  const chars = Array.from(maskCredentials(text).text);
  return chars.length > APPROVAL_REASON_MAX ? `${chars.slice(0, APPROVAL_REASON_MAX - 1).join("").trimEnd()}…` : chars.join("");
}

/** The question a full-access card answers in a popover (T3 #22546's words). */
export const FULL_ACCESS_QUESTION = "Why am I being asked this?";

/**
 * Why a full-access chat still asks (T3 #22546), in plain words, or null when it isn't one:
 * `override` is the adapter's `fullAccessOverride`; `reason` the provider's own (untrusted, one
 * plain line, capped like approvalReason, and only when it adds to the target).
 */
export function fullAccessAsk(approval: Pick<ChatPendingApproval, "fullAccessOverride" | "reason">, detail: string | null): { readonly why: string; readonly reason: string | null } | null {
  const override = approval.fullAccessOverride ?? null;
  if (override === null) return null;
  const why =
    override === "ask_rule"
      ? "Full access skips approvals, but a rule in the agent's settings says to ask before this action, so it still asks."
      : "Full access skips approvals, but the agent still stops for a few safety checks of its own that no setting can skip, such as a delete whose path it can't check. Look at the request and allow it if it's what you expect.";
  return { why, reason: approvalReason(approval.reason ?? null, detail, null) };
}

/**
 * An approval's target as its card shows it (research 29 #11: whole, never cut; it scrolls):
 * credentials masked (bot-kit `secrets` `maskCredentials`, `[hidden: …]`; paths stay, so a read of
 * `~/.ssh` says so), so a token in a command doesn't sit on screen; `hidden` says how many, so the
 * card can say View full request has the exact text. What doesn't show is spelled out (`visibleText`;
 * `prose`: an app's text rather than a command or a path).
 */
export function shownApprovalTarget(detail: string, options: { readonly prose?: boolean } = {}): { readonly text: string; readonly hidden: number } {
  const { text, masked } = maskCredentials(detail);
  return { text: visibleText(text, options), hidden: masked };
}

/** A call's arguments, one to a line, whole: "ids: n1, n2". Null when it has none. */
export function argumentLines(input: Readonly<Record<string, unknown>>): string | null {
  const words = (value: unknown): string =>
    typeof value === "string" ? value : Array.isArray(value) && value.every((entry) => typeof entry === "string" || typeof entry === "number") ? value.join(", ") : JSON.stringify(value);
  const lines = Object.entries(input)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${key}: ${words(value)}`);
  return lines.length > 0 ? lines.join("\n") : null;
}

/**
 * An approval's target with the paths inside the Bot's folder relative to it ("MEMORY.md", not
 * "/home/me/.openbots/projects/scout/MEMORY.md"), line by line; a path anywhere else stays whole,
 * so it stands out, and so does one that climbs (`..`): it may leave the folder again. Only for
 * showing: the full request, and a rule's scope, keep the exact path.
 */
export function folderRelativeTarget(detail: string, folder: string | null): string {
  const root = folder?.replace(/\/+$/, "") ?? "";
  if (root === "") return detail;
  return detail
    .split("\n")
    .map((line) => (line.startsWith(`${root}/`) && line.length > root.length + 1 && !line.split("/").includes("..") ? line.slice(root.length + 1) : line))
    .join("\n");
}

/**
 * The launcher's claim registry (saved rules, Fable round 1 change 5): the one every answerer
 * shares, its rules answerer included, so a card the user holds is never answered by a rule or by
 * any tab's edit grant. `null` without a paired launcher (then only this browser's claims hold).
 */
export type SharedClaim = (card: { readonly threadId: string; readonly requestId: string }, owner: "user" | "grant") => Promise<boolean>;
