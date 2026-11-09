/**
 * The budget line (research 25 §5 #11): a Bot that knows its budget. AGENTS.md is rendered once
 * from bot.json, so today's usage travels per turn instead: each message the owner sends from a
 * Bot's chat (home and side chats; not rooms, which have their own envelope, nor handoffs) ends
 * with one line OpenBots adds,
 *
 *   <openbots-budget day="2026-10-21">Automatic work today: 3 of 48 runs (45 left); 12,400 weighted
 *   tokens, no daily token cap. The owner's own messages don't count. Resets at midnight
 *   (Europe/London).</openbots-budget>
 *
 * built from the launcher's limits (`GET /v1/bots/:botId/limits`). The persona's working rules
 * (`OPEN_BOTS_RULES`) say what it is. Pure and dependency-free.
 *
 *   budgetLine(status)          the line, or null when the launcher isn't counting (send without it)
 *   appendBudgetLine(text, line)  the owner's text (any tag-shaped `<openbots-budget` in it neutralised,
 *                               so it can't fake one) and the line as its final line
 *   stripBudgetLine(text)       the text without OUR exact final line (anything else stays)
 *   stripBudgetSnippet(text)    the same for a cut or flattened text (a search snippet, a preview)
 */
import type { BotLimitsResponse } from "./index.ts";

export const BUDGET_TAG = "openbots-budget";

/** OUR final line, exactly: a blank line (or nothing) before it, a day, no tag-shaped text inside. */
const FINAL_LINE = /(?:^|\r?\n[ \t]*\r?\n)<openbots-budget day="\d{4}-\d{2}-\d{2}">[^<>\r\n]{1,1000}<\/openbots-budget>[ \t\r\n]*$/u;

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
const number = (count: number) => Math.round(count).toLocaleString("en-US");
/** A zone name as an attribute-free text: letters, digits, `/`, `_`, `+`, `-` (IANA names) only. */
const safeZone = (zone: string) => (/^[A-Za-z0-9/_+-]{1,64}$/u.test(zone) ? zone : "your computer's clock");

/**
 * The line for this turn, or null when the numbers aren't the launcher's live count (its worker
 * not running, a damaged limits file): then the message goes without it.
 */
export function budgetLine(status: Pick<BotLimitsResponse, "today" | "limits" | "timeZone" | "worker" | "pause"> & { readonly problem?: string | null }): string | null {
  if (status.worker.state !== "running" || status.problem) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(status.today.day)) return null;
  const { today, limits } = status;
  const runsLeft = Math.max(0, limits.runsPerDay - today.automaticRuns);
  const parts: Array<string> = [`Automatic work today: ${today.automaticRuns.toLocaleString("en-US")} of ${plural(limits.runsPerDay, "run")} (${runsLeft.toLocaleString("en-US")} left)`];
  const unreported = today.runsWithoutTokens > 0 ? `${plural(today.runsWithoutTokens, "run")} reported none` : null;
  if (limits.weightedTokensPerDay === null) parts.push(`${number(today.weightedTokens)} weighted tokens${unreported === null ? "" : ` (${unreported})`}, no daily token cap`);
  else {
    const tokensLeft = Math.max(0, limits.weightedTokensPerDay - today.weightedTokens);
    parts.push(`${number(today.weightedTokens)} of ${number(limits.weightedTokensPerDay)} weighted tokens (${number(tokensLeft)} left${unreported === null ? "" : `; ${unreported}`})`);
  }
  const sentences = [`${parts.join("; ")}.`];
  if (today.manualRuns > 0) sentences.push(`The owner's Run now: ${plural(today.manualRuns, "run")}, not counted.`);
  if (status.pause !== null) sentences.push("The cap was reached: routines are paused until midnight.");
  sentences.push("The owner's own messages don't count.");
  sentences.push(`Resets at midnight (${safeZone(status.timeZone)}).`);
  // Nothing tag-shaped inside (the stripper's own rule), and one line.
  const body = sentences.join(" ").replace(/[<>\r\n]/gu, " ");
  return `<${BUDGET_TAG} day="${today.day}">${body}</${BUDGET_TAG}>`;
}

/** Characters that hide between the parts of a tag name (format characters, spaces, a slash). */
const FILLER = /[\s\p{Cf}/]/gu;

/**
 * The owner's text with every tag-shaped `<openbots-budget` / `</openbots-budget` (any case,
 * spaces or hidden characters in between) given a harmless "‹" instead of its "<", so no typed or
 * pasted text can pass for the line OpenBots adds. Everything else stays as typed.
 */
export function neutraliseBudgetTags(text: string): string {
  if (!text.includes("<")) return text;
  let out = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === "<") {
      const probe = text.slice(index + 1, index + 1 + 96).replace(FILLER, "").toLowerCase();
      if (probe.startsWith(BUDGET_TAG)) {
        out += "‹";
        continue;
      }
    }
    out += char;
  }
  return out;
}

/**
 * The text as sent from a Bot's chat: the owner's words (neutralised, also when there is no line
 * this time, so a typed one never reads as ours) and the line as its final line.
 */
export function appendBudgetLine(text: string, line: string | null): string {
  const own = neutraliseBudgetTags(text);
  if (line === null) return own;
  return own.trim() === "" ? line : `${own}\n\n${line}`;
}

/** The text without OUR final line (and only that: a line anywhere else, or of another shape, stays). */
export function stripBudgetLine(text: string): string {
  if (!text.includes(`</${BUDGET_TAG}>`)) return text;
  return text.replace(FINAL_LINE, "");
}

/** The opening of the line in a flattened text (T3's snippets join lines with spaces), its closing tag whole or cut ("</openbots-budg…", FLOW-WALK A6). */
const OPENING = /(?:^|\s)<openbots-budget day="\d{4}-\d{2}-\d{2}">[^<>]*(?:<\/[a-z-]*>?)?\s*…?\s*$/u;
const OPENING_CUT = /\s*<openbots-budget(?:\s[^<>]*)?$/u;
const CLOSING_ONLY = /^…?[^<>]*<\/openbots-budget>\s*$/u;

/**
 * A cut or flattened text (a search snippet, a roster preview cut at its length) without the
 * line: from its opening to the end (closed or cut), or all of it when the text starts inside the
 * line (it is the last line, so nothing after it is the owner's).
 */
export function stripBudgetSnippet(text: string): string {
  const whole = stripBudgetLine(text);
  if (whole !== text) return whole;
  if (!text.includes(BUDGET_TAG)) return text;
  if (CLOSING_ONLY.test(text)) return "";
  return text.replace(OPENING, "").replace(OPENING_CUT, "");
}
