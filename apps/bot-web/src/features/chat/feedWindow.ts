/**
 * The feed's window (Feed.tsx, useFeedWindow.ts): which loaded rows have their content in the DOM.
 * Every row keeps its wrapper, in order, with its key, its data marks and its margins, so a
 * `[data-row-key]` lookup, theme.css's sibling rules and every position hold; a row far from the
 * view keeps only the wrapper, at its measured height (`data-row-empty`). A 2,000-message chat
 * then holds about forty rows' content instead of all of them, and scrolls like a short one.
 *
 * Pure: the hook measures the DOM and hands these the numbers.
 */

/** The attribute on a row's wrapper while it is drawn without its content. */
export const EMPTY_ATTR = "data-row-empty";

/** Rows this many screens above and below the view get their content when the window moves. */
export const OVERSCAN_SCREENS = 1.5;
/** The window moves once the view comes this close (screens) to one of its ends. */
export const MARGIN_SCREENS = 0.5;
/** ...or once it reaches further than this (screens) past the view: it shrinks back. */
export const SLACK_SCREENS = 3;
/** The newest rows always have their content: the streaming reply, the working line, the last card. */
export const TAIL_ROWS = 4;
/** Before the first measure (a chat opening), the newest this many rows have their content. */
export const FIRST_ROWS = 40;
/** Rows arriving together render once to be measured, up to this many (see `toMeasure`). */
export const MEASURE_CAP = 150;

/** An inclusive run of row indexes. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

/**
 * The rows whose box meets [top, bottom] (scroller px), found by binary search on the rows' tops and
 * bottoms, which grow with the index. When the range falls in a gap between rows (their margins, the
 * padding under the last), the rows on either side of it.
 */
export function spanAt(count: number, topOf: (index: number) => number, bottomOf: (index: number) => number, top: number, bottom: number): Span | null {
  if (count === 0) return null;
  let low = 0;
  let high = count - 1;
  let from = count;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (bottomOf(mid) > top) {
      from = mid;
      high = mid - 1;
    } else low = mid + 1;
  }
  low = 0;
  high = count - 1;
  let to = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (topOf(mid) < bottom) {
      to = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  if (from <= to) return { from, to };
  const clamp = (index: number) => Math.min(count - 1, Math.max(0, index));
  return { from: clamp(to), to: clamp(from) };
}

/**
 * Where the window goes next, or null to leave it: it moves to `want` when the view nears one of
 * its ends (`need` is not inside it) or when it reaches past `slack` (it shrinks back). `grow
 * only`: while text is selected in the feed nothing loses its content (the selection would lose
 * the rows between its ends), so the window only widens.
 */
export function nextSpan(current: Span | null, need: Span, want: Span, slack: Span, growOnly = false): Span | null {
  if (current === null) return want;
  const near = need.from < current.from || need.to > current.to;
  const wide = current.from < slack.from || current.to > slack.to;
  if (!near && !wide) return null;
  if (!growOnly) return want.from === current.from && want.to === current.to ? null : want;
  if (!near) return null;
  return { from: Math.min(current.from, want.from), to: Math.max(current.to, want.to) };
}

/** The oldest rows always have their content: Home lands on the chat's first message. */
export const HEAD_ROWS = 3;

/**
 * Which rows have their content: the window (or, before the first measure, the newest FIRST_ROWS),
 * the newest TAIL_ROWS and the oldest HEAD_ROWS, and every pinned row (focused, used, the find
 * bar's match, rows arriving to be measured once).
 */
export function mountedRows(input: { readonly count: number; readonly span: Span | null; readonly keyAt: (index: number) => string; readonly pinned: (key: string) => boolean }): Uint8Array {
  const { count, span } = input;
  const flags = new Uint8Array(count);
  const from = span === null ? count - FIRST_ROWS : span.from;
  const to = span === null ? count - 1 : span.to;
  for (let index = 0; index < count; index += 1) {
    if ((index >= from && index <= to) || index >= count - TAIL_ROWS || index < HEAD_ROWS || input.pinned(input.keyAt(index))) flags[index] = 1;
  }
  return flags;
}

/**
 * Rows that arrive together (a page of history, the chat's first rows) render once to be measured,
 * so their empty wrappers have a real height; a batch larger than MEASURE_CAP (a long chat opening
 * from the cache) is not: its rows are measured as the view reaches them.
 */
export function toMeasure(arrived: ReadonlyArray<string>, measured: (key: string) => boolean): ReadonlyArray<string> {
  return arrived.length > MEASURE_CAP ? [] : arrived.filter((key) => !measured(key));
}

/** A placeholder's height for a row never measured: the measured rows' average, else this. */
export const ESTIMATE_PX = 96;
