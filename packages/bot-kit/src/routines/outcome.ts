/**
 * What a run's reply says about the run. T3 records a routine run as `succeeded` once its prompt
 * is DELIVERED to the thread (ScheduledTaskService.runTask: the dispatch's exit, not the turn's),
 * and Claude reports a plan-limit hit as an ordinary successful reply (`is_error: false`, text
 * "You've hit your session limit · resets 4:10pm"; research 16f §2.4, OpenClaw PR #172065). So
 * the reply itself carries three markers (research 16e §4.3 S3, after Hermes's cron markers):
 *
 *   quiet    the reply is exactly `[SILENT]` or `NO_REPLY`, starts with one, or ends with one on a
 *            line of its own after a short preamble: nothing worth the owner's attention. The chat folds the run into one quiet chip, nothing pushes, and
 *            the run counts as a success.
 *   failure  the first line is `[ROUTINE_FAILURE] <reason>`: the run failed, for that reason.
 *   limit    the whole reply is a provider's plan or usage-limit notice: it is never shown as the
 *            Bot's answer; the run "hit the plan limit" (resets …).
 *
 * Every run gets the same treatment (owner turns too), not only routines. Pure, and its only
 * runtime import is the dependency-free chat/format.ts, so the launcher (Node type stripping)
 * can reuse it for pushes.
 */
import { isoAt } from "../chat/format.ts";
import { modelUnavailable } from "../chat/providerErrors.ts";

/** The reply tokens of a quiet run, as the persona's working rules teach them (bots/persona.ts). */
export const QUIET_TOKENS: ReadonlyArray<string> = ["[SILENT]", "NO_REPLY"];
/** The first-line token of a failed run: `[ROUTINE_FAILURE] Gmail is disconnected`. */
export const FAILURE_TOKEN = "[ROUTINE_FAILURE]";

export type PlanLimitWindow = "session" | "weekly" | "monthly" | "model" | "credits" | "spend" | "rate";

export type ReplyMarker =
  | {
      readonly kind: "quiet";
      readonly token: string;
      /** Text after the token ("[SILENT] 3 newsletters archived" → "3 newsletters archived"), else null. */
      readonly note: string | null;
      /** A short lead-in before a token on the last line ("I'll check the inbox.\n\nNO_REPLY"), else null. */
      readonly preamble: string | null;
    }
  | {
      readonly kind: "failure";
      /** The rest of the token's line, else null (the Bot gave none). */
      readonly reason: string | null;
      /** The lines after the token's line, when the Bot explained more. */
      readonly body: string | null;
    }
  | {
      readonly kind: "limit";
      /** The notice as the provider wrote it (one line, trimmed). */
      readonly notice: string;
      readonly provider: "claude" | "codex" | null;
      readonly window: PlanLimitWindow | null;
      /** When it resets, as written ("4:10pm", "Oct 16, 9am", "in 2h 5m"), else null. */
      readonly resets: string | null;
      /** The reset as an instant (ISO) when the notice pins one down (an epoch, or "in 2h 5m" after `at`). */
      readonly resetAt: string | null;
    };

const MAX_TEXT = 300;
const clip = (text: string) => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1).trimEnd()}…` : text);

/** Markdown a model may wrap a token in: `NO_REPLY`, **[SILENT]**, "NO_REPLY". */
const OPEN_WRAP = String.raw`(?:\*\*|__|\*|_|\x60|"|“|')?`;
const CLOSE_WRAP = String.raw`(?:\*\*|__|\*|_|\x60|"|”|')?`;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const QUIET = new RegExp(String.raw`^${OPEN_WRAP}(${QUIET_TOKENS.map(escape).join("|")})${CLOSE_WRAP}(?=$|[\s.,:;!?)\]—–-])`);
const FAILURE = new RegExp(String.raw`^${OPEN_WRAP}${escape(FAILURE_TOKEN)}${CLOSE_WRAP}(?=$|[\s:—–-])\s*[:—–-]?\s*`);

/** Leading separators between a token and its note: "NO_REPLY - nothing new", "[SILENT]: …". */
const LEAD = /^[\s.,:;!?—–-]+/;

/** A quiet note longer than this is a report, not "nothing new". */
export const MAX_QUIET_NOTE_CHARS = 160;
/** A lead-in before a closing token longer than this (or of more lines) is a report, not "nothing new". */
export const MAX_QUIET_PREAMBLE_CHARS = 300;
const MAX_QUIET_PREAMBLE_LINES = 3;

const linesOf = (text: string) => text.replace(/\r\n?/g, "\n").split("\n");

/**
 * A quiet reply, or null. Exact tokens only (case matters), optionally wrapped in Markdown
 * emphasis or code, at the very start of the trimmed reply ("NO_REPLYING" is not quiet), and
 * followed by at most ONE short line (≤ 160 characters, the note: "NO_REPLY - inbox clear"). A
 * token followed by a paragraph or more lines is a reply that says something; and a reply with any
 * line starting with `[ROUTINE_FAILURE]` is never quiet (failures always show).
 *
 * `closing` (routine runs only, CP-02 round 2): a bare token on the LAST line counts too when only
 * a short lead-in announcing the work comes before it ("I'll check the inbox.\n\nNO_REPLY"):
 * Codex models say what they are about to do in the same message. The lead-in is one to three
 * lines, ≤ 300 characters, starts as an announcement ("I'll", "I will", "Let me", "I'm going to",
 * "Checking"…), holds no fenced block and doesn't end in ":" (that quotes the token). Anything else
 * above the token ("You have 2 new emails…") is a reply. Owner turns, handoff answers and room
 * posts never take it: a reply there that ends in the token is still a reply.
 */
export function quietReply(text: string | null | undefined, options: { readonly closing?: boolean } = {}): Extract<ReplyMarker, { kind: "quiet" }> | null {
  const trimmed = (text ?? "").trim();
  if (linesOf(trimmed).some((line) => FAILURE.test(line.trim()))) return null;
  const match = QUIET.exec(trimmed);
  if (!match) return options.closing === true ? closingQuiet(trimmed) : null;
  const rest = trimmed.slice(match[0].length).replace(LEAD, "").trim();
  const restLines = rest === "" ? [] : linesOf(rest).map((line) => line.trim()).filter((line) => line !== "");
  if (restLines.length > 1 || (restLines[0]?.length ?? 0) > MAX_QUIET_NOTE_CHARS) return null;
  return { kind: "quiet", token: match[1]!, note: restLines[0] ?? null, preamble: null };
}

/** How a lead-in announcing the work starts (Codex's commentary style). */
const LEAD_IN = /^(?:(?:first|now|ok(?:ay)?)[,:]?\s+)?(?:i['’]ll|i\s+will|let\s+me|i['’]m\s+(?:going\s+to|checking|looking|reading|scanning|reviewing)|i\s+am\s+going\s+to|going\s+to|checking|looking|reading|scanning|reviewing)\b/i;
/** A fence anywhere in the lead-in: a card block (handoff, routine, app) is never a lead-in. */
const FENCE = /^\s*(?:`{3,}|~{3,})/m;

/** The bare token alone on the last line (trailing punctuation allowed), and the text above it, or null. */
function closingToken(trimmed: string): { readonly token: string; readonly before: string } | null {
  const lines = linesOf(trimmed);
  if (lines.length < 2) return null;
  const last = lines[lines.length - 1]!.trim();
  const match = QUIET.exec(last);
  if (!match || last.slice(match[0].length).replace(LEAD, "") !== "") return null;
  return { token: match[1]!, before: lines.slice(0, -1).join("\n").trim() };
}

/** A short lead-in announcing the work, then a bare closing token. */
function closingQuiet(trimmed: string): Extract<ReplyMarker, { kind: "quiet" }> | null {
  const closing = closingToken(trimmed);
  if (closing === null) return null;
  const preamble = closing.before;
  const preambleLines = linesOf(preamble).filter((line) => line.trim() !== "");
  if (preamble === "" || preamble.length > MAX_QUIET_PREAMBLE_CHARS || preambleLines.length > MAX_QUIET_PREAMBLE_LINES) return null;
  if (FENCE.test(preamble) || /:\s*$/.test(preamble) || !LEAD_IN.test(preamble.replace(/^[*_`"“'‘\s]+/, ""))) return null;
  return { kind: "quiet", token: closing.token, note: null, preamble };
}

/**
 * A routine run's reply without a bare closing token on its last line, for showing it: the token is
 * the persona's instruction, never the Bot's words (CP-02). Unchanged when there is none, or when the
 * token is all it says. Only for routine runs: an owner turn that ends in it may be quoting it.
 */
export function withoutClosingToken(text: string): string {
  const closing = closingToken(text.trim());
  return closing === null || closing.before === "" ? text : closing.before;
}

/**
 * While a reply streams, the start of a quiet token ("NO_", "[SIL") is held back so the chat
 * never flashes it before the run settles and folds.
 */
export function mayBecomeQuiet(text: string | null | undefined): boolean {
  const trimmed = (text ?? "").trim().replace(/^(?:\*\*|__|\*|_|`|"|“|')/, "");
  if (trimmed === "") return true;
  return QUIET_TOKENS.some((token) => token.startsWith(trimmed) || trimmed.startsWith(token));
}

/**
 * A streaming reply without a last line that may be the start of a closing quiet token ("I'll
 * check the inbox.\n\nNO_RE"): held back like a leading one, so it never flashes (CP-02).
 */
export function withoutClosingQuietStart(text: string): string {
  const cut = text.replace(/\s+$/, "").lastIndexOf("\n");
  if (cut === -1) return text;
  const last = text.slice(cut + 1);
  return last.trim() !== "" && mayBecomeQuiet(last) ? text.slice(0, cut).replace(/\s+$/, "") : text;
}

/**
 * A failure reply, or null: a line that starts with `[ROUTINE_FAILURE]` (the first one, by the
 * persona's rule; any line counts, so "NO_REPLY" above it can never hide it). The reason is the
 * rest of that line; the body is the other lines, without a bare quiet token.
 */
export function failureReply(text: string | null | undefined): Extract<ReplyMarker, { kind: "failure" }> | null {
  const lines = linesOf(text ?? "");
  const index = lines.findIndex((line) => FAILURE.test(line.trim()));
  if (index === -1) return null;
  const line = lines[index]!.trim();
  const match = FAILURE.exec(line)!;
  const reason = line
    .slice(match[0].length)
    .replace(/(?:\*\*|__)$/, "")
    .trim();
  const body = lines
    .filter((other, at) => at !== index && QUIET.exec(other.trim())?.[0] !== other.trim())
    .join("\n")
    .trim();
  return { kind: "failure", reason: reason === "" ? null : clip(reason), body: body === "" ? null : body };
}

// ---------------------------------------------------------------- plan and usage limits

/**
 * Notices providers send as the turn's reply when a plan or usage limit stops it, each matched in
 * its EXACT wording from the first character to the last of a one-line reply: the known limit
 * names, an optional "· resets X", Codex's "try again in/at …". Anything else, however
 * limit-like ("You've hit your daily budget for the trip", "Usage limit reached for the Gmail
 * API", a notice line followed by more text), is the Bot's own answer and shows as one. Sources:
 *   - Claude Code 2.1.x (native binary 2.1.282): `You've hit your ${name}${" · resets …"}${" ·
 *     progress saved"}` with name "session limit", "weekly limit", "Opus limit", "Sonnet limit",
 *     "Fable limit" or "usage credit limit" (OpenClaw PR #172065's "You've hit your session limit ·
 *     resets 4:10pm", research 16f §2.4); and its other notices, from its own list: "You've reached
 *     your Fable limit.", "You're out of usage credits", "You're out of extra usage", "Your org is
 *     out of usage · add funds to continue" / "· contact your admin", "Your seat type doesn't
 *     include usage credits" / "usage" / "extra usage", "Your usage allocation has been disabled by
 *     your admin", "Your group's usage limit is set to $0", "Fable 5 requires usage credits", "You've
 *     hit your monthly spend limit · your … resets …", "You've hit your team's shared budget. …";
 *   - Claude Code 1.x: "Claude AI usage limit reached|<epoch seconds>", "5-hour limit reached ∙ resets 3pm";
 *   - T3's Claude adapter (ClaudeAdapterV2): "Claude usage limit reached. Send the message again once
 *     the limit resets.", "Claude usage limit reached. This turn is paused until the 5-hour limit
 *     resets in 2h 5m.", "Claude API rate limit reached. Try again later.";
 *   - the Codex CLI (UsageLimitReachedError): "You've hit your usage limit. Upgrade to Pro
 *     (https://openai.com/chatgpt/pricing), visit https://chatgpt.com/codex/settings/usage to
 *     purchase more credits or try again in 2 hours 13 minutes." and its Plus/Pro/plain forms;
 *     T3's Codex adapter (codexUsageLimits, CodexManagedErrors): "Codex usage limit reached. The
 *     weekly limit resets in 3h. Send the message again once the limit resets.", "Your ChatGPT
 *     usage limit was reached. Check ChatGPT Usage settings for your available allowance.".
 * Named groups: `resets` (a clock, as written), `wait` (relative), `epoch` (seconds).
 */
const AP = "(?:'|’)";
const CLOCK = "(?<resets>[^·∙\\n]{1,60}?)";
const CODEX_PRICING = "\\(https://openai\\.com/chatgpt/pricing\\)";
const CODEX_CREDITS = "https://chatgpt\\.com/codex/settings/usage to purchase more credits";
const T3_NEXT = "Send the message again once the limit resets\\.";
const LIMIT_PATTERNS: ReadonlyArray<{ readonly pattern: RegExp; readonly provider: "claude" | "codex" }> = [
  { pattern: new RegExp(`^You${AP}ve hit your (?:session|weekly|Opus|Sonnet|Fable|usage credit) limit(?: · resets ${CLOCK})?(?: · progress saved)?\\.?$`), provider: "claude" },
  { pattern: new RegExp(`^You${AP}ve reached your (?:session|weekly|Opus|Sonnet|Fable) limit\\.?$`), provider: "claude" },
  { pattern: new RegExp(`^You${AP}re out of (?:extra usage|usage credits)(?: · resets ${CLOCK})?\\.?$`), provider: "claude" },
  { pattern: /^Your org is out of usage · (?:add funds to continue|contact your admin)\.?$/, provider: "claude" },
  // seat-copy-ok: Claude's own error text (a plan's seat), matched, never shown by us.
  { pattern: new RegExp(`^Your seat type doesn${AP}t include (?:extra usage|usage credits|usage)\\.?$`), provider: "claude" },
  { pattern: /^Your usage allocation has been disabled by your admin\.?$/, provider: "claude" },
  { pattern: new RegExp(`^Your group${AP}s usage limit is set to \\$0\\.?$`), provider: "claude" },
  { pattern: /^Fable(?: \d+(?:\.\d+)?)? requires usage credits\.?$/, provider: "claude" },
  { pattern: new RegExp(`^You${AP}ve hit your (?:channel${AP}s )?monthly spend limit(?: · your [^·\\n]{1,40} resets ${CLOCK})?\\.?$`), provider: "claude" },
  { pattern: new RegExp(`^You${AP}ve hit your team${AP}s shared budget\\. (?:/model to switch models|Switch to another model(?:, or manage usage credits at \\S+,)? to continue)\\.$`), provider: "claude" },
  { pattern: /^Claude AI usage limit reached\|(?<epoch>\d{9,12})$/, provider: "claude" },
  { pattern: new RegExp(`^(?:5-hour|Weekly|Opus|Sonnet) limit reached [∙·] resets ${CLOCK}$`), provider: "claude" },
  { pattern: new RegExp(`^Claude usage limit reached\\. ${T3_NEXT}$`), provider: "claude" },
  { pattern: /^Claude usage limit reached\. This turn is paused until the (?:(?:5-hour|7-day(?: [\w ]{1,30})?|overage) )?limit resets(?: in (?<wait>\d+h(?: \d+m)?|\d+m))?\.$/, provider: "claude" },
  { pattern: /^Claude API rate limit reached\. Try again later\.$/, provider: "claude" },
  {
    pattern: new RegExp(
      `^You${AP}ve hit your usage limit\\. (?:(?:Upgrade to Pro ${CODEX_PRICING}(?:, visit ${CODEX_CREDITS})?|Upgrade to Plus to continue using Codex ${CODEX_PRICING}|Visit ${CODEX_CREDITS}),? or try again|Try again) (?:in (?<wait>[^.\\n]{1,60})|at (?<resets>[^.\\n]{1,60})|later)\\.$`,
    ),
    provider: "codex",
  },
  {
    pattern: new RegExp(
      `^Codex usage limit reached\\.(?: The (?:session|weekly|monthly|other) limit resets in (?<wait>\\d+d(?: \\d+h)?|\\d+h(?: \\d+m)?|\\d+m)\\.)? (?:${T3_NEXT}|The workspace has no credits to continue sooner: ask your workspace owner to add credits, or send the message again once the limit resets\\.|The workspace spend limit is reached: ask your workspace owner to raise it, or send the message again once the limit resets\\.)$`,
    ),
    provider: "codex",
  },
  { pattern: /^Your ChatGPT usage limit was reached\. Check ChatGPT Usage settings for your available allowance\.$/, provider: "codex" },
];

/** No provider notice is longer. */
const MAX_NOTICE_CHARS = 420;

function limitWindow(notice: string): PlanLimitWindow | null {
  const text = notice.toLowerCase();
  if (/requires usage credits|out of (?:extra )?usage|usage credit|seat type|allocation/.test(text)) return "credits";
  if (/session limit|5-hour|five[- ]hour/.test(text)) return "session";
  if (/weekly|7-day|seven[- ]day/.test(text)) return "weekly";
  if (/\b(?:opus|sonnet|fable)\b/.test(text)) return "model";
  if (/monthly spend|spend limit|shared budget|\$0/.test(text)) return "spend";
  if (/monthly/.test(text)) return "monthly";
  if (/credit|extra usage|out of usage|allocation|seat type/.test(text)) return "credits";
  if (/rate limit/.test(text)) return "rate";
  return null;
}

const UNIT_MS: Readonly<Record<string, number>> = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 };

/** "2h 5m", "2 hours 13 minutes", "4 days 5 hours" → ms, else null. */
export function parseWait(text: string): number | null {
  let total = 0;
  let found = false;
  for (const match of text.matchAll(/(\d+)\s*(d(?:ays?)?|h(?:ours?|rs?)?|m(?:in(?:ute)?s?)?|s(?:ec(?:ond)?s?)?)\b/gi)) {
    const unit = match[2]![0]!.toLowerCase();
    total += Number(match[1]) * (UNIT_MS[unit] ?? 0);
    found = true;
  }
  return found && total > 0 ? total : null;
}

/**
 * The reply as a plan or usage-limit notice, or null. `at` (ISO, when the reply was written)
 * turns "resets in 2h 5m" into an instant; a clock time ("resets 4:10pm") stays as written: it
 * is the provider host's clock, which this reader may not share.
 */
export function planLimitReply(text: string | null | undefined, options: { readonly at?: string | null } = {}): Extract<ReplyMarker, { kind: "limit" }> | null {
  const trimmed = (text ?? "").trim();
  // One line, as the provider wrote it: a notice followed by anything else is the Bot talking.
  if (trimmed === "" || trimmed.length > MAX_NOTICE_CHARS || /[\r\n]/.test(trimmed)) return null;
  let found: { readonly provider: "claude" | "codex"; readonly groups: Readonly<Record<string, string | undefined>> } | null = null;
  for (const candidate of LIMIT_PATTERNS) {
    const match = candidate.pattern.exec(trimmed);
    if (match) {
      found = { provider: candidate.provider, groups: match.groups ?? {} };
      break;
    }
  }
  if (found === null) return null;
  const { groups } = found;
  const rule = found;
  const notice = trimmed;
  const window = limitWindow(notice);
  // Claude Code 1.x: the reset as epoch seconds after a bar.
  if (groups.epoch) return { kind: "limit", notice: notice.replace(/\|\d+$/, ""), provider: rule.provider, window, resets: null, resetAt: isoAt(Number(groups.epoch) * 1_000) };
  if (groups.wait) {
    const wait = parseWait(groups.wait);
    const atMs = options.at ? Date.parse(options.at) : Number.NaN;
    const resetAt = wait !== null && Number.isFinite(atMs) ? isoAt(atMs + wait) : null;
    return { kind: "limit", notice, provider: rule.provider, window, resets: `in ${groups.wait.trim()}`, resetAt };
  }
  return { kind: "limit", notice, provider: rule.provider, window, resets: groups.resets ? groups.resets.trim() : null, resetAt: null };
}

/** The reply's marker: a limit notice first (never the Bot's answer), then a failure, then quiet. */
export function replyMarker(text: string | null | undefined, options: { readonly at?: string | null; readonly closing?: boolean } = {}): ReplyMarker | null {
  return planLimitReply(text, options) ?? failureReply(text) ?? quietReply(text, { closing: options.closing === true });
}

/** "Hit plan limit · resets 4:10pm" (or "… · resets Fri 4:10 PM" when `formatReset` turns `resetAt` into words). */
export function planLimitLabel(marker: Extract<ReplyMarker, { kind: "limit" }>, formatReset?: (iso: string) => string): string {
  const when = marker.resetAt && formatReset ? formatReset(marker.resetAt) : marker.resets;
  return when ? `Hit plan limit · resets ${when}` : "Hit plan limit";
}

// ---------------------------------------------------------------- run outcomes

export type RunOutcomeKind =
  /** Still working (or waiting on you). */
  | "active"
  /** A quiet reply: nothing new. A success. */
  | "quiet"
  /** `[ROUTINE_FAILURE] <reason>`. */
  | "failed"
  /** The run failed in T3 (a provider error, an ACP failure). */
  | "error"
  /** A plan or usage limit stopped it (a limit notice as the reply, or T3's `usage_limit` error). */
  | "limit"
  /** Stopped by you, or cancelled. */
  | "stopped"
  /** Anything else that finished. */
  | "ok";

export interface RunOutcome {
  readonly kind: RunOutcomeKind;
  /** Why: the failure's reason, T3's error message, the limit notice. */
  readonly reason: string | null;
  /** For limits: when it resets, as written / as an instant. */
  readonly resets: string | null;
  readonly resetAt: string | null;
  /** The final reply's marker, when it has one. */
  readonly marker: ReplyMarker | null;
}

const ACTIVE_RUN = new Set(["preparing", "queued", "starting", "running", "waiting"]);

/**
 * One run's outcome from its status, its final reply and its failed error item (if any).
 * Precedence: a limit (notice or `usage_limit` error) > `[ROUTINE_FAILURE]` > T3's failure >
 * stopped > quiet > ok. A quiet reply in a failed run is not quiet: failures always show.
 */
export function runOutcome(input: {
  readonly status: string;
  readonly finalReply: string | null;
  readonly replyAt?: string | null;
  readonly error?: { readonly message: string; readonly failureClass: string; readonly resetAt: string | null } | null;
  /** Steps that failed in the run: a quiet reply then is not "nothing new". */
  readonly failedSteps?: number;
  /** A routine started the run: its reply may close with the token after a lead-in (`quietReply` `closing`). */
  readonly routine?: boolean;
}): RunOutcome {
  if (ACTIVE_RUN.has(input.status)) return { kind: "active", reason: null, resets: null, resetAt: null, marker: null };
  const marker = replyMarker(input.finalReply, { at: input.replyAt ?? null, closing: input.routine === true });
  if (marker?.kind === "limit") return { kind: "limit", reason: marker.notice, resets: marker.resets, resetAt: marker.resetAt, marker };
  if (input.error?.failureClass === "usage_limit") return { kind: "limit", reason: input.error.message, resets: null, resetAt: input.error.resetAt, marker };
  if (marker?.kind === "failure") return { kind: "failed", reason: marker.reason, resets: null, resetAt: null, marker };
  // A model this account can't use reads as the chat's card says it, never the provider's sentence.
  if (input.status === "failed" || input.status === "rolled_back") return { kind: "error", reason: modelUnavailable(input.error?.message) ? "model not available" : (input.error?.message ?? null), resets: null, resetAt: null, marker };
  if (input.status === "interrupted" || input.status === "cancelled") return { kind: "stopped", reason: null, resets: null, resetAt: null, marker };
  if (marker?.kind === "quiet" && (input.failedSteps ?? 0) === 0) return { kind: "quiet", reason: marker.note, resets: null, resetAt: null, marker };
  return { kind: "ok", reason: null, resets: null, resetAt: null, marker };
}
