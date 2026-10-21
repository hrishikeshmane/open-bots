/**
 * Message actions (research 18 item 10, chat polish): quote-replies, reactions, and what Copy
 * copies. Pure data; bot-web wires the toolbar, the phone sheet and the composer.
 *
 * A quote-reply is a Markdown quote at the top of the message, so the model reads what it answers:
 *
 *   > The offsite is in Lisbon, Nov 12–14.
 *
 *   Can you book the flights?
 *
 * The bubble shows it as a quote card (`splitQuote`) that jumps to the quoted message. Reactions
 * stay in this browser (`reactions*`): an acknowledgement for the owner, never sent to the model.
 */

/** A quote holds at most this many characters (an ellipsis marks a cut). */
export const QUOTE_MAX = 280;

/**
 * What a quote of `text` says: the selected part when there is one inside it, else the message;
 * whitespace collapsed, at most QUOTE_MAX characters (cut at a word, with "…").
 */
export function quoteOf(text: string, selection?: string | null): string {
  const chosen = selection && selection.trim() !== "" && text.includes(selection.trim()) ? selection : text;
  const plain = chosen.replace(/\s+/gu, " ").trim();
  if ([...plain].length <= QUOTE_MAX) return plain;
  const cut = [...plain].slice(0, QUOTE_MAX).join("");
  const atWord = cut.replace(/\s+\S*$/u, "");
  return `${(atWord.length > QUOTE_MAX * 0.6 ? atWord : cut).replace(/[\s.,;:!?-]+$/u, "")}…`;
}

/** The message as sent: the quote as Markdown quote lines, a blank line, then the text. */
export function withQuote(text: string, quote: string | null): string {
  if (quote === null || quote.trim() === "") return text;
  const lines = quote
    .trim()
    .split("\n")
    .map((line) => `> ${line}`.trimEnd())
    .join("\n");
  // Only leading blank lines go: an indented first line (code, a list) keeps its indent.
  return text.trim() === "" ? lines : `${lines}\n\n${text.replace(/^(?:[ \t]*\n)+/u, "")}`;
}

/** A leading Markdown quote (and the blank line after it) as `quote`, the rest as `text`. */
export function splitQuote(text: string): { readonly quote: string | null; readonly text: string } {
  const lines = text.split("\n");
  let end = 0;
  while (end < lines.length && /^>( |$)/u.test(lines[end]!)) end += 1;
  if (end === 0) return { quote: null, text };
  // A quote is followed by a blank line (or ends the message): "> a\nb" is one paragraph in Markdown.
  if (end < lines.length && lines[end]!.trim() !== "") return { quote: null, text };
  const quote = lines
    .slice(0, end)
    .map((line) => line.replace(/^> ?/u, ""))
    .join("\n")
    .trim();
  if (quote === "") return { quote: null, text };
  return { quote, text: lines.slice(end).join("\n").replace(/^\s*\n/u, "").trim() };
}

/**
 * Where a quote came from among the chat's messages: the key of the newest one whose text holds
 * it (the quote's own "…" cut removed, whitespace collapsed), or null.
 */
export function quotedMessageKey(quote: string, messages: ReadonlyArray<{ readonly key: string; readonly text: string }>): string | null {
  const needle = quote.replace(/…$/u, "").replace(/\s+/gu, " ").trim();
  if (needle === "") return null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.text.replace(/\s+/gu, " ").includes(needle)) return message.key;
  }
  return null;
}

// --- Reactions ---------------------------------------------------------------------------------

/** The quick reactions, in order. */
export const REACTIONS = ["👍", "❤️", "😂", "🎉", "🙏", "👀"] as const;
export type Reaction = (typeof REACTIONS)[number];

export const REACTIONS_KEY = "openbots.reactions.v1";
/** This browser keeps at most this many reactions (the newest). */
export const MAX_REACTIONS = 2000;

export interface ReactionsDoc {
  readonly version: 1;
  /** By message (`reactionKey`): the emoji and when (ms). One per message: the latest. */
  readonly reactions: Readonly<Record<string, { readonly emoji: Reaction; readonly at: number }>>;
}

export const EMPTY_REACTIONS: ReactionsDoc = Object.freeze({ version: 1, reactions: Object.freeze({}) });

/** A message's reaction key: its server and thread, and its feed row key (`user:<id>`, `assistant:<id>`). */
export const reactionKey = (environmentId: string, threadId: string, rowKey: string) => `${environmentId}|${threadId}|${rowKey}`;

const isReaction = (value: unknown): value is Reaction => typeof value === "string" && (REACTIONS as ReadonlyArray<string>).includes(value);

/** A stored document (anything) as a valid one: unknown emoji, bad times and extra entries dropped. */
export function decodeReactions(raw: string | null): ReactionsDoc {
  if (raw === null) return EMPTY_REACTIONS;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return EMPTY_REACTIONS;
  }
  const reactions = value !== null && typeof value === "object" && "reactions" in value ? (value as { reactions: unknown }).reactions : null;
  if (reactions === null || typeof reactions !== "object" || Array.isArray(reactions)) return EMPTY_REACTIONS;
  const entries = Object.entries(reactions as Record<string, unknown>).flatMap(([key, entry]) => {
    if (key.length > 400 || entry === null || typeof entry !== "object") return [];
    const { emoji, at } = entry as { emoji?: unknown; at?: unknown };
    return isReaction(emoji) && typeof at === "number" && Number.isFinite(at) ? [[key, { emoji, at }] as const] : [];
  });
  return { version: 1, reactions: Object.fromEntries(capped(entries)) };
}

const capped = <T extends readonly [string, { readonly at: number }]>(entries: ReadonlyArray<T>): ReadonlyArray<T> =>
  entries.length <= MAX_REACTIONS ? entries : [...entries].sort((a, b) => b[1].at - a[1].at).slice(0, MAX_REACTIONS);

/** Reacting again with the same emoji takes it back; another emoji replaces it. */
export function toggleReaction(doc: ReactionsDoc, key: string, emoji: Reaction, at: number): ReactionsDoc {
  const { [key]: current, ...rest } = doc.reactions;
  if (current?.emoji === emoji) return { version: 1, reactions: rest };
  return { version: 1, reactions: Object.fromEntries(capped([...Object.entries(rest), [key, { emoji, at }] as const])) };
}

/**
 * A message as a one-line preview reads it (the queue tray, ↑ recall, roster previews, search
 * snippets): without a quote-reply's quote lines. When the message is only a quote, the quote.
 */
export function withoutQuote(text: string): string {
  const split = splitQuote(text);
  return split.quote === null ? text : split.text !== "" ? split.text : split.quote;
}

/** A snippet cut from a message (search), with quote marks off its lines: "> a" reads "a". */
export const withoutQuoteMarks = (text: string): string => text.replace(/(^|\n)>[ \t]?/gu, "$1");

// --- Message links (research 25 §5 #12) -------------------------------------------------------

/** What a message link needs of a feed row: your message's id, a reply's T3 message id and its item id. */
export interface LinkableRow {
  readonly kind: string;
  readonly key: string;
  readonly messageId?: string | undefined;
  readonly itemId?: string | undefined;
}

/**
 * The id a link names for a message row (its `data-message-id`): your message's id, a reply's T3
 * message id (its item id when T3 gave none); null for any other row.
 */
export function linkIdOf(row: LinkableRow): string | null {
  if (row.kind === "user") return row.messageId ?? null;
  if (row.kind === "assistant") return row.messageId ?? row.itemId ?? null;
  return null;
}

/** The feed row a message link names: the first message row with that id (a reply's first part), else null. */
export function linkedMessageKey(rows: ReadonlyArray<LinkableRow>, id: string): string | null {
  for (const row of rows) {
    if (row.kind !== "user" && row.kind !== "assistant") continue;
    if (linkIdOf(row) === id || (row.kind === "assistant" && row.itemId === id)) return row.key;
  }
  return null;
}

/** At most this many older pages are loaded looking for a linked message. */
export const MESSAGE_LINK_MAX_PAGES = 20;

export type MessageJump =
  | { readonly kind: "found"; readonly key: string }
  | { readonly kind: "wait" }
  | { readonly kind: "load" }
  | { readonly kind: "missing" };

/**
 * The next step of opening a message link: jump when its row is loaded; wait while a page loads;
 * load an older page while there are more (at most `maxPages`); otherwise it isn't in this chat.
 */
export function messageJumpStep(input: {
  readonly key: string | null;
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly pages: number;
  readonly maxPages?: number;
}): MessageJump {
  if (input.key !== null) return { kind: "found", key: input.key };
  if (input.loading) return { kind: "wait" };
  if (input.hasMore && input.pages < (input.maxPages ?? MESSAGE_LINK_MAX_PAGES)) return { kind: "load" };
  return { kind: "missing" };
}
