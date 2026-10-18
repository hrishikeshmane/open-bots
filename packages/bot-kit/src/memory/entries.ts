/**
 * Memory files as entries: the facts the details pane lists (mockup: "Keeps replies under five
 * lines · preferences.md"). An entry is a list item (with its continuation lines) or a plain
 * paragraph. Headings, HTML comments (the seeded "<!-- … newest first -->"), front matter, code
 * blocks, rules and unanswered template fields ("- Name:") are not entries.
 *
 * Each entry has a stable `hash` of its normalized text (not its file or line), so moving a fact
 * between files or lines is not "learning" it again.
 */
export interface MemoryEntry {
  readonly path: string;
  /** 1-based line the entry starts on. */
  readonly line: number;
  /** Display text, markdown markers removed. */
  readonly text: string;
  readonly hash: string;
}

const LIST_ITEM = /^(\s*)(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const HEADING = /^\s{0,3}#{1,6}(?:\s|$)/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/** Inline markdown → plain text: emphasis, code ticks, links and images, escapes. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__)(?=\S)([^*_]*?\S)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?=\S)([^*]*?\S)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w_])_(?=\S)([^_]*?\S)_(?!\w)/g, "$1$2")
    .replace(/~~(?=\S)([^~]*?\S)~~/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, "$1")
    .replace(/^>\s?/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** FNV-1a over UTF-16 code units, two seeds → 16 hex chars. Not cryptographic: a dedupe key. */
export function entryHash(text: string): string {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let index = 0; index < normalized.length; index += 1) {
    const code = normalized.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

/** Removes `<!-- … -->` spans from a line; `open` says whether a comment started on an earlier line. */
function stripComments(line: string, open: boolean): { readonly text: string; readonly open: boolean } {
  let rest = line;
  let out = "";
  let inside = open;
  while (rest.length > 0) {
    if (inside) {
      const end = rest.indexOf("-->");
      if (end === -1) return { text: out, open: true };
      rest = rest.slice(end + 3);
      inside = false;
    } else {
      const start = rest.indexOf("<!--");
      if (start === -1) return { text: out + rest, open: false };
      out += rest.slice(0, start);
      rest = rest.slice(start + 4);
      inside = true;
    }
  }
  return { text: out, open: inside };
}

export function parseMemoryEntries(path: string, contents: string): ReadonlyArray<MemoryEntry> {
  const lines = contents.replace(/^\uFEFF/, "").split(/\r?\n/);
  const entries: Array<MemoryEntry> = [];
  let current: { line: number; parts: Array<string>; list: boolean; indent: number } | null = null;
  const flush = () => {
    if (current) {
      const text = plainText(current.parts.join(" "));
      // "- Name:" with nothing after it is a template question, not a fact.
      if (text !== "" && !/:\s*$/.test(text)) entries.push({ path, line: current.line, text, hash: entryHash(text) });
    }
    current = null;
  };
  let index = 0;
  if (/^---\s*$/.test(lines[0] ?? "")) {
    const end = lines.findIndex((line, at) => at > 0 && /^(?:---|\.\.\.)\s*$/.test(line));
    if (end > 0) index = end + 1;
  }
  let fence: string | null = null;
  let comment = false;
  for (; index < lines.length; index += 1) {
    const raw = lines[index]!;
    if (fence !== null) {
      if (raw.trim().startsWith(fence)) fence = null;
      continue;
    }
    const fenceMatch = FENCE.exec(raw);
    if (fenceMatch && !comment) {
      flush();
      fence = fenceMatch[1]!.slice(0, 3);
      continue;
    }
    const stripped = stripComments(raw, comment);
    comment = stripped.open;
    const line = stripped.text;
    if (line.trim() === "") {
      // A comment-only line does not end a paragraph or item; a blank line does.
      if (raw.trim() === "") flush();
      continue;
    }
    if (HEADING.test(line) || RULE.test(line) || TABLE_SEPARATOR.test(line)) {
      flush();
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      flush();
      current = { line: index + 1, parts: [item[2]!], list: true, indent: item[1]!.length };
      continue;
    }
    const continues = current !== null && (!current.list || /^\s+/.test(line));
    if (continues) current!.parts.push(line.trim());
    else {
      flush();
      current = { line: index + 1, parts: [line.trim()], list: false, indent: 0 };
    }
  }
  flush();
  return entries;
}
