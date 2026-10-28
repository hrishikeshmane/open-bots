/**
 * Whether a Bot's reply hands the next step back to you (research 28 §5 item 1, after T3 Tots'
 * `asks_you()`): it ends in a question, or its last sentence says a hand-back phrase ("your call",
 * "ready when you…", "let me know", "shall I", "do you want me to"…). The stock closer ("let me
 * know if you need anything else") and a negated phrase ("I don't need your input") never count. The roster and
 * `openbots status --bots` then say it waits on you even with no card open; a reply-ready push says
 * "is waiting on you".
 *
 * Only the reply's own prose counts: fenced, indented and inline code, headings, quoted lines
 * (`> …`) and quoted text ("…", “…”, '…') are left out first, so a question it quotes, a heading
 * ("What's next?") or a script's prompt is no hand-back.
 */

/** Hand-back phrases, lowercase, matched as whole words (T3 Tots' closers plus the owner's list). */
export const HAND_BACK_PHRASES: ReadonlyArray<string> = Object.freeze([
  "your call",
  "up to you",
  "ready when you",
  "when you say so",
  "your go-ahead",
  "need your",
  "decisions for you",
  "let me know",
  "shall i",
  "should i",
  "do you want me to",
  "would you like me to",
  "want me to",
  "over to you",
  "waiting for your",
]);

const PHRASES = new RegExp(`(?<![\\p{L}\\p{N}])(?:${HAND_BACK_PHRASES.map((phrase) => phrase.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/ /gu, "\\s+")).join("|")})(?![\\p{L}\\p{N}])`, "iu");
/** "…if you need anything (else)", "…if you have any questions": a closer, not a hand-back. */
const STOCK_CLOSER = /\bif\s+you\s+(?:need|want|have)\s+any(?:thing)?\b/iu;
/** A phrase said in the negative ("don't need your", "no need for your"). */
const NEGATED = /\b(?:don't|do\s+not|doesn't|does\s+not|won't|will\s+not|no\s+longer|not|never)\s+$/iu;
const LIST_ITEM = /^(?:[-*+]|\d+[.)])\s+/u;
/** What may follow a closing question mark: emphasis, a bracket, a quote mark, spaces. */
const TRAILING = /[\s*_`)\]"'”’]+$/u;

/** The reply's own words: no code, no quoted lines, no quoted text. */
export function ownProse(text: string): ReadonlyArray<string> {
  const lines: Array<string> = [];
  let fence: string | null = null;
  for (const raw of text.split(/\r?\n/u)) {
    const opener = /^\s{0,3}(`{3,}|~{3,})/u.exec(raw)?.[1] ?? null;
    if (fence !== null) {
      if (opener !== null && opener[0] === fence[0] && opener.length >= fence.length) fence = null;
      continue;
    }
    if (opener !== null) {
      fence = opener;
      continue;
    }
    // A quoted line, a heading, an indented code block.
    if (/^\s*>/u.test(raw) || /^\s{0,3}#{1,6}\s/u.test(raw) || /^(?: {4}|\t)/u.test(raw)) continue;
    const line = raw
      .replace(/`[^`\n]*`/gu, " ")
      .replace(/“[^”\n]*”|"[^"\n]*"|‘[^’\n]*’|(?<![\p{L}\p{N}])'[^'\n]*'(?![\p{L}\p{N}])/gu, " ")
      .trim();
    if (line !== "") lines.push(line);
  }
  return lines;
}

/** True when the reply's last words ask you, or it hands a decision back (see the module comment). */
export function asksYou(text: string | null | undefined): boolean {
  if (typeof text !== "string" || text.trim() === "") return false;
  const lines = ownProse(text);
  if (lines.length === 0) return false;
  // A question followed only by its options (a list) still ends the reply.
  let last = lines.length - 1;
  while (last > 0 && LIST_ITEM.test(lines[last]!)) last -= 1;
  // Its last two lines, as T3 Tots reads them ("Should I send it?" then "Thanks!").
  if ([lines[last], lines[last - 1]].some((line) => line !== undefined && line.replace(TRAILING, "").endsWith("?"))) return true;
  return handsBack(lastSentence(lines.slice(0, last + 1).join(" ")));
}

/** The text's last sentence (a period, "!" or "?" followed by a space ends one). */
export function lastSentence(text: string): string {
  const sentences = text.trim().split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"'“‘(])/u);
  return sentences.at(-1) ?? "";
}

/** A hand-back phrase in this sentence, not negated, and not the stock closer. */
function handsBack(sentence: string): boolean {
  if (STOCK_CLOSER.test(sentence)) return false;
  const global = new RegExp(PHRASES.source, "giu");
  for (const match of sentence.matchAll(global)) if (!NEGATED.test(sentence.slice(0, match.index))) return true;
  return false;
}
