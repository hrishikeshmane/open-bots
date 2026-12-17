/**
 * The "New" line's life in a chat (bot-kit feedUnread.ts places it). When you last looked is read
 * as the chat opens, before this open marks it seen (useChat's `markVisited` runs in a task after
 * the chat loads; a group chat's last-seen is written after its first ready commit), and the span
 * is fixed at the first live commit: the line is in the rows the feed's first live frame draws, so
 * it never enters with motion, and it stays where it is for the whole visit. The next open reads
 * the moved mark and finds nothing new: the line is gone (T3's and Slack's way: a line that faded
 * while you read would take your place with it).
 *
 * The view then opens at the line, when the line would be above the fold of a bottom-anchored open:
 * once per chat, at the first live commit, and only away from the bottom (the feed's follow and its
 * held room are the bottom's; leaving it is what a scroll up does too).
 */
import { feedUnreadSpan, UNREAD_KEY, withUnreadLine, type BotFeedRow, type UnreadSpan } from "@open-bots/bot-kit/chat";
import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";

interface Frozen {
  readonly scope: string;
  /** When you last looked, as it was when this chat opened (undefined: not read yet). */
  since: string | null | undefined;
  /** The visit's span (undefined: not fixed yet; null: nothing new this visit). */
  span: UnreadSpan | null | undefined;
}

/**
 * A Bot's chat: `rows` with the line in place (the same array when there is none). `rows` are what
 * the feed shows; `all` the chat's rows with the dock's cards, whose newest time ends the span.
 * `settled`: the span is fixed (the server's mark was read and the chat is live), so the open may
 * look for the line (useOpenAtLine `ready`): when the mark comes after the chat's first live commit,
 * the line comes with it.
 */
export function useUnreadLine(options: {
  readonly scope: string;
  readonly rows: ReadonlyArray<BotFeedRow>;
  readonly all: ReadonlyArray<BotFeedRow>;
  /** The chat is in sync (its first live commit fixes the span). */
  readonly live: boolean;
  /** The server's mark has been read (`lastVisitedAt` below is the live shell's, never this browser's cache: t3 `visitMarkAtom`). */
  readonly known: boolean;
  readonly lastVisitedAt: string | null | undefined;
  /** Older history is still to load above the first row. */
  readonly earlier: boolean;
}): { readonly rows: ReadonlyArray<BotFeedRow>; readonly settled: boolean } {
  const frozen = useRef<Frozen | null>(null);
  // Read during render, so the first live render already has the line (idempotent: the same inputs give the same state).
  if (frozen.current === null || frozen.current.scope !== options.scope) frozen.current = { scope: options.scope, since: undefined, span: undefined };
  const state = frozen.current;
  if (state.since === undefined && options.known) state.since = options.lastVisitedAt ?? null;
  if (state.span === undefined && options.live && state.since !== undefined) state.span = feedUnreadSpan(options.all, state.since);
  const rows = withUnreadLine(options.rows, state.span ?? null, { earlier: options.earlier });
  return useMemo(() => ({ rows, settled: state.span !== undefined }), [rows, state.span]);
}

/**
 * Opens the view at the line: at the first `ready` commit of `scope`, when the line is there and a
 * bottom-anchored open would leave it above the view, the line goes where the first row sits at the
 * top (under the header) and `away` lets the feed stop following the bottom. Call it after the
 * feed's own bottom-follow effects and before its window's `afterCommit`.
 */
export function useOpenAtLine(options: { readonly scroller: RefObject<HTMLElement | null>; readonly scope: string | null | undefined; readonly ready: boolean; readonly away: () => void }): void {
  const opened = useRef<string | null>(null);
  const away = useRef(options.away);
  away.current = options.away;
  const scope = options.scope ?? "";
  useLayoutEffect(() => {
    if (!options.ready || opened.current === scope) return;
    opened.current = scope;
    const element = options.scroller.current;
    const line = element?.querySelector<HTMLElement>(`[data-row-key="${UNREAD_KEY}"]`) ?? null;
    if (element === null || element === undefined || line === null) return;
    // Its top in the scroller's content (boxes, not offsets: a group chat's rows have another offset parent).
    const top = line.getBoundingClientRect().top - element.getBoundingClientRect().top - element.clientTop + element.scrollTop;
    const target = Math.max(0, top - (Number.parseFloat(getComputedStyle(element).paddingTop) || 0));
    // In view at the bottom already (a short stretch of new rows): the open stays anchored.
    if (target >= element.scrollHeight - element.clientHeight - 1) return;
    away.current();
    element.scrollTop = target;
  });
}
