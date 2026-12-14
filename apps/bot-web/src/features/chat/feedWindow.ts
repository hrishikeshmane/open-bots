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
export const MEASURE_CAP = 400;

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
 * the newest TAIL_ROWS and the oldest HEAD_ROWS, and every pinned row by index (focused, used, the
 * find bar's match, rows arriving to be measured once).
 */
export function mountedRows(input: { readonly count: number; readonly span: Span | null; readonly pinned: Iterable<number> }): Uint8Array {
  const { count, span } = input;
  const flags = new Uint8Array(count);
  const from = span === null ? count - FIRST_ROWS : span.from;
  const to = span === null ? count - 1 : span.to;
  // Ranges, then the pinned rows by index: no row's key is read (a streamed chunk in a long chat).
  flags.fill(1, Math.max(0, from), Math.max(0, Math.min(count, to + 1)));
  flags.fill(1, Math.max(0, count - TAIL_ROWS));
  flags.fill(1, 0, Math.min(count, HEAD_ROWS));
  for (const index of input.pinned) if (index >= 0 && index < count) flags[index] = 1;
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

/** The newest rows stay children of the feed's content root itself (the streaming reply, the rows you read at the bottom). */
export const FLAT_TAIL = 64;
/** Older rows are grouped into boxes of about this many (a run that joins is never split). */
export const CHUNK_ROWS = 64;
/** A box is made only of a run at least this long: rows crossing from the tail wait for company. */
export const MIN_CHUNK = 16;

/**
 * Groups the rows older than the newest FLAT_TAIL into boxes, so the content root holds a few dozen
 * children instead of every row: a streamed token grows the last row, and the browser lays out the
 * root's children again on every such change, each box from its cache in one step (in a 2,000-row
 * chat, 1.6 ms a pass flat against 0.2 ms grouped, measured). A row keeps its box once in one (its
 * element moving between parents would mount again), and joins one only while empty (nothing it
 * holds is lost). `joinedAbove(i)`: row i is drawn joined to row i - 1 (a sibling rule in the
 * stylesheet): never a box boundary between them. `assigned` (row key to box id) is kept by the
 * caller between renders; returns each row's box id, or null for a row left in the root.
 */
export function assignChunks(input: {
  readonly count: number;
  readonly keyAt: (index: number) => string;
  readonly empty: (index: number) => boolean;
  readonly joinedAbove: (index: number) => boolean;
  readonly assigned: Map<string, string>;
}): ReadonlyArray<string | null> {
  const { count, keyAt, assigned } = input;
  const ids: Array<string | null> = new Array(count).fill(null);
  for (let index = 0; index < count; index += 1) ids[index] = assigned.get(keyAt(index)) ?? null;
  // A box whose rows no longer run together (a row came between them), or whose edge splits a joined run: undone.
  const used = new Set<string>();
  for (let index = 0; index < count; ) {
    const id = ids[index] ?? null;
    let end = index + 1;
    while (end < count && id !== null && ids[end] === id) end += 1;
    if (id !== null) {
      if (used.has(id) || input.joinedAbove(index) || (end < count && input.joinedAbove(end))) {
        for (let at = index; at < end; at += 1) {
          assigned.delete(keyAt(at));
          ids[at] = null;
        }
      } else used.add(id);
    }
    index = end;
  }
  // New boxes from runs of empty rows not in one, older than the tail, cut where no run joins.
  const limit = count - FLAT_TAIL;
  for (let index = 0; index < limit; ) {
    if (ids[index] !== null || !input.empty(index) || input.joinedAbove(index)) {
      index += 1;
      continue;
    }
    let end = index;
    while (end < limit && ids[end] === null && input.empty(end) && end - index < CHUNK_ROWS) end += 1;
    while (end > index && end < count && input.joinedAbove(end)) end -= 1;
    if (end - index < MIN_CHUNK) {
      index = Math.max(end, index + 1);
      continue;
    }
    const id = keyAt(index);
    for (let at = index; at < end; at += 1) {
      assigned.set(keyAt(at), id);
      ids[at] = id;
    }
    index = end;
  }
  return ids;
}

/** A box's layout, measured while every row in it was an empty wrapper: the box's height and each row's top in it (px). */
export interface BoxLayout {
  /** The key of the row above the box (its first row's margin depends on it; "" for none), then the box's rows' keys. */
  readonly keys: ReadonlyArray<string>;
  readonly height: number;
  /** Per row of the box, in order: its top from the box's top. */
  readonly offsets: ReadonlyArray<number>;
}

/**
 * A box of rows far from the view is drawn as ONE spacer of the height it measured instead of its
 * empty wrappers: the browser's own work on every frame of a streamed reply (paint, compositing,
 * hit testing) grows with the elements in the feed, about 70 ms a second at 2,000 wrappers
 * (measured by unit feed-4). The layout to draw it with, or null to draw the box's rows: only when
 * every row in it is empty and its layout was measured with these rows, in this order, under the
 * same row (`keyAt(0)` the row above, then the box's rows: BoxLayout `keys`; read, never copied).
 */
export function spacerLayout(layout: BoxLayout | undefined, empty: boolean, count: number, keyAt: (index: number) => string): BoxLayout | null {
  if (!empty || layout === undefined || layout.keys.length !== count) return null;
  for (let index = 0; index < count; index += 1) if (layout.keys[index] !== keyAt(index)) return null;
  return layout;
}

/** A row drawn for code outside the feed (feedRows.ts: a message link, a quote's jump) keeps its content this long (ms). */
export const REVEAL_MS = 3_000;

/** A row's box as last measured with its content: its height and its margins (px). */
export interface RowBox {
  readonly height: number;
  readonly marginTop: number;
  readonly marginBottom: number;
}

/**
 * A box's layout from its rows' measured boxes, with no layout read: the rows stack in a column
 * (flex: margins never collapse), so the box is the sum of its rows' margin boxes and each row's top
 * is the sum before it plus its own top margin. Null when any row's box is unknown. `keys` as
 * BoxLayout's: the row above the box, then the box's rows.
 */
export function stackLayout(keys: ReadonlyArray<string>, boxes: ReadonlyArray<RowBox | null>): BoxLayout | null {
  const offsets: Array<number> = [];
  let y = 0;
  for (const box of boxes) {
    if (box === null) return null;
    y += box.marginTop;
    offsets.push(y);
    y += box.height + box.marginBottom;
  }
  return { keys, height: y, offsets };
}
