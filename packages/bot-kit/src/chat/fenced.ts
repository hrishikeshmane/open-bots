/**
 * Fenced blocks a Bot writes in its reply for the chat to show as cards (routine proposals,
 * `openbots-routine`; app requests, `openbots-app`): the reply without them, and each block's text
 * in the order written. No block has any power of its own: it is text until the owner's tap.
 *
 * While a reply streams, an unclosed block is cut from the text (it would flash JSON); once the
 * reply is done, an unclosed block is a card that says so (`json: null`). At most `max` blocks per
 * reply; the rest are dropped.
 */
export interface FencedBlock {
  /** Its place among the reply's blocks of this fence (0, 1, …): with the reply's item id, the card's identity. */
  readonly index: number;
  /** The block's text as written; null when the block wasn't closed. */
  readonly json: string | null;
}

export type FencedPart = { readonly kind: "text"; readonly text: string } | ({ readonly kind: "block" } & FencedBlock);

export interface FencedSplit {
  readonly text: string;
  readonly blocks: ReadonlyArray<FencedBlock>;
  readonly parts: ReadonlyArray<FencedPart>;
  /** A block is still being written (streaming): the card comes once it closes. */
  readonly drafting: boolean;
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

export function splitFenced(text: string, fence: string, options: { readonly streaming: boolean; readonly max: number }): FencedSplit {
  if (!text.includes(fence)) return { text, blocks: [], parts: text.trim() ? [{ kind: "text", text }] : [], drafting: false };
  const open = new RegExp(`^ {0,3}(\`{3,}|~{3,})${escape(fence)}[ \\t]*$`, "gm");
  const blocks: Array<FencedBlock> = [];
  const parts: Array<FencedPart> = [];
  const pushText = (value: string) => {
    const clean = value.replace(/\n{3,}/g, "\n\n").trim();
    if (clean) parts.push({ kind: "text", text: clean });
  };
  let out = "";
  let last = 0;
  let drafting = false;
  for (let start = open.exec(text); start !== null; start = open.exec(text)) {
    if (start.index < last) continue;
    const marker = start[1]!;
    const bodyStart = start.index + start[0].length + 1;
    const close = new RegExp(`^ {0,3}${marker[0] === "`" ? "`" : "~"}{${marker.length},}[ \\t]*$`, "gm");
    close.lastIndex = bodyStart;
    const end = close.exec(text);
    out += text.slice(last, start.index);
    pushText(text.slice(last, start.index));
    if (end === null) {
      // Not closed: still being written (or broken). Either way no card and no raw JSON.
      drafting = options.streaming;
      if (!options.streaming && blocks.length < options.max) {
        const block = { index: blocks.length, json: null };
        blocks.push(block);
        parts.push({ kind: "block", ...block });
      }
      last = text.length;
      break;
    }
    if (blocks.length < options.max) {
      const block = { index: blocks.length, json: text.slice(bodyStart, end.index).replace(/\r?\n$/, "") };
      blocks.push(block);
      parts.push({ kind: "block", ...block });
    }
    last = end.index + end[0].length;
    open.lastIndex = last;
  }
  out += text.slice(last);
  pushText(text.slice(last));
  return { text: out.replace(/\n{3,}/g, "\n\n").trim(), blocks, parts, drafting };
}

/** App requests (connectors/appRequest.ts): the fence, and how many cards one reply may carry. */
export const APP_REQUEST_FENCE = "openbots-app";
export const MAX_APP_REQUESTS_PER_REPLY = 2;

/** The reply without its app-request blocks (each one a card), and the blocks in order. Kept here, free of imports, for the feed. */
export function splitAppRequests(text: string, options: { readonly streaming: boolean }): FencedSplit {
  return splitFenced(text, APP_REQUEST_FENCE, { streaming: options.streaming, max: MAX_APP_REQUESTS_PER_REPLY });
}

/** Routine proposals (routines/proposal.ts): the fence, and how many cards one reply may carry. */
export const PROPOSAL_FENCE = "openbots-routine";
export const MAX_PROPOSALS_PER_REPLY = 3;
/** Handoffs (handoffs/block.ts): the fence; one per reply, and a second is read only to say it is one too many. */
export const HANDOFF_FENCE = "openbots-handoff";
export const MAX_HANDOFF_BLOCKS_READ = 2;

/** A part of a reply: its text, or one of the cards a Bot writes as a fenced block. */
export type ReplyPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "proposal"; readonly index: number; readonly json: string | null }
  | { readonly kind: "app"; readonly index: number; readonly json: string | null }
  /** `nested`: written inside another fence (a code block, another card's block): never used, and its card says so. */
  | { readonly kind: "handoff"; readonly index: number; readonly json: string | null; readonly nested: boolean };

export type ReplyHandoff = Extract<ReplyPart, { readonly kind: "handoff" }>;

export interface ReplyBlocks {
  /** The reply without its cards' blocks (unchanged when it names none of their fences). */
  readonly text: string;
  readonly parts: ReadonlyArray<ReplyPart>;
  /** The handoff parts, in order: what the launcher's worker reads. */
  readonly handoffs: ReadonlyArray<ReplyHandoff>;
  /** A card's block is still being written (streaming): its card comes once it closes. */
  readonly drafting: boolean;
}

type CardKind = "proposal" | "app" | "handoff";
const CARD_FENCES: ReadonlyArray<readonly [kind: CardKind, fence: string, max: number]> = [
  ["proposal", PROPOSAL_FENCE, MAX_PROPOSALS_PER_REPLY],
  ["app", APP_REQUEST_FENCE, MAX_APP_REQUESTS_PER_REPLY],
  ["handoff", HANDOFF_FENCE, MAX_HANDOFF_BLOCKS_READ],
];
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/u;
const CARD_INFO = new RegExp(`^(${CARD_FENCES.map(([, fence]) => escape(fence)).join("|")})[ \\t]*$`);

/** A line that opens a fence (CommonMark: a backtick fence's info string has no backtick): its marker and info. */
function fenceOpening(line: string): { readonly char: string; readonly length: number; readonly info: string } | null {
  const match = FENCE_LINE.exec(line);
  if (match === null) return null;
  const marker = match[1]!;
  const info = match[2]!;
  if (marker[0] === "`" && info.includes("`")) return null;
  return { char: marker[0]!, length: marker.length, info };
}
const closesFence = (line: string, open: { readonly char: string; readonly length: number }) => new RegExp(`^ {0,3}${open.char === "`" ? "`" : "~"}{${open.length},}[ \\t]*$`, "u").test(line);
function cardKindOf(info: string): CardKind | null {
  const match = CARD_INFO.exec(info);
  return match === null ? null : (CARD_FENCES.find(([, fence]) => fence === match[1])?.[0] ?? null);
}
/** How many handoff fences are written among a fence's lines. */
const nestedHandoffs = (body: ReadonlyArray<string>) => body.filter((line) => cardKindOf(fenceOpening(line)?.info ?? "") === "handoff").length;

/**
 * Every card block of a reply, in one pass that knows Markdown's fences: the ONE reading the feed
 * (the cards the owner sees) and the launcher's worker (the handoffs it records) share, so the two
 * can't disagree about what a reply holds. A card's fence opens a block only outside every other
 * fence: one written inside a code block or inside another card's block is no block, and a handoff
 * there is a `nested` part (its card says it wasn't used; the worker never records it). Per kind at
 * most its max per reply (the rest are dropped). While a reply streams, an unclosed card block is
 * cut from the text (it would flash JSON); once the reply is done, an unclosed one is a card that
 * says so (`json: null`).
 */
export function replyBlocks(text: string, options: { readonly streaming: boolean }): ReplyBlocks {
  if (!CARD_FENCES.some(([, fence]) => text.includes(fence))) {
    return { text, parts: text.trim() ? [{ kind: "text", text }] : [], handoffs: [], drafting: false };
  }
  const lines = text.split("\n");
  const parts: Array<ReplyPart> = [];
  const texts: Array<string> = [];
  const counts: Record<CardKind, number> = { proposal: 0, app: 0, handoff: 0 };
  let pending: Array<string> = [];
  const flush = () => {
    const clean = pending.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    if (clean) {
      parts.push({ kind: "text", text: clean });
      texts.push(clean);
    }
    pending = [];
  };
  const card = (kind: CardKind, json: string | null, nested = false) => {
    const index = counts[kind];
    if (index >= CARD_FENCES.find(([candidate]) => candidate === kind)![2]) return;
    counts[kind] += 1;
    parts.push(kind === "handoff" ? { kind, index, json, nested } : { kind, index, json });
  };
  let drafting = false;
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!;
    const open = fenceOpening(line);
    if (open === null) {
      pending.push(line);
      at += 1;
      continue;
    }
    let end = at + 1;
    while (end < lines.length && !closesFence(lines[end]!, open)) end += 1;
    const closed = end < lines.length;
    const body = lines.slice(at + 1, end);
    const kind = cardKindOf(open.info);
    if (kind === null) {
      // A code block (or any other fence) stays text, as Markdown shows it; a handoff inside it is refused after it.
      pending.push(...lines.slice(at, closed ? end + 1 : end));
      const nested = nestedHandoffs(body);
      if (nested > 0) {
        flush();
        for (let count = 0; count < nested; count += 1) card("handoff", null, true);
      }
      at = closed ? end + 1 : end;
      continue;
    }
    flush();
    if (!closed) {
      // Not closed: still being written (or broken). Either way no raw JSON, and the rest of the reply goes with it.
      drafting = options.streaming;
      if (!options.streaming) card(kind, null);
      break;
    }
    card(kind, body.join("\n"));
    for (let count = nestedHandoffs(body); count > 0; count -= 1) card("handoff", null, true);
    at = end + 1;
  }
  flush();
  return { text: texts.join("\n\n"), parts, handoffs: parts.filter((part): part is ReplyHandoff => part.kind === "handoff"), drafting };
}
