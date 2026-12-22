/**
 * Another Bot's answer, as the owner reads it (security r4, design review: "stop chasing GFM"): a
 * SAFE SUBSET of Markdown, complete by construction. Pure; bot-ui `PeerMarkdown` draws the blocks.
 *
 * Supported: paragraphs and line breaks; **bold** and _italic_ (a single `*` is never emphasis,
 * and the flanking is stricter than CommonMark's, so a command keeps every star: see `opens`); `inline code`; fenced code
 * blocks (```, ~~~), their info string shown as a line of plain text above the code; bullet and
 * ordered lists, ordered items keeping the source's own numbers ("10.", "3)"), lazy lines and
 * tab-indented sublists; blockquotes, with lazy lines; ATX headings (`#` … `######`, a closing
 * sequence too); `---` and `***` as a divider; links `[text](address)`, always "text (address)".
 * Quotes and lists nest at most PEER_MAX_DEPTH deep, emphasis too: deeper is drawn as its source.
 *
 * Everything else is shown literally as its source: tables, footnotes, definitions, HTML and
 * comments, images, setext headings and rules, directives, entities (`&amp;` stays `&amp;`),
 * escapes, autolinks. A line that starts one of those (`|`, `<`, `[^`, `[label]:`, `![`, `::`, a
 * rule or a setext underline) is a `literal` block, drawn in monospace; anything else unsupported
 * is ordinary text.
 *
 * THE INVARIANT: every character of the answer is either displayed, or is a syntax marker of a
 * supported construct (`#` and the spaces after it, a heading's closing `#`s, `>`, a bullet, a
 * divider's `-` or `*`, the `**` of bold or the `_` of italic, the backticks of a code span or a
 * fence and its closing line, a link's `[`, `](` and `)`). A run of 4 or more spaces or tabs is a
 * chip, so no gap can push words out of view (`gapSegments`). `peerMarkdownCovers`
 * checks it as defence in depth: the answer's tokens must appear IN ORDER in the drawn text, else
 * the answer is drawn as plain text (`plain`). Marks `peerText` left are atoms: no syntax sees
 * inside one (they are placeholders while parsing; `PeerText` segments carry them back).
 */
import { peerSegments } from "./envelope.ts";

/** A run of text as drawn: plain text, or one of `peerText`'s marks (a chip); `gap`: a chip for a run of 4+ spaces or tabs (it reads as a space). */
export type PeerText = ReadonlyArray<{ readonly text: string; readonly mark: boolean; readonly gap?: boolean }>;

export type PeerInline =
  | { readonly kind: "text"; readonly text: PeerText }
  | { readonly kind: "strong"; readonly children: ReadonlyArray<PeerInline> }
  | { readonly kind: "em"; readonly children: ReadonlyArray<PeerInline> }
  | { readonly kind: "code"; readonly text: PeerText }
  | { readonly kind: "link"; readonly children: ReadonlyArray<PeerInline>; readonly address: PeerText }
  | { readonly kind: "break" };

export interface PeerListItem {
  /** An ordered item's own marker as written ("10.", "3)"); a bullet's is null. */
  readonly marker: string | null;
  readonly children: ReadonlyArray<PeerBlock>;
}

export type PeerBlock =
  | { readonly kind: "paragraph"; readonly inlines: ReadonlyArray<PeerInline> }
  /** Lines of a construct the subset doesn't draw (a table, HTML, a definition…): their source. */
  | { readonly kind: "literal"; readonly text: PeerText }
  | { readonly kind: "heading"; readonly level: number; readonly inlines: ReadonlyArray<PeerInline> }
  | { readonly kind: "code"; readonly info: PeerText; readonly text: PeerText }
  | { readonly kind: "quote"; readonly children: ReadonlyArray<PeerBlock> }
  | { readonly kind: "list"; readonly ordered: boolean; readonly items: ReadonlyArray<PeerListItem> }
  /** A thematic break (`---`, `***`): a divider. */
  | { readonly kind: "rule" }
  /** The fallback: the whole answer as plain text. */
  | { readonly kind: "plain"; readonly text: PeerText };

// ---- marks as atoms ------------------------------------------------------------------------------

/** U+2063 (INVISIBLE SEPARATOR) never survives `peerText` (it is marked), so no answer holds one. */
const HOLE = "\u2063";
const HOLES = /\u2063(\d+)\u2063/gu;

function setAside(text: string): { readonly text: string; readonly marks: ReadonlyArray<string> } {
  const marks: Array<string> = [];
  const out = peerSegments(text)
    .map((segment) => {
      if (!segment.mark) return segment.text;
      marks.push(segment.text);
      return `${HOLE}${marks.length - 1}${HOLE}`;
    })
    .join("");
  return { text: out, marks };
}

// ---- gaps --------------------------------------------------------------------------------------------

/**
 * A run of 4 or more spaces or tabs is a chip ("⟦300 spaces⟧"), so no gap can push words out of
 * view (security r6). In code, a line's leading indentation up to CODE_INDENT columns is drawn as
 * it is (that is code's shape, and it can't push anything off a phone's screen).
 */
const GAP = /[ \t]{4,}/gu;
const CODE_INDENT = 24;
const gapMark = (gap: string) => {
  const what = /^ +$/u.test(gap) ? "spaces" : /^\t+$/u.test(gap) ? "tabs" : "spaces and tabs";
  return `⟦${gap.length} ${what}⟧`;
};
/** `value` (no marks in it) with its gaps as chips; `code`: its lines' indentation kept. */
export function gapSegments(value: string, options: { readonly code?: boolean } = {}): PeerText {
  const out: Array<{ text: string; mark: boolean; gap?: boolean }> = [];
  let last = 0;
  for (const match of value.matchAll(GAP)) {
    const lineStart = match.index === 0 || value[match.index - 1] === "\n";
    if (options.code === true && lineStart && match[0].replace(/\t/gu, "    ").length <= CODE_INDENT) continue;
    if (match.index > last) out.push({ text: value.slice(last, match.index), mark: false });
    out.push({ text: gapMark(match[0]), mark: true, gap: true });
    last = match.index + match[0].length;
  }
  if (last < value.length) out.push({ text: value.slice(last), mark: false });
  return out;
}

/** `peerText`'s output as drawn runs: its marks, and its gaps, as chips (plain text, a task, a context). */
export function peerRuns(text: string, options: { readonly code?: boolean } = {}): PeerText {
  return peerSegments(text).flatMap((segment) => (segment.mark ? [segment] : gapSegments(segment.text, options)));
}

// ---- inline ----------------------------------------------------------------------------------------

const LINK = /^\[([^[\]\n]+)\]\(([^\s()<>]+)\)/u;
/** Nesting deeper than this (quotes, lists, emphasis) is drawn as its source: nothing deep can throw. */
export const PEER_MAX_DEPTH = 6;

const LETTER = /^\p{L}$/u;
const WORDISH = /^[\p{L}\p{N}_]$/u;
const PUNCT = /^[\p{P}\p{S}]$/u;
const SPACE = /^\s$/u;
const before = (text: string, at: number) => Array.from(text.slice(Math.max(0, at - 2), at)).at(-1);
const after = (text: string, at: number) => {
  const point = text.codePointAt(at);
  return point === undefined ? undefined : String.fromCodePoint(point);
};
/** Next to a delimiter, a character that lets it act: whitespace, the edge, or punctuation other than `/`, `*` or a word's. */
const free = (char: string | undefined) => char === undefined || SPACE.test(char) || (PUNCT.test(char) && char !== "/" && char !== "*" && !WORDISH.test(char));
/**
 * Emphasis, stricter than CommonMark's (security r5, r6: a command keeps every star): bold is
 * `**x**`, italic `_x_`, and a single `*` is never emphasis. A delimiter opens only before a
 * letter, after whitespace, the edge or punctuation other than `/`, `*` or `_`; it closes only after
 * a character that isn't whitespace, `/`, `*` or `_`, before whitespace, the edge or such punctuation. A glob after a slash,
 * a recursive glob, Python's star arguments, `3*4*5`, a star inside a word and a run of three
 * stay as written (the tests hold the reviewer's commands).
 */
const opens = (text: string, at: number, length: number) => LETTER.test(after(text, at + length) ?? "") && free(before(text, at));
const closes = (text: string, at: number, length: number) => {
  const last = before(text, at);
  return last !== undefined && !SPACE.test(last) && last !== "/" && last !== "*" && last !== "_" && free(after(text, at + length));
};
const delimiterRun = (text: string, at: number, char: string) => {
  let end = at;
  while (text[end] === char) end += 1;
  return end - at;
};

type Run = (value: string, code?: boolean) => PeerText;

function inlineOf(text: string, run: Run, depth: number): ReadonlyArray<PeerInline> {
  const out: Array<PeerInline> = [];
  let buffer = "";
  const flush = () => {
    if (buffer !== "") out.push({ kind: "text", text: run(buffer) });
    buffer = "";
  };
  // The first closing `**` or `_` from a position on, remembered: without it every opener nothing
  // closes looked through the rest of the text (32,000 characters of them: 3 to 6 s).
  const known: Partial<Record<string, { readonly from: number; readonly at: number }>> = {};
  const closing = (char: string, length: number, from: number): number => {
    const last = known[char];
    if (last !== undefined && last.from <= from && (last.at === -1 || last.at >= from)) return last.at;
    let close = -1;
    for (let scan = from; scan < text.length; ) {
      const found = text.indexOf(char, scan);
      if (found === -1) break;
      const runLength = delimiterRun(text, found, char);
      if (runLength === length && closes(text, found, length)) {
        close = found;
        break;
      }
      scan = found + runLength;
    }
    known[char] = { from, at: close };
    return close;
  };
  let at = 0;
  while (at < text.length) {
    const char = text[at]!;
    if (char === "\n") {
      flush();
      out.push({ kind: "break" });
      at += 1;
      continue;
    }
    if (char === "`") {
      const ticks = /^`+/u.exec(text.slice(at))![0];
      const close = text.indexOf(ticks, at + ticks.length);
      // The closing run must be exactly as long (not part of a longer run).
      if (close > at && text[close + ticks.length] !== "`" && !text.slice(at + ticks.length, close).includes("\n\n")) {
        flush();
        out.push({ kind: "code", text: run(text.slice(at + ticks.length, close), true) });
        at = close + ticks.length;
        continue;
      }
      buffer += ticks;
      at += ticks.length;
      continue;
    }
    if (char === "*" || char === "_") {
      const length = delimiterRun(text, at, char);
      // Bold is `**x**`, italic `_x_`; a single `*`, `__` and longer runs are always as written (security r6).
      const kind = char === "*" && length === 2 ? "strong" : char === "_" && length === 1 ? "em" : null;
      if (kind !== null && depth < PEER_MAX_DEPTH && opens(text, at, length)) {
        const close = closing(char, length, at + length);
        const inner = close === -1 ? "" : text.slice(at + length, close);
        if (close !== -1 && inner !== "" && !inner.includes("\n\n")) {
          flush();
          out.push({ kind, children: inlineOf(inner, run, depth + 1) });
          at = close + length;
          continue;
        }
      }
      // Anything else: every delimiter as written.
      buffer += char.repeat(length);
      at += length;
      continue;
    }
    if (char === "!" && text[at + 1] === "[") {
      // An image is shown as written, never as a link.
      buffer += "![";
      at += 2;
      continue;
    }
    if (char === "[") {
      const link = LINK.exec(text.slice(at));
      if (link) {
        flush();
        out.push({ kind: "link", children: inlineOf(link[1]!, run, PEER_MAX_DEPTH), address: run(link[2]!) });
        at += link[0].length;
        continue;
      }
    }
    buffer += char;
    at += 1;
  }
  flush();
  return out;
}

// ---- blocks -----------------------------------------------------------------------------------------

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/u;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*)|[ \t]*)$/u;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/u;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])[ \t]+(.*)$/u;
/** A thematic break (`---`, `***`): a divider. */
const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,})$/u;
/** Lines of constructs the subset doesn't draw, shown as their source in monospace. */
const LITERAL = /^ {0,3}(?:\||<|\[\^|\[[^\]\n]*\]:|!\[|::|(?:_[ \t]*){3,}$|=+[ \t]*$)/u;

const blank = (line: string) => line.trim() === "";
const indentOf = (line: string) => /^ */u.exec(line)![0].length;
/** Leading tabs as spaces, to the next multiple of 4 (a tab-indented sublist nests). */
const untab = (line: string) =>
  line.replace(/^[ \t]+/u, (lead) => {
    let width = 0;
    for (const char of lead) width = char === "\t" ? width + 4 - (width % 4) : width + 1;
    return " ".repeat(width);
  });

function fenceOf(line: string): { readonly char: string; readonly length: number; readonly info: string } | null {
  const match = FENCE.exec(line);
  if (match === null) return null;
  const marker = match[2]!;
  if (marker[0] === "`" && match[3]!.includes("`")) return null;
  return { char: marker[0]!, length: marker.length, info: match[3]!.trim() };
}

function startsBlock(line: string): boolean {
  return fenceOf(line) !== null || HEADING.test(line) || QUOTE.test(line) || RULE.test(line) || ITEM.test(line) || LITERAL.test(line);
}

/** A heading's text without its closing sequence (`Title ##`), read from the end: a long gap in it is walked once. */
function withoutClosingHashes(text: string): string {
  const back = (from: number, chars: string) => {
    let end = from;
    while (end > 0 && chars.includes(text[end - 1]!)) end -= 1;
    return end;
  };
  const end = back(text.length, " \t");
  const hashes = back(end, "#");
  const title = back(hashes, " \t");
  return hashes < end && (hashes === 0 || title < hashes) ? text.slice(0, title) : text;
}

function blocksOf(lines: ReadonlyArray<string>, run: Run, depth: number): ReadonlyArray<PeerBlock> {
  const out: Array<PeerBlock> = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!;
    if (blank(line)) {
      at += 1;
      continue;
    }
    const fence = fenceOf(line);
    if (fence !== null) {
      const close = new RegExp(`^ {0,3}${fence.char === "`" ? "`" : "~"}{${fence.length},}[ \\t]*$`, "u");
      let end = at + 1;
      while (end < lines.length && !close.test(lines[end]!)) end += 1;
      out.push({ kind: "code", info: run(fence.info), text: run(lines.slice(at + 1, end).join("\n"), true) });
      at = end + 1;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      // A closing sequence (`## Title ##`) is the heading's syntax too.
      out.push({ kind: "heading", level: heading[1]!.length, inlines: inlineOf(withoutClosingHashes(heading[2] ?? ""), run, 0) });
      at += 1;
      continue;
    }
    if (RULE.test(line)) {
      out.push({ kind: "rule" });
      at += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const inner: Array<string> = [];
      const raw: Array<string> = [];
      while (at < lines.length) {
        const next = lines[at]!;
        if (QUOTE.test(next)) inner.push(QUOTE.exec(next)![1]!);
        // A lazy line continues the quote's paragraph.
        else if (!blank(next) && inner.length > 0 && !blank(inner.at(-1)!) && !startsBlock(next)) inner.push(next);
        else break;
        raw.push(next);
        at += 1;
      }
      // Nested deeper than PEER_MAX_DEPTH: its source, as written.
      out.push(depth >= PEER_MAX_DEPTH ? { kind: "literal", text: run(raw.join("\n")) } : { kind: "quote", children: blocksOf(inner, run, depth + 1) });
      continue;
    }
    const item = ITEM.exec(line);
    if (item !== null) {
      const base = item[1]!.length;
      const ordered = /\d/u.test(item[2]!);
      const items: Array<PeerListItem> = [];
      const raw: Array<string> = [];
      while (at < lines.length) {
        const head = ITEM.exec(lines[at]!);
        if (head === null || head[1]!.length !== base || /\d/u.test(head[2]!) !== ordered) break;
        const body = [head[3]!];
        raw.push(lines[at]!);
        const contentIndent = base + head[2]!.length + 1;
        // The next line with something on it, found once for a run of blank ones.
        let filled = -1;
        at += 1;
        // Its lines: indented past its marker, blank lines followed by such a line, or a lazy line.
        while (at < lines.length) {
          const next = lines[at]!;
          if (blank(next)) {
            if (filled < at) for (filled = at + 1; filled < lines.length && blank(lines[filled]!); ) filled += 1;
            const later = lines[filled];
            if (later === undefined || indentOf(later) <= base) break;
            body.push("");
            raw.push(next);
            at += 1;
            continue;
          }
          if (indentOf(next) <= base) {
            if (!blank(body.at(-1)!) && !startsBlock(next)) {
              body.push(next.trimStart());
              raw.push(next);
              at += 1;
              continue;
            }
            break;
          }
          body.push(next.slice(Math.min(indentOf(next), contentIndent)));
          raw.push(next);
          at += 1;
        }
        items.push({ marker: ordered ? head[2]! : null, children: depth >= PEER_MAX_DEPTH ? [] : blocksOf(body, run, depth + 1) });
      }
      out.push(depth >= PEER_MAX_DEPTH ? { kind: "literal", text: run(raw.join("\n")) } : { kind: "list", ordered, items });
      continue;
    }
    if (LITERAL.test(line)) {
      const literal: Array<string> = [];
      while (at < lines.length && !blank(lines[at]!) && (LITERAL.test(lines[at]!) || literal.length > 0) && fenceOf(lines[at]!) === null && !HEADING.test(lines[at]!) && !QUOTE.test(lines[at]!) && !RULE.test(lines[at]!) && !ITEM.test(lines[at]!)) literal.push(lines[at]!), (at += 1);
      out.push({ kind: "literal", text: run(literal.join("\n")) });
      continue;
    }
    const paragraph: Array<string> = [];
    while (at < lines.length && !blank(lines[at]!) && (paragraph.length === 0 || !startsBlock(lines[at]!))) paragraph.push(lines[at]!), (at += 1);
    out.push({ kind: "paragraph", inlines: inlineOf(paragraph.join("\n"), run, 0) });
  }
  return out;
}

// ---- the check -------------------------------------------------------------------------------------

/** The text a drawing shows, in order (a chip as its exact mark). */
export function peerDrawnText(blocks: ReadonlyArray<PeerBlock>): string {
  // A gap's chip stands for the spaces it replaced.
  const run = (text: PeerText) => text.map((segment) => (segment.gap === true ? " " : segment.text)).join("");
  const inline = (nodes: ReadonlyArray<PeerInline>): string =>
    nodes
      .map((node) => {
        switch (node.kind) {
          case "text":
          case "code":
            return run(node.text);
          case "strong":
          case "em":
            return inline(node.children);
          case "link":
            return `${inline(node.children)} (${run(node.address)})`;
          case "break":
            return "\n";
        }
      })
      // A boundary between nodes, as the syntax between them is in the answer: `这是**重要**的` reads 这是 重要 的.
      .join(" ");
  return blocks
    .map((block): string => {
      switch (block.kind) {
        case "paragraph":
        case "heading":
          return inline(block.inlines);
        case "literal":
        case "plain":
          return run(block.text);
        case "code":
          return `${run(block.info)}\n${run(block.text)}`;
        case "quote":
          return peerDrawnText(block.children);
        case "list":
          return block.items.map((item) => `${item.marker ?? ""} ${peerDrawnText(item.children)}`).join("\n");
        case "rule":
          return "";
      }
    })
    .join("\n\n");
}

/** Tokens, the same for the answer and the drawing: runs of letters and digits, and runs of other symbols less the subset's syntax markers. */
const TOKEN = /[\p{L}\p{N}\p{M}]+|[^\s\p{L}\p{N}\p{M}]+/gu;
const SYNTAX = /[#>*_+\-`~[\]()]/u;
/** Runs of other symbols are split at the subset's syntax characters (never joined across one): `&&`, of `` `&&`, `` stays `&&` and `,` (security r6). */
export function peerTokens(text: string): ReadonlyArray<string> {
  return (text.match(TOKEN) ?? []).flatMap((token) => (/^[\p{L}\p{N}\p{M}]/u.test(token) ? [token] : token.split(SYNTAX))).filter((token) => token !== "");
}

/** Whether every token of `source` appears in `drawn`, in order (a subsequence). */
export function peerMarkdownCovers(source: string, drawn: string): boolean {
  const shown = peerTokens(drawn);
  let at = 0;
  for (const token of peerTokens(source)) {
    while (at < shown.length && shown[at] !== token) at += 1;
    if (at === shown.length) return false;
    at += 1;
  }
  return true;
}

/**
 * `text` (already `peerText`'s: marks as visible text) as the subset's blocks; the whole answer
 * as one `plain` block when the drawing wouldn't show every token in order.
 */
export function peerMarkdown(text: string): ReadonlyArray<PeerBlock> {
  const aside = setAside(text);
  const run: Run = (value, code = false) => {
    const out: Array<{ text: string; mark: boolean; gap?: boolean }> = [];
    let last = 0;
    for (const match of value.matchAll(HOLES)) {
      if (match.index > last) out.push(...gapSegments(value.slice(last, match.index), { code }));
      out.push({ text: aside.marks[Number(match[1])] ?? "", mark: true });
      last = match.index + match[0].length;
    }
    if (last < value.length) out.push(...gapSegments(value.slice(last), { code }));
    return out;
  };
  const blocks = blocksOf(aside.text.replace(/\r\n?/gu, "\n").split("\n").map(untab), run, 0);
  if (peerMarkdownCovers(text, peerDrawnText(blocks))) return blocks;
  return [{ kind: "plain", text: peerRuns(text) }];
}
