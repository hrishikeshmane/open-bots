/**
 * Whether a Bot's reply hands the next step back to you (research 28 §5 item 1, after T3 Tots'
 * `asks_you()`). Read like a person reads the end of a message:
 *
 *   1. only the reply's own prose: fenced, indented and inline code, headings, quoted lines
 *      (`> …`) and quoted text ("…", “…”, '…') are left out, and a list after the last line of
 *      prose (a question's options) is skipped;
 *   2. split into sentences (a line break or ". ", "! ", "? " ends one);
 *   3. trailing sign-offs are dropped: thanks, cheers, "let me know if…", "if you have any
 *      questions…", "(Any questions?)", "anything else?", "happy to help", "hope this helps"…;
 *   4. the LAST sentence left counts only when it is a direct ask or offer addressed to you: a
 *      question that opens like one ("Want me to…?", "Should I…?", "Shall I…?", "Do you want…?",
 *      "Which…?", "Can you…?", "Does that work?") or speaks to you ("…for you?"), an offer even
 *      without its "?" ("Shall I book it."), or a hand-back phrase ("your call", "ready when you
 *      are", "I need your OK", "let me know which…"), never negated ("I don't need your input").
 *
 * A reply that carries an `openbots-handoff` block (one of its own, not one quoted inside another fence) never counts: its ask is the handoff card, which
 * the ledger counts while it waits (status `needsYou` `handoffs`), and once the owner sends it the
 * Bot waits on the other Bot, not on you (QA 0.6.0-alpha.12: "Nothing goes out until you say so."
 * under a handoff kept the sender in the tab's count after Send).
 *
 * The roster and `openbots status --bots` then say it waits on you even with no card open; a
 * reply-ready push says "is waiting on you". Pure.
 */

import { replyBlocks } from "../chat/fenced.ts";

/** Hand-back phrases that count anywhere in the last sentence, lowercase, matched as whole words. */
export const HAND_BACK_PHRASES: ReadonlyArray<string> = Object.freeze([
  "your call",
  "up to you",
  "ready when you",
  "when you say so",
  "your go-ahead",
  "over to you",
  "waiting for your",
  "waiting on your",
  "decisions for you",
  "do you want me to",
  "would you like me to",
  "you'd like me to",
  "you would like me to",
  "want me to",
  "shall i",
  "should i",
]);

const words = (list: ReadonlyArray<string>) => list.map((phrase) => phrase.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/ /gu, "\\s+")).join("|");
const PHRASES = new RegExp(`(?<![\\p{L}\\p{N}])(?:${words(HAND_BACK_PHRASES)}|need\\s+your\\s+(?:ok|okay|go-ahead|input|decision|approval|answer|sign-off|say|confirmation|call|pick|choice|yes)|(?:let\\s+me\\s+know|tell\\s+me)\\s+(?:which|what|when|where|whether|how|who)|needs?\\s+you\\b(?!\\s+to\\s+know)|needs?\\s+(?:one|a|an|two|three|a\\s+quick)\\s+(?:decision|answer|choice|call|pick|reply|yes|ok|okay|go-ahead)|(?:left|leave|leaving)\\s+(?:it|that|this|them|the\\s+\\w+)\\s+for\\s+you|until\\s+you\\s+(?:approve|confirm|say\\s+so|ok|okay|decide|pick|reply|answer)|whenever\\s+you\\s+are|whenever\\s+you're\\s+ready|when\\s+you're\\s+ready)(?![\\p{L}\\p{N}])`, "giu");
/** A phrase said in the negative ("don't need your", "no need for your"). */
const NEGATED = /\b(?:don't|do\s+not|doesn't|does\s+not|won't|will\s+not|no\s+longer|not|never|nothing|nobody|no\s+one)\s+$/iu;
const LIST_ITEM = /^(?:[-*+]|\d+[.)])\s+/u;
/** Emphasis, brackets, quote marks and spaces around a sentence. */
const EDGES_START = /^[\s*_`(\["'“‘]+/u;
const EDGES_END = /[\s*_`)\]"'”’]+$/u;
/** Small openers before the ask itself ("So, want me to…?", "OK, should I…?"). */
const LEAD_IN = /^(?:(?:so|ok|okay|also|and|but|then|now|alright|great|done)\b[,.!:;]?\s+)+/iu;

/** A trailing sign-off: a sentence that closes the message and asks for nothing in particular. */
const SIGN_OFFS: ReadonlyArray<RegExp> = [
  /^(?:many\s+|big\s+)?thanks\b/iu,
  /^thank\s+you\b/iu,
  /^(?:thx|ty|cheers|best|regards|best\s+regards|kind\s+regards|warm\s+regards|all\s+the\s+best|take\s+care)\b/iu,
  /^(?:talk|speak|chat)\s+(?:soon|later)\b/iu,
  /^(?:have|enjoy)\s+(?:a|an|your|the\s+rest\s+of\s+your)\b.*\b(?:day|week|weekend|evening|morning|afternoon|night|one)\b/iu,
  /^(?:i\s+)?hope\s+(?:this|that|it)\s+helps\b/iu,
  /^(?:(?:i'm|i\s+am|always)\s+)?(?:happy|glad)\s+to\s+help\b/iu,
  /^glad\s+(?:i\s+could|to)\s+help\b/iu,
  // "Let me know if you have questions", "…if you'd like any changes", "Feel free to reach out if…": but not "…if you want me to send it".
  /^(?:(?:just\s+)?(?:let\s+me\s+know|tell\s+me|say\s+the\s+word|shout|ping\s+me|give\s+me\s+a\s+shout|reach\s+out)|feel\s+free\s+to\b.*?)\s+(?:if|whenever|when|should)\b(?!.*\bme\s+to\b)/iu,
  /^feel\s+free\s+to\b(?!.*\bme\s+to\b)/iu,
  /^if\s+you\s+(?:have|need|want|'d\s+like|would\s+like|'re\s+curious|run\s+into)\b(?!.*\bme\s+to\b)/iu,
  /^(?:any|other|more|further)\s+questions\b/iu,
  /^questions\??$/iu,
  // "Anything else (you want me to look at)?", "Is there anything else…": the stock closer, as a question too.
  /^(?:is\s+there\s+)?anything\s+else\b/iu,
  /^(?:no\s+rush|no\s+hurry|take\s+your\s+time)\b/iu,
  /^(?:i'm|i\s+am)\s+(?:here|around|available)\b(?!.*\bme\s+to\b)/iu,
];

/** A question that opens like an ask or an offer to you. */
const ASK_OPENER = /^(?:want|wanna|do\s+you|did\s+you|would\s+you|could\s+you|can\s+you|will\s+you|are\s+you|have\s+you|shall|should|can\s+i|may\s+i|could\s+i|which|what\s+(?:would|should|do)\s+you|how\s+(?:would|should|do)\s+you|when\s+(?:would|should|do|can)\s+you|where\s+(?:would|should|do)\s+you|is\s+(?:it|that|this)\s+(?:ok|okay|alright|all\s+right|fine|good)|does\s+(?:that|this|it)\s+(?:work|sound|look)|sounds?\s+good|ok|okay|good\s+to\s+go|ready|any\s+preference|prefer|go\s+ahead)\b/iu;
/** A sentence that tells the owner the step that waits on them. */
const OWNER_STEP = /^(?:please\s+)?(?:approve|confirm|allow|answer|pick|choose|decide|review)\s+(?:the|this|that|it|one|which|whether|between)\b/iu;
/** A question that speaks to you. */
const TO_YOU = /(?<![\p{L}\p{N}])(?:you|your|yours)(?![\p{L}\p{N}])/iu;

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

/** True when the reply's last sentence, after its sign-offs, asks you (see the module comment). */
export function asksYou(text: string | null | undefined): boolean {
  if (typeof text !== "string" || text.trim() === "") return false;
  // Its handoff card asks (an unclosed block too: a preview may cut the reply inside it). One only
  // shown inside another fence is no card (`nested`, as the feed and the worker read it, review R1).
  if (replyBlocks(text, { streaming: false }).handoffs.some((part) => !part.nested)) return false;
  const lines = ownProse(text);
  // A question followed only by its options (a list) still ends the reply.
  let last = lines.length - 1;
  while (last > 0 && LIST_ITEM.test(lines[last]!)) last -= 1;
  const sentences = lines.slice(0, last + 1).flatMap(splitSentences);
  while (sentences.length > 0 && isSignOff(sentences.at(-1)!)) sentences.pop();
  const final = sentences.at(-1);
  return final !== undefined && asksDirectly(final);
}

/** A line's sentences, each without its emphasis, brackets and quote marks. */
export function splitSentences(line: string): Array<string> {
  return line
    .split(/(?<=[.!?…])\s+/u)
    .map((sentence) => sentence.replace(LIST_ITEM, "").replace(EDGES_START, "").replace(EDGES_END, "").trim())
    .filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));
}

/** The text's last sentence. */
export const lastSentence = (text: string): string => splitSentences(text.trim()).at(-1) ?? "";

const isSignOff = (sentence: string): boolean => {
  const bare = sentence.replace(LEAD_IN, "");
  return SIGN_OFFS.some((pattern) => pattern.test(bare));
};

/** A direct ask or offer addressed to the owner. */
function asksDirectly(sentence: string): boolean {
  const bare = sentence.replace(LEAD_IN, "");
  if (bare.endsWith("?") && (ASK_OPENER.test(bare) || TO_YOU.test(bare))) return true;
  // An imperative to the owner about the waiting step ("Approve the card above and I'll send it").
  if (OWNER_STEP.test(bare)) return true;
  for (const match of bare.matchAll(PHRASES)) if (!NEGATED.test(bare.slice(0, match.index))) return true;
  return false;
}
