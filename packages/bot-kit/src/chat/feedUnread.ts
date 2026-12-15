/**
 * Where the messages that came since you last looked begin: one quiet line ("New") above the
 * first of them, in a Bot's chat (feed.ts rows) and a group chat (the room's lines) alike.
 *
 * The chat reads when you last looked as it was when it opened, before this open marks it seen
 * (a Bot's chat: T3's `lastVisitedAt`; a group chat: this browser's last-seen), and the newest
 * time among its rows then: `unreadSpan`. A row is new when it came in that span, so the line
 * stays put for the whole visit: rows that arrive while you watch come after `until` and never
 * move it, older pages loaded above come before `since`, and a reply that streams keeps its time.
 * The line goes on the next open, when `since` has moved past it.
 *
 * Never above your own message (you have seen what you wrote, on any device), never in a chat
 * never opened (`lastVisitedAt` null), and never above the very first row of a whole chat (it
 * would only say that everything is new).
 */
import type { BotFeedRow } from "./feedRows.ts";

/** The line's words: short and plain (people never read "thread" or "run"). */
export const UNREAD_TEXT = "New";
/** Its row key: one per chat. */
export const UNREAD_KEY = "unread";

/** The one line row, the same object every time (memoized rows skip it). */
export const UNREAD_ROW: Extract<BotFeedRow, { kind: "unread" }> = Object.freeze({ kind: "unread", key: UNREAD_KEY, text: UNREAD_TEXT });

/** When you last looked, and the newest row there was when the chat opened (epoch ms). */
export interface UnreadSpan {
  readonly since: number;
  readonly until: number;
}

/** What placing the line needs of one row. */
export interface UnreadEntry {
  /** When it came (epoch ms); null: not known (a step list, a chip, the working line). */
  readonly at: number | null;
  /** Your own message: never where the new ones start. */
  readonly own: boolean;
  /** A heading over the rows under it (a day's time, "Messages from …"): the line goes above it. */
  readonly caption: boolean;
  /** It continues the Bot turn of the row above: rows of that turn with no time go under the line with it. */
  readonly continues: boolean;
}

const epochOf = (iso: string | null | undefined): number | null => {
  if (typeof iso !== "string") return null;
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : null;
};

/**
 * The span a visit's line marks: from when you last looked to the newest row there is now.
 * Null when the chat was never opened, or nothing came since: then no line shows this visit.
 */
export function unreadSpan(entries: ReadonlyArray<UnreadEntry>, lastVisitedAt: string | null | undefined): UnreadSpan | null {
  const since = epochOf(lastVisitedAt);
  if (since === null) return null;
  let until: number | null = null;
  for (const entry of entries) if (entry.at !== null && (until === null || entry.at > until)) until = entry.at;
  return until === null || until <= since ? null : { since, until };
}

/**
 * The index the line goes before, or null. `earlier`: older history is still to load above the
 * first entry (then a line above it still says where the new ones start).
 */
export function unreadIndex(entries: ReadonlyArray<UnreadEntry>, span: UnreadSpan | null, options: { readonly earlier?: boolean } = {}): number | null {
  if (span === null) return null;
  const first = entries.findIndex((entry) => !entry.caption && !entry.own && entry.at !== null && entry.at > span.since && entry.at <= span.until);
  if (first === -1) return null;
  let at = first;
  // The turn's rows above it that have no time of their own (its steps, its fold) came with it.
  while (at > 0 && entries[at]!.continues && entries[at - 1]!.at === null && !entries[at - 1]!.caption) at -= 1;
  // The day's time over it heads the new rows: the line goes above the heading.
  while (at > 0 && entries[at - 1]!.caption) at -= 1;
  if (at === 0 && options.earlier !== true) return null;
  return at;
}

/** A Bot chat's row as placement reads it. */
export function feedUnreadEntry(row: BotFeedRow): UnreadEntry {
  const continues = "continues" in row && row.continues;
  const caption = row.kind === "caption" || row.kind === "peers";
  switch (row.kind) {
    case "user":
      // Yours, from any device (a message another agent or the server wrote is not).
      return { at: epochOf(row.at), own: row.sender === null || row.local !== null, caption, continues };
    case "assistant":
      return { at: epochOf(row.at), own: false, caption, continues };
    case "peer":
      return { at: epochOf(row.at), own: false, caption, continues };
    case "chat-link":
      return { at: epochOf(row.at), own: false, caption, continues };
    case "approval":
    case "draft":
      return { at: epochOf(row.approval.createdAt), own: false, caption, continues };
    case "question":
      return { at: epochOf(row.request.createdAt), own: false, caption, continues };
    default:
      return { at: null, own: false, caption, continues };
  }
}

/** The span for a Bot's chat as it opened (`lastVisitedAt` as it was before this open marked it). */
export function feedUnreadSpan(rows: ReadonlyArray<BotFeedRow>, lastVisitedAt: string | null | undefined): UnreadSpan | null {
  return unreadSpan(rows.map(feedUnreadEntry), lastVisitedAt);
}

/** The rows with the line in place; the same array when there is none. */
export function withUnreadLine(rows: ReadonlyArray<BotFeedRow>, span: UnreadSpan | null, options: { readonly earlier?: boolean } = {}): ReadonlyArray<BotFeedRow> {
  if (span === null) return rows;
  const at = unreadIndex(rows.map(feedUnreadEntry), span, options);
  return at === null ? rows : [...rows.slice(0, at), UNREAD_ROW, ...rows.slice(at)];
}
