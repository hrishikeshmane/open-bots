/**
 * Message search, pure: what the palette sends (a quoted query searches messages only), which
 * Bot each of T3's matches belongs to, where a query occurs in a text (case-insensitive, offsets
 * into the original text, for highlighting and the chat's ⌘F), and which feed row a match is.
 *
 *   parsePaletteQuery("\"invoice\"")                 { text: "invoice", messagesOnly: true }
 *   messageResults(matches, bots, projects, opts)    MessageResult[]: each match with its Bot
 *   findOccurrences(text, query)                     [start, end][]: every match, left to right
 *   highlightSegments(text, query)                   [{ text, match }] to render
 *   locateMatchRow(rows, { source, snippet })        the feed row a match is, newest first
 *   matchTime(iso, now)                              "2:14 PM" today, else "Yesterday", "Oct 12"
 */
import type { MessageSearchMatch } from "@open-bots/t3-adapter/types";

import { dayCaption, epochOf, formatClock } from "../chat/format.ts";

/** What the palette searches: a query in quotes (straight or curly, closed or still typing) is messages only. */
export interface PaletteQuery {
  /** The text to search, without the quotes, trimmed. */
  readonly text: string;
  readonly messagesOnly: boolean;
}

const OPEN_QUOTES = new Set(['"', "“", "„", "”"]);
const CLOSE_QUOTES = new Set(['"', "”", "“"]);

export function parsePaletteQuery(raw: string): PaletteQuery {
  const trimmed = raw.trim();
  const first = trimmed[0];
  if (first === undefined || !OPEN_QUOTES.has(first)) return { text: trimmed, messagesOnly: false };
  const rest = trimmed.slice(1);
  const last = rest.at(-1);
  const inner = last !== undefined && CLOSE_QUOTES.has(last) ? rest.slice(0, -1) : rest;
  return { text: inner.trim(), messagesOnly: true };
}

/** The parts of a Bot the results need (a Bot directory record fits, through `toSearchBot`). */
export interface SearchBot {
  readonly slug: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly homeThreadId: string | null;
}

export interface MessageResult<B extends SearchBot = SearchBot> {
  /** Unique in a result list: the thread (T3 returns one match per thread). */
  readonly key: string;
  readonly threadId: string;
  readonly projectId: string;
  /** The Bot whose project the chat is in; null for another project's chat. */
  readonly bot: B | null;
  /** The match is in the Bot's home chat (else another thread of its project, or no Bot). */
  readonly home: boolean;
  /** The project's title, for a chat that is no Bot's. */
  readonly projectTitle: string | null;
  /** "user" | "assistant" today. */
  readonly source: string;
  readonly snippet: string;
  readonly at: string | null;
}

/**
 * T3's matches as results, in T3's order (the person's messages first, then recency). Chats in a
 * project that is no Bot's are left out unless `otherChats` (Settings › Advanced "Show other
 * chats"); a Bot's other threads keep their Bot.
 */
export function messageResults<B extends SearchBot>(
  matches: ReadonlyArray<MessageSearchMatch>,
  bots: ReadonlyArray<B>,
  projects: ReadonlyArray<{ readonly id: string; readonly title: string }>,
  options: { readonly otherChats: boolean },
): ReadonlyArray<MessageResult<B>> {
  const byProject = new Map<string, B>();
  for (const bot of bots) if (bot.projectId !== null && !byProject.has(bot.projectId)) byProject.set(bot.projectId, bot);
  const titles = new Map(projects.map((project) => [project.id, project.title]));
  const results: Array<MessageResult<B>> = [];
  const seen = new Set<string>();
  for (const match of matches) {
    if (seen.has(match.threadId)) continue;
    const bot = byProject.get(match.projectId) ?? null;
    if (bot === null && !options.otherChats) continue;
    seen.add(match.threadId);
    results.push({
      key: match.threadId,
      threadId: match.threadId,
      projectId: match.projectId,
      bot,
      home: bot !== null && bot.homeThreadId === match.threadId,
      projectTitle: bot === null ? (titles.get(match.projectId) ?? null) : null,
      source: match.source,
      snippet: match.snippet,
      at: match.messageCreatedAt,
    });
  }
  return results;
}

/**
 * Lowercase per UTF-16 unit where that keeps the length (so offsets stay the text's own): "İ" and
 * the like, whose lowercase is longer, stay as they are.
 */
function fold(text: string): string {
  let out = "";
  for (const unit of text) {
    const lower = unit.toLowerCase();
    out += lower.length === unit.length ? lower : unit;
  }
  return out;
}

/** Every case-insensitive occurrence of `query` in `text` (non-overlapping, left to right), as [start, end) offsets. */
export function findOccurrences(text: string, query: string): ReadonlyArray<readonly [number, number]> {
  const needle = fold(query.trim());
  if (needle === "" || text === "") return [];
  const haystack = fold(text);
  const found: Array<readonly [number, number]> = [];
  let from = 0;
  for (;;) {
    const index = haystack.indexOf(needle, from);
    if (index === -1) return found;
    found.push([index, index + needle.length]);
    from = index + needle.length;
  }
}

/** `text` cut into plain and matching parts, for a highlighted snippet. */
export function highlightSegments(text: string, query: string): ReadonlyArray<{ readonly text: string; readonly match: boolean }> {
  const segments: Array<{ readonly text: string; readonly match: boolean }> = [];
  let at = 0;
  for (const [start, end] of findOccurrences(text, query)) {
    if (start > at) segments.push({ text: text.slice(at, start), match: false });
    segments.push({ text: text.slice(start, end), match: true });
    at = end;
  }
  if (at < text.length || segments.length === 0) segments.push({ text: text.slice(at), match: false });
  return segments;
}

/** Escaped Markdown punctuation stands in as a private-use character until the end (so `\*` is never emphasis). */
const ESCAPED = /\\([\\`*_{}[\]()#+\-.!~>|<])/g;
const hide = (char: string) => String.fromCharCode(0xe000 + char.charCodeAt(0));
const unhide = (text: string) => text.replace(/[\uE000-\uE07F]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xe000));

/**
 * A snippet as plain text, for showing it (QA RQ-05): T3 cuts snippets from a message's Markdown
 * source, so links, emphasis, code and line markers show raw ("…is in [Q3 summary](out/q3.md).").
 * Links become their text and images their alt text, keeping the target in parentheses only when
 * the target alone holds `query` (so the match still shows); a link T3's "…" cut in half loses its
 * syntax too. Emphasis inside a word (`snake_case`, `__init__`, `2*3*4`) stays, a line's own
 * text stays (`>= 3`, `2024. Then`: only bullets, headings and "> " quotes go), and no HTML is
 * parsed. Only for display: finding the message uses T3's own snippet (`locateMatchRow`).
 */
export function plainSnippet(text: string, query = ""): string {
  const needle = query.trim();
  const holds = (value: string) => needle !== "" && findOccurrences(value, needle).length > 0;
  const link = (label: string, target: string) => (holds(target) && !holds(label) ? `${label} (${target})` : label);
  // Escapes stand in as private-use characters, unless the text has its own (then escapes stay as typed).
  const stash = !/[\uE000-\uE07F]/.test(text);
  let out = stash ? text.replace(ESCAPED, (_, char: string) => hide(char)) : text;
  out = out
    // Code fences, then whole links and images: [text](url "title"), ![alt](<url>), [text][ref].
    .replace(/```[^\s`]*/g, " ")
    .replace(/!?\[([^[\]\n]*)\]\(\s*<?([^()\s<>]*)>?(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g, (_, label: string, target: string) => link(label, target))
    .replace(/!?\[([^[\]\n]+)\]\[[^[\]\n]*\]/g, "$1")
    // Cut by T3's "…": the start of a link before the snippet, or its end after it.
    .replace(/^(…[^[\]\n]*)\]\(\s*<?([^()\s<>]*)>?[^)\n]*\)/, (_, label: string, target: string) => link(label, target))
    .replace(/!?\[([^[\]\n]*)\]\([^)\n]*…$/, "$1…")
    .replace(/!?\[([^[\]\n]*…)$/, "$1")
    // Autolinks, inline code, strong, strikethrough, then emphasis that isn't inside a word.
    .replace(/<((?:https?:\/\/|mailto:)[^<>\s]+)>/g, "$1")
    .replace(/(`+)([^`\n]+?)\1/g, "$2")
    .replace(/(^|[^\p{L}\p{N}*_])(\*\*|__)(?=\S)([^\n]*?\S)\2(?![\p{L}\p{N}*_])/gu, "$1$3")
    .replace(/~~(?=\S)([^\n]*?\S)~~/g, "$1")
    .replace(/(^|[^\p{L}\p{N}*])\*(?=\S)([^*\n]*?\S)\*(?![\p{L}\p{N}*])/gu, "$1$2")
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)([^_\n]*?\S)_(?![\p{L}\p{N}_])/gu, "$1$2")
    // Line markers: headings, "> " quotes, bullets (a numbered item keeps its number: it shows).
    .replace(/(^|\n)[ \t]*(?:#{1,6}[ \t]+|>(?:[ \t]+|(?=\n|$))|[-*+][ \t]+)/g, "$1")
    // T3 flattens a snippet's lines into spaces (QA pass 2, shot 70: "…Day 1. ### Next week - Book…"),
    // so the same markers mid-text: a heading's #s standing alone, and a bullet where a line began
    // (after T3's "…" or a sentence's end, before a word). "C# code", "#1", "2 - 3", "this - that",
    // "(a) - (b)" and "Total: - 5" stay.
    .replace(/(^|[\s…])#{1,6}(?=\s|…|$)/g, "$1")
    .replace(/(^|…\s*|[.!?]\s+)[-*+]\s+(?=[\p{L}"“'‘*_`])/gu, "$1");
  const plain = out.replace(/\s+/g, " ").trim();
  return stash ? unhide(plain) : plain;
}

/** When a match was written, short: "2:14 PM" today, else "Yesterday", "Monday", "Oct 12", "Oct 12, 2025". */
export function matchTime(iso: string | null, nowMs: number, locale?: string, timeZone?: string): string | null {
  const epoch = iso === null ? null : epochOf(iso);
  if (epoch === null) return null;
  const day = dayCaption(epoch, nowMs, locale, timeZone);
  return day === "Today" ? formatClock(iso, locale, timeZone) : day;
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The feed row a match is (its key), or null when no loaded row holds it: the newest row of the
 * match's kind (a person's message or a reply) whose text, whitespace collapsed, contains the
 * snippet without T3's "…" cuts. T3 cuts from the message's own text, so this is exact.
 */
export function locateMatchRow(
  rows: ReadonlyArray<{ readonly kind: string; readonly key: string; readonly text?: string }>,
  target: { readonly source: string; readonly snippet: string },
): string | null {
  const core = collapse(target.snippet.replace(/^…/, "").replace(/…$/, ""));
  if (core === "") return null;
  const kind = target.source === "user" ? "user" : "assistant";
  for (const wanted of [kind, kind === "user" ? "assistant" : "user"]) {
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index]!;
      if (row.kind === wanted && typeof row.text === "string" && collapse(row.text).includes(core)) return row.key;
    }
  }
  return null;
}
