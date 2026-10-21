/**
 * A Bot's reply as plain words to read aloud. The cards a reply carries as fenced blocks (routine
 * proposals `openbots-routine`, app requests `openbots-app`, handoffs `openbots-handoff`) are read
 * by `replyBlocks`, the one reading the chat's feed uses (chat/fenced.ts, on the same fences as
 * `splitFenced`), and each becomes one short sentence; nothing in a card's block is ever spoken.
 * Code blocks and tables are only named; links read as their text, images as their alt text, bare
 * URLs as "a link"; Markdown marks (headings, bullets, emphasis, inline code) are dropped.
 *
 * `speakableChunks` cuts the words into pieces of at most `max` characters, at sentence ends
 * first (browsers cut a long utterance short). Pure: no DOM.
 */
import { replyBlocks, type ReplyPart } from "../chat/fenced.ts";

export const CODE_BLOCK_SENTENCE = "There's a code block on screen.";
export const TABLE_SENTENCE = "There's a table on screen.";
export const CARD_SENTENCE = "There's a card on screen for you.";

type CardPart = Exclude<ReplyPart, { readonly kind: "text" }>;
type CardGroup = "proposal" | "app" | "handoff" | "other";

function cardGroup(part: CardPart): CardGroup {
  if (part.json === null) return "other";
  if (part.kind === "handoff") return part.nested ? "other" : "handoff";
  return part.kind;
}

/** The sentence for `count` cards of one kind, side by side. */
export function cardSentence(group: CardGroup, count: number): string {
  const many = count > 1;
  switch (group) {
    case "proposal":
      return many ? `There are ${count} routines on screen for you to set up.` : "There's a routine on screen for you to set up.";
    case "app":
      return many ? `There are ${count} cards on screen asking to connect apps.` : "There's a card on screen asking to connect an app.";
    case "handoff":
      return many ? `There are ${count} cards on screen for you.` : "There's a card on screen to pass this to another Bot.";
    case "other":
      return many ? `There are ${count} cards on screen for you.` : CARD_SENTENCE;
  }
}

const TERMINAL = /[.!?:;…]["'”’)\]]*$/u;
const sentence = (text: string) => (TERMINAL.test(text) ? text : `${text}.`);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>]+/giu;

/** One line or paragraph's inline Markdown as plain words. */
export function plainInline(text: string): string {
  let out = text;
  // Inline code: its text, without the marks.
  out = out.replace(/(`+)([\s\S]*?[^`])\1(?!`)/gu, (_, __, code: string) => code.trim());
  // Images: their alt text (or nothing); links: their text. Inline and reference forms.
  out = out.replace(/!\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/gu, (_, alt: string) => alt.trim());
  out = out.replace(/!\[([^\]]*)\]\[[^\]]*\]/gu, (_, alt: string) => alt.trim());
  out = out.replace(/\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)/gu, "$1");
  out = out.replace(/\[([^\]]+)\]\[[^\]]*\]/gu, "$1");
  out = out.replace(/\[\^[^\]]+\]/gu, "");
  // Autolinks and bare URLs: "a link" (a trailing full stop or comma stays).
  out = out.replace(/<(?:https?|mailto):[^>\s]+>/giu, "a link");
  out = out.replace(/<\/?[A-Za-z][^>]*>/gu, "");
  out = out.replace(URL_RE, (url: string) => `a link${/[.,;:!?)'"]+$/u.exec(url)?.[0] ?? ""}`);
  // Emphasis and strikethrough.
  out = out.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/gu, "$2");
  out = out.replace(/~~(?=\S)([\s\S]*?\S)~~/gu, "$1");
  out = out.replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?![\w*])/gu, "$1$2");
  out = out.replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/gu, "$1$2");
  // Backslash escapes and the common entities.
  out = out.replace(/\\([\\`*_{}[\]()#+\-.!|~>])/gu, "$1");
  out = out.replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/gu, (_, name: string) => ENTITIES[name] ?? "");
  return out.replace(/\s+/gu, " ").trim();
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/u;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/u;
const HEADING = /^ {0,3}#{1,6}(?:\s+(.*?))?(?:\s+#+)?\s*$/u;
const SETEXT = /^ {0,3}(=+|-+)\s*$/u;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/u;
const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/u;
const REFERENCE = /^ {0,3}\[[^\]]+\]:\s*\S/u;

/** A reply's text (no card blocks in it) as spoken units, each a sentence or a few. */
function markdownUnits(text: string): Array<string> {
  const lines = text.split(/\r?\n/u).map((line) => line.replace(/^ {0,3}(?:> ?)+/u, ""));
  const units: Array<string> = [];
  let paragraph: Array<string> = [];
  const flush = () => {
    const words = plainInline(paragraph.join(" "));
    if (words) units.push(sentence(words));
    paragraph = [];
  };
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!;
    if (!line.trim()) {
      flush();
      at += 1;
      continue;
    }
    const fence = FENCE_OPEN.exec(line);
    if (fence) {
      flush();
      const marker = fence[1]!;
      const close = new RegExp(`^ {0,3}${marker[0] === "`" ? "`" : "~"}{${marker.length},}\\s*$`, "u");
      let end = at + 1;
      while (end < lines.length && !close.test(lines[end]!)) end += 1;
      units.push(CODE_BLOCK_SENTENCE);
      at = end + 1;
      continue;
    }
    if (line.includes("|") && at + 1 < lines.length && TABLE_DELIMITER.test(lines[at + 1]!) && lines[at + 1]!.includes("-")) {
      flush();
      at += 2;
      while (at < lines.length && lines[at]!.trim() && lines[at]!.includes("|")) at += 1;
      units.push(TABLE_SENTENCE);
      continue;
    }
    if (paragraph.length > 0 && SETEXT.test(line)) {
      flush();
      at += 1;
      continue;
    }
    if (RULE.test(line) || REFERENCE.test(line)) {
      flush();
      at += 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      paragraph = [heading[1] ?? ""];
      flush();
      at += 1;
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      flush();
      paragraph = [item[1]!];
      at += 1;
      continue;
    }
    paragraph.push(line.trim());
    at += 1;
  }
  flush();
  return units;
}

/** A reply in plain words to speak: cards, code blocks and tables named in one short sentence each. */
export function speakableText(markdown: string): string {
  const units: Array<string> = [];
  let run: { group: CardGroup; count: number } | null = null;
  const endRun = () => {
    if (run !== null) units.push(cardSentence(run.group, run.count));
    run = null;
  };
  for (const part of replyBlocks(markdown, { streaming: false }).parts) {
    if (part.kind === "text") {
      endRun();
      units.push(...markdownUnits(part.text));
      continue;
    }
    const group = cardGroup(part);
    if (run !== null && run.group === group) run.count += 1;
    else {
      endRun();
      run = { group, count: 1 };
    }
  }
  endRun();
  return units.join(" ");
}

/** Pieces joined by spaces, each pack at most `max` characters. */
function pack(pieces: ReadonlyArray<string>, max: number): Array<string> {
  const out: Array<string> = [];
  let current = "";
  for (const piece of pieces) {
    if (!current) current = piece;
    else if (current.length + 1 + piece.length <= max) current = `${current} ${piece}`;
    else {
      out.push(current);
      current = piece;
    }
  }
  if (current) out.push(current);
  return out;
}

function splitLong(text: string, max: number): Array<string> {
  if (text.length <= max) return [text];
  const clauses = text.split(/(?<=[,;:])\s+/u);
  if (clauses.length > 1) return pack(clauses.flatMap((clause) => splitLong(clause, max)), max);
  const words = text.split(" ");
  if (words.length > 1) return pack(words.flatMap((word) => splitLong(word, max)), max);
  const out: Array<string> = [];
  for (let at = 0; at < text.length; at += max) out.push(text.slice(at, at + max));
  return out;
}

/**
 * Spoken text in pieces of at most `max` characters (at least 20): whole sentences together where
 * they fit, a long sentence cut at commas, then at spaces.
 */
export function speakableChunks(text: string, max = 200): Array<string> {
  const limit = Math.max(20, Math.floor(max));
  const clean = text.replace(/\s+/gu, " ").trim();
  if (!clean) return [];
  const sentences = clean.split(/(?<=[.!?…]["'”’)\]]*)\s+/u);
  return pack(sentences.flatMap((s) => splitLong(s, limit)), limit);
}
