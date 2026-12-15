/**
 * The feed's window in the page (feedWindow.ts has the rules): measures every row with content
 * (a ResizeObserver on its wrapper), finds the rows near the view by their offsets, and says which
 * rows render their content. When the window moves while you read, the first row in view is held
 * where it was: scrollTop takes its shift (nothing, where the browser's own scroll anchoring already
 * did it). While the feed follows the bottom (`anchored`), the feed's own follow keeps it there.
 *
 * Kept with content whatever the window: the row with the focus, rows you pressed or typed in (their
 * own state, Show more or an open step group, would be lost with their content), the rows `keep`
 * names (the find bar's match), every row while text is selected in the feed, and every row while
 * the page prints.
 */
import { createElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type RefObject, type SyntheticEvent } from "react";
import { flushSync } from "react-dom";

import { EMPTY_ATTR, ESTIMATE_PX, FLAT_TAIL, MARGIN_SCREENS, OVERSCAN_SCREENS, REVEAL_MS, SLACK_SCREENS, assignChunks, mountedRows, nextSpan, spacerLayout, spanAt, stackLayout, toMeasure, type BoxLayout, type RowBox, type Span } from "./feedWindow";
import { registerFeedRows } from "../../lib/feedRows";
import { createIndexByKey, firstChange } from "./feedTail";

interface KeyedRow {
  readonly key: string;
}

export interface FeedWindow {
  /** Per row index: 1 when the row renders its content. */
  readonly mounted: Uint8Array;
  /** A placeholder's height: the row's measured height, else the measured rows' average. */
  readonly heightOf: (key: string) => number;
  /** On every row wrapper (stable). */
  readonly rowRef: (node: HTMLDivElement | null) => (() => void) | undefined;
  /** The scroller's scroll. */
  readonly onScroll: () => void;
  /** The scroller's clicks and key presses, pointer presses, and focus coming and going (capture phase). */
  readonly onPress: (event: SyntheticEvent) => void;
  readonly onPointerDown: () => void;
  readonly onFocus: (event: SyntheticEvent) => void;
  readonly onBlur: (event: SyntheticEvent) => void;
  /** The first rows of `list` in view and their tops' distance from the view's top (read the layout: call before a commit changes it). */
  readonly anchorIn: (list: ReadonlyArray<KeyedRow>) => ReadonlyArray<HeldRow> | null;
  /** Call in the feed's last layout effect, after its own scroll work for the commit. */
  readonly afterCommit: () => void;
  /** Changes whenever which rows have content may have changed (for work that reads the rendered rows). */
  readonly version: string;
  /**
   * The rows' elements (one per row, in order) as the content root's children: older rows in boxes
   * (feedWindow `assignChunks`), a box of empty rows as one spacer. Given a function, it is asked
   * only for the rows drawn: never for a row inside a spacer.
   */
  readonly group: (elements: ReadonlyArray<ReactElement> | ((index: number) => ReactElement)) => ReadonlyArray<ReactElement>;
  /** A row's top in the scroller's content (px), with an element or inside a spacer; null when it isn't drawn. */
  readonly topOf: (key: string) => number | null;
  /** The rows as last committed, in order, and whether each has its content in the DOM (a row in a spacer has no element). */
  readonly shown: () => ReadonlyArray<{ readonly key: string; readonly filled: boolean }>;
}

/**
 * True while the page prints: from the browser's beforeprint (rendered at once, before it lays the
 * page out) or a print media match, until afterprint.
 */
let printingPage = false;
/** Whether the page prints now: a feed's scroll and its history paging stand still meanwhile. */
export function isPrinting(): boolean {
  return printingPage;
}

function usePrinting(onStart: () => void): boolean {
  const [printing, setPrinting] = useState(false);
  const started = useRef(onStart);
  started.current = onStart;
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("print");
    const start = () => {
      printingPage = true;
      started.current();
      flushSync(() => setPrinting(true));
    };
    // Not while the page still matches print: a print to PDF sends afterprint while print media
    // stays on (the browser's own print, and print media turned on by a tool), and the page is
    // still laid out for paper then; its change back ends the print.
    const end = () => {
      if (media.matches) return;
      printingPage = false;
      setPrinting(false);
    };
    const change = () => (media.matches ? start() : end());
    window.addEventListener("beforeprint", start);
    window.addEventListener("afterprint", end);
    media.addEventListener?.("change", change);
    return () => {
      window.removeEventListener("beforeprint", start);
      window.removeEventListener("afterprint", end);
      media.removeEventListener?.("change", change);
    };
  }, []);
  return printing;
}

/** The attribute on a box of older rows (feedWindow `assignChunks`). */
export const CHUNK_ATTR = "data-feed-chunk";
/** The attribute on a box drawn as one spacer: every row in it empty, none with an element (feedWindow `spacerLayout`); its rows' keys are in `data-row-keys`, space-separated, for a reader of the page (QA scripts). */
export const SPACER_ATTR = "data-feed-spacer";
/**
 * What a row's margins depend on: its classes and, when it joins the row above, whether that one has
 * a reaction hanging under it (theme.css `[data-reacted] + [data-joined]`). Read from the row's
 * element when it is measured, and from its React element when its box is drawn: equal, the margins
 * read then hold.
 */
const marginKey = (className: string | undefined, joined: boolean, aboveReacted: boolean) => `${className ?? ""}|${joined ? (aboveReacted ? 2 : 1) : 0}`;
const marginKeyOf = (element: ReactElement | undefined, above: ReactElement | undefined) => {
  const props = (element?.props ?? {}) as Record<string, unknown>;
  const joined = props["data-joined"] !== undefined && props["data-joined"] !== false;
  return marginKey(props.className as string | undefined, joined, joined && Boolean((above?.props as Record<string, unknown> | undefined)?.["data-reacted"]));
};
/**
 * A box's ref, made outside the hook: a function made in a render keeps that whole render's scope
 * alive (its rows, every row object a full derive made then), so one box ref per box made in 50
 * different renders held 50 old copies of the chat (about 13 MB at 2,000 rows, heap snapshot diff).
 */
function boxRefFor(boxes: Map<string, HTMLElement>, id: string) {
  return (node: HTMLDivElement | null): (() => void) | undefined => {
    if (node === null) return undefined;
    boxes.set(id, node);
    return () => {
      if (boxes.get(id) === node) boxes.delete(id);
    };
  };
}
const sameElements = (a: ReadonlyArray<ReactElement>, b: ReadonlyArray<ReactElement>) => a.length === b.length && a.every((element, index) => element === b[index]);

const keyOf = (target: EventTarget | null): string | null => (target instanceof Node ? ((target instanceof Element ? target : target.parentElement)?.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey ?? null) : null);
/** What holds a row's own state when used: a button, a field, a disclosure. */
const STATEFUL = "button, a, input, textarea, select, summary, details, [role=button], [aria-expanded], [contenteditable]";
/** Rows between a selection's ends keep their content, up to this many. */
const SELECTION_ROWS = 200;

/** The element's top in its scroller's content (px), through the offset parents between them. */
/** A row in view and how far its top sat from the view's top. */
export interface HeldRow {
  readonly key: string;
  readonly offset: number;
}

/** Puts the first of `rows` still in the chat back where it sat (scrollTop takes its shift); false when none is. `topOf`: a row's top in the content, null when it is not drawn. */
export function holdAt(rows: ReadonlyArray<HeldRow>, scroller: HTMLElement, topOf: (key: string) => number | null): boolean {
  for (const held of rows) {
    const top = topOf(held.key);
    if (top === null) continue;
    const shift = top - scroller.scrollTop - held.offset;
    if (Math.abs(shift) >= 1) scroller.scrollTop += shift;
    return true;
  }
  return false;
}

export function topIn(element: HTMLElement, scroller: HTMLElement): number {
  let top = 0;
  let node: HTMLElement | null = element;
  while (node !== null && node !== scroller) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return top;
}

/** The window's indexes in `rows`: by its end rows' keys, or, where one left the chat, its last indexes. */
function resolveSpan(span: { readonly from: string; readonly to: string; readonly fromIndex: number; readonly toIndex: number } | null, rows: ReadonlyArray<KeyedRow>): Span | null {
  if (span === null || rows.length === 0) return null;
  // Where they were (a streamed chunk moves no row): no walk over every row.
  if (rows[span.fromIndex]?.key === span.from && rows[span.toIndex]?.key === span.to) return { from: span.fromIndex, to: span.toIndex };
  let from = -1;
  let to = -1;
  for (let index = 0; index < rows.length; index += 1) {
    const key = rows[index]!.key;
    if (key === span.from) from = index;
    if (key === span.to) to = index;
  }
  const last = rows.length - 1;
  if (from === -1) from = Math.min(span.fromIndex, last);
  if (to === -1) to = Math.min(span.toIndex, last);
  return from <= to ? { from, to } : { from: to, to: from };
}

/** The rows between the ends of a selection in the feed (none when it is longer than SELECTION_ROWS). */
function selectedRows(rows: ReadonlyArray<KeyedRow>, indexOf: (key: string) => number): ReadonlyArray<string> {
  const selection = typeof document === "undefined" || typeof document.getSelection !== "function" ? null : document.getSelection();
  if (selection === null || selection.isCollapsed) return [];
  const anchor = keyOf(selection.anchorNode);
  const focus = keyOf(selection.focusNode);
  if (anchor === null || focus === null) return [];
  const a = indexOf(anchor);
  const b = indexOf(focus);
  if (a === -1 || b === -1 || Math.abs(a - b) > SELECTION_ROWS) return [];
  return rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((row) => row.key);
}

export function useFeedWindow(options: {
  readonly rows: ReadonlyArray<KeyedRow>;
  readonly scroller: RefObject<HTMLDivElement | null>;
  readonly content: RefObject<HTMLDivElement | null>;
  /** Rows that keep their content (the find bar's active match). */
  readonly keep?: ReadonlyArray<string> | undefined;
  /** True while the feed follows the bottom. */
  readonly anchored: () => boolean;
  /** Row `index` is drawn joined to the row above it (a sibling rule): never split into two boxes. */
  readonly joinedAbove?: ((index: number) => boolean) | undefined;
}): FeedWindow {
  const { rows, scroller, content } = options;
  const rowsNow = useRef(rows);
  rowsNow.current = rows;
  const anchored = useRef(options.anchored);
  anchored.current = options.anchored;
  const heights = useRef(new Map<string, number>());
  // Each row's margins as last measured with its content, and what they depend on (marginKey).
  const margins = useRef(new Map<string, { readonly key: string; readonly top: number; readonly bottom: number }>());
  const total = useRef({ sum: 0, count: 0 });
  const elements = useRef(new Map<string, HTMLElement>());
  const pressed = useRef(new Set<string>());
  const focused = useRef<string | null>(null);
  // A never-measured row's guess, fixed the first time it is drawn empty: the average moving on
  // never re-heights rows above the view.
  const guesses = useRef(new Map<string, number>());
  const pointerDown = useRef(false);
  // The window by its end rows' keys (older rows arriving above shift indexes, not keys), and the
  // indexes, for when an end row leaves the chat (the working line at a run's end).
  const [span, setSpan] = useState<{ readonly from: string; readonly to: string; readonly fromIndex: number; readonly toIndex: number } | null>(null);
  const spanNow = useRef(span);
  const [version, setVersion] = useState(0);
  const held = useRef<ReadonlyArray<HeldRow> | null>(null);
  // Every key seen (and the rows that were read for it), and the rows still to be measured once (they arrived together: a page of history).
  const seen = useRef(new Set<string>());
  const seenRows = useRef<ReadonlyArray<KeyedRow> | null>(null);
  const measuring = useRef(new Set<string>());
  // The rows as last committed (their wrappers are in the DOM), to read where the reader is before a commit.
  const committed = useRef<ReadonlyArray<KeyedRow>>([]);
  const frame = useRef<number | null>(null);

  spanNow.current = span;
  // Where the reader was: the last scroll seen before a print (reading scrollTop as it starts would
  // lay the page out for paper first, where the feed doesn't scroll).
  const readTop = useRef<number | null>(null);
  const printTop = useRef<number | null>(null);
  const printing = usePrinting(() => {
    printTop.current ??= readTop.current;
  });
  // The first commit after a print: the reader's own scroll back, and no row held through paper
  // layout (the feed's commit would move it back to where paper put it).
  useLayoutEffect(() => {
    if (printing || printTop.current === null) return;
    if (scroller.current !== null) scroller.current.scrollTop = printTop.current;
    printTop.current = null;
    held.current = null;
  }, [printing, scroller]);

  const keep = options.keep;
  const keepSet = keep === undefined || keep.length === 0 ? null : new Set(keep);
  // Each row's index by key, kept from where the rows changed (a streamed chunk: the last rows).
  const indexByKey = useRef<((rows: ReadonlyArray<KeyedRow>) => ReadonlyMap<string, number>) | null>(null);
  indexByKey.current ??= createIndexByKey<KeyedRow>();
  const indexes = indexByKey.current(rows);
  const indexOf = (key: string) => indexes.get(key) ?? -1;
  const spanIndexes = resolveSpan(span, rows);
  // The focused row and its neighbours (the arrow keys' next stop).
  const pinnedKeys = new Set<string>(keep ?? []);
  if (focused.current !== null) {
    const at = indexOf(focused.current);
    for (const index of [at - 1, at, at + 1]) if (at !== -1 && index >= 0 && index < rows.length) pinnedKeys.add(rows[index]!.key);
  }
  for (const key of selectedRows(rows, indexOf)) pinnedKeys.add(key);
  // A row a link opened (`data-linked`) or that rings (`data-kept`, lib/cards.ts): its content stays.
  for (const row of content.current?.querySelectorAll<HTMLElement>(`:scope > [data-linked], :scope > [data-kept], :scope > [${CHUNK_ATTR}] > [data-linked], :scope > [${CHUNK_ATTR}] > [data-kept]`) ?? []) if (row.dataset.rowKey) pinnedKeys.add(row.dataset.rowKey);
  // Rows drawn for code outside the feed (feedRows.ts), for a moment.
  const revealed = useRef(new Map<string, number>());
  const now = typeof performance === "undefined" ? 0 : performance.now();
  for (const [key, until] of revealed.current) {
    if (until < now) revealed.current.delete(key);
    else pinnedKeys.add(key);
  }
  // New rows: only where the rows changed (every row before that was seen when it was read).
  const arrived: Array<string> = [];
  for (let index = firstChange(seenRows.current, rows); index < rows.length; index += 1) {
    const key = rows[index]!.key;
    if (!seen.current.has(key)) arrived.push(key);
  }
  seenRows.current = rows;
  for (const key of arrived) seen.current.add(key);
  for (const key of toMeasure(arrived, (key) => heights.current.has(key))) measuring.current.add(key);
  const pinnedIndexes: Array<number> = [];
  for (const set of [pinnedKeys, pressed.current, measuring.current]) for (const key of set) pinnedIndexes.push(indexOf(key));
  // Printing: every row has its content, so the page prints the whole chat (index.css @media print).
  if (printing) for (let index = 0; index < rows.length; index += 1) pinnedIndexes.push(index);
  const mounted = mountedRows({ count: rows.length, span: spanIndexes, pinned: pinnedIndexes });
  // Older rows in boxes: kept between renders by row key.
  const chunkOf = useRef(new Map<string, string>());
  const joinedAbove = options.joinedAbove;
  // A streamed chunk changes only rows in the flat tail, never boxed: the boxes stand as they were
  // while the rows before it and their flags are the same (assignChunks reads nothing else of them).
  const chunkCache = useRef<{ readonly rows: ReadonlyArray<KeyedRow>; readonly mounted: Uint8Array; readonly ids: ReadonlyArray<string | null> } | null>(null);
  const keptChunks = (() => {
    const before = chunkCache.current;
    const count = rows.length;
    if (before === null) return null;
    const from = firstChange(before.rows, rows);
    const limit = count - FLAT_TAIL;
    if (from <= limit) return null;
    for (let index = 0; index < Math.min(count, limit + 1); index += 1) if (before.mounted[index] !== mounted[index]) return null;
    // No box ends just before a changed row or holds one (after rows left the end, a box can reach
    // into the tail): its edge's join may have changed. Rows that came at the end are past `before`'s
    // ids (undefined), so they go the full way too, where a box may form of them.
    for (let index = Math.max(0, from - 1); index < count; index += 1) if (before.ids[index] !== null) return null;
    return before.ids;
  })();
  const chunks = keptChunks ?? assignChunks({ count: rows.length, keyAt: (index) => rows[index]!.key, empty: (index) => mounted[index] === 0, joinedAbove: joinedAbove ?? (() => false), assigned: chunkOf.current });
  chunkCache.current = { rows, mounted, ids: chunks };
  const chunkElements = useRef(new Map<string, { readonly children: ReadonlyArray<ReactElement>; readonly element: ReactElement }>());
  // A box of empty rows, once measured, is drawn as one spacer (feedWindow `spacerLayout`): its layout by box id.
  const layouts = useRef(new Map<string, BoxLayout>());
  const spacerElements = useRef(new Map<string, { readonly layout: BoxLayout; readonly element: ReactElement }>());
  // Each box's element (a box of rows or a spacer: the same element), by box id.
  const boxes = useRef(new Map<string, HTMLElement>());
  const boxRefs = useRef(new Map<string, (node: HTMLDivElement | null) => (() => void) | undefined>());
  const boxRef = (id: string) => {
    let ref = boxRefs.current.get(id);
    if (ref === undefined) {
      ref = boxRefFor(boxes.current, id);
      boxRefs.current.set(id, ref);
    }
    return ref;
  };
  // The boxes drawn as spacers (box id: its layout), as this render draws them, and as committed. A row's
  // box is found by its key (chunkOf), its top in the box by its place in the layout: nothing per row is
  // made on a render.
  const drawnSpacers = useRef(new Map<string, BoxLayout>());
  const shownSpacers = useRef(drawnSpacers.current);
  // Boxes this render draws with every row empty: measured once committed, then drawn as spacers.
  const unmeasured = useRef<ReadonlyArray<{ readonly id: string; readonly keys: ReadonlyArray<string> }>>([]);
  const group = (elements: ReadonlyArray<ReactElement> | ((index: number) => ReactElement)): ReadonlyArray<ReactElement> => {
    const elementAt = typeof elements === "function" ? elements : (index: number) => elements[index]!;
    const count = typeof elements === "function" ? rows.length : elements.length;
    const out: Array<ReactElement> = [];
    const made = new Map<string, { readonly children: ReadonlyArray<ReactElement>; readonly element: ReactElement }>();
    const madeSpacers = new Map<string, { readonly layout: BoxLayout; readonly element: ReactElement }>();
    const spacers = new Map<string, BoxLayout>();
    const measure: Array<{ readonly id: string; readonly keys: ReadonlyArray<string> }> = [];
    for (let index = 0; index < count; ) {
      const id = chunks[index] ?? null;
      if (id === null) {
        out.push(elementAt(index));
        index += 1;
        continue;
      }
      let end = index + 1;
      while (end < count && chunks[end] === id) end += 1;
      let empty = true;
      for (let at = index; at < end && empty; at += 1) if (mounted[at] === 1) empty = false;
      const from = index;
      const size = end - index + 1;
      const keyAt = (at: number) => (at === 0 ? (from === 0 ? "" : rows[from - 1]!.key) : rows[from + at - 1]!.key);
      let layout = spacerLayout(layouts.current.get(id), empty, size, keyAt);
      // Every row measured with its content (a page of history just measured, rows the view left):
      // the box's layout from those measurements, so it is a spacer at once, with no layout read
      // and no render of its empty rows first.
      if (layout === null && empty) {
        const boxes: Array<RowBox | null> = [];
        for (let at = index; at < end; at += 1) {
          const key = rows[at]!.key;
          const known = margins.current.get(key);
          boxes.push(known !== undefined && known.key === marginKeyOf(elementAt(at), at === 0 ? undefined : elementAt(at - 1)) ? { height: heightOf(key), marginTop: known.top, marginBottom: known.bottom } : null);
          if (boxes[boxes.length - 1] === null) break;
        }
        layout = boxes.length === end - index ? stackLayout(Array.from({ length: size }, (_, at) => keyAt(at)), boxes) : null;
        if (layout !== null) layouts.current.set(id, layout);
      }
      if (layout !== null) {
        const kept = spacerElements.current.get(id);
        const element = kept !== undefined && kept.layout === layout ? kept.element : createElement("div", { "aria-hidden": true, className: "flex flex-col", [CHUNK_ATTR]: "", [SPACER_ATTR]: "", "data-row-keys": layout.keys.slice(1).join(" "), key: `chunk:${id}`, ref: boxRef(id), style: { height: layout.height } });
        madeSpacers.set(id, { layout, element });
        spacers.set(id, layout);
        out.push(element);
        index = end;
        continue;
      }
      // Drawn as rows: a layout from before is stale once any row in it had content (heights change).
      layouts.current.delete(id);
      if (empty) measure.push({ id, keys: Array.from({ length: end - index + 1 }, (_, at) => keyAt(at)) });
      const children: Array<ReactElement> = [];
      for (let at = index; at < end; at += 1) children.push(elementAt(at));
      const kept = chunkElements.current.get(id);
      // The same rows' elements: the same box element, which React skips whole.
      const element = kept !== undefined && sameElements(kept.children, children) ? kept.element : createElement("div", { className: "flex flex-col", [CHUNK_ATTR]: "", key: `chunk:${id}`, ref: boxRef(id) }, children);
      made.set(id, { children, element });
      out.push(element);
      index = end;
    }
    chunkElements.current = made;
    spacerElements.current = madeSpacers;
    drawnSpacers.current = spacers;
    unmeasured.current = measure;
    return out;
  };
  useLayoutEffect(() => {
    shownSpacers.current = drawnSpacers.current;
  });
  const heightOf = useCallback((key: string) => {
    const measured = heights.current.get(key);
    if (measured !== undefined) return measured;
    let guess = guesses.current.get(key);
    if (guess === undefined) {
      guess = total.current.count > 0 ? Math.round(total.current.sum / total.current.count) : ESTIMATE_PX;
      guesses.current.set(key, guess);
    }
    return guess;
  }, []);

  // Where the reader is, read before this render's commit changes any row: held after it (afterCommit).
  // Not while the feed follows the bottom: it keeps the view there itself.
  const element = scroller.current;
  held.current = element !== null && !anchored.current() && committed.current.length > 0 ? hold(element, committed.current) : null;

  /** Where a committed row is in the content: its element's box, or its place in a spacer (no element, no content). */
  function placeOf(key: string, scrollerElement: HTMLElement): { readonly top: number; readonly height: number; readonly empty: boolean } | null {
    const row = elements.current.get(key);
    if (row !== undefined) return { top: topIn(row, scrollerElement), height: row.offsetHeight, empty: row.hasAttribute(EMPTY_ATTR) };
    const id = chunkOf.current.get(key);
    const layout = id === undefined ? undefined : shownSpacers.current.get(id);
    const box = id === undefined ? undefined : boxes.current.get(id);
    const at = layout === undefined ? -1 : layout.keys.indexOf(key);
    if (layout === undefined || box === undefined || at < 1) return null;
    return { top: topIn(box, scrollerElement) + layout.offsets[at - 1]!, height: heightOf(key), empty: true };
  }

  /** The first row in view and how far its top sits from the view's top, to hold it there. */
  function hold(scrollerElement: HTMLElement, list: ReadonlyArray<KeyedRow>) {
    const top = scrollerElement.scrollTop;
    const at = (index: number) => placeOf(list[index]!.key, scrollerElement);
    let low = 0;
    let high = list.length - 1;
    let found = false;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const place = at(mid);
      if (place === null) return null;
      if (place.top + place.height > top) {
        found = true;
        high = mid - 1;
      } else low = mid + 1;
    }
    if (!found) return null;
    // The row held is the first whose top is in view and that has its content: a row that starts
    // above the view can change its own height (a long reply folds as it mounts), and holding its
    // top would move everything under it; a blank wrapper (a view that landed in rows not yet
    // filled, measured at another chat width) would move the rows the reader came from. Else the
    // first row whose top is in view, else the first row the view meets.
    let start = Math.max(0, low);
    const bottom = top + scrollerElement.clientHeight;
    let topInView = -1;
    for (let index = start; index < list.length; index += 1) {
      const place = at(index);
      if (place === null) break;
      const rowTop = place.top;
      if (rowTop >= bottom) break;
      if (rowTop < top) continue;
      if (topInView === -1) topInView = index;
      if (!place.empty) {
        topInView = index;
        break;
      }
    }
    if (topInView !== -1) start = topInView;
    // A few rows from there: a day's caption is keyed by the message under it and goes when older
    // rows arrive, so the first of these still in the chat after the commit is held.
    const rows: Array<HeldRow> = [];
    for (let index = start; index < list.length && rows.length < 4; index += 1) {
      const place = at(index);
      if (place !== null) rows.push({ key: list[index]!.key, offset: place.top - top });
    }
    return rows;
  }

  /** Moves the window if the view needs it (reads layout only: offsets of a few rows). */
  const update = useCallback((sync = false) => {
    const element = scroller.current;
    const list = rowsNow.current;
    if (element === null || list.length === 0) return;
    const view = element.clientHeight;
    if (view <= 0) return;
    const places = new Map<number, ReturnType<typeof placeOf>>();
    const at = (index: number) => {
      if (!places.has(index)) places.set(index, placeNow.current(list[index]!.key, element));
      return places.get(index)!;
    };
    for (const index of [0, list.length - 1]) if (at(index) === null) return;
    const topOf = (index: number) => at(index)?.top ?? 0;
    const bottomOf = (index: number) => {
      const place = at(index);
      return place === null ? 0 : place.top + place.height;
    };
    const top = element.scrollTop;
    const around = (screens: number) => spanAt(list.length, topOf, bottomOf, top - screens * view, top + view + screens * view)!;
    // Selecting with the pointer down (it may drag past the window's end): only widen.
    const selection = pointerDown.current && typeof document.getSelection === "function" ? document.getSelection() : null;
    const selecting = selection !== null && !selection.isCollapsed && selection.rangeCount > 0 && content.current?.contains(selection.getRangeAt(0).commonAncestorContainer) === true;
    const next = nextSpan(resolveSpan(spanNow.current, list), around(MARGIN_SCREENS), around(OVERSCAN_SCREENS), around(SLACK_SCREENS), selecting);
    if (next === null) return;
    const value = { from: list[next.from]!.key, to: list[next.to]!.key, fromIndex: next.from, toIndex: next.to };
    spanNow.current = value;
    // From a frame (a scroll): rendered in that frame, so no frame shows the rows still empty and
    // no scroll lands between the hold and its correction.
    if (sync) flushSync(() => setSpan(value));
    else setSpan(value);
  }, [scroller, content]);

  // Where the reader is now, kept after every hold, window move and scrolled frame: a row that
  // changes height with no commit (the chat width changed, a reply folded as it mounted, a picture
  // loaded) is held against it as the browser lays it out (the observer below), before it paints.
  // Once a scroll came since it was read, the place is the reader's, not held. A scroll event, not
  // a changed scrollTop: content that shrinks clamps scrollTop with no scroll event yet, and that is
  // just when the row in view must be put back.
  const reading = useRef<ReadonlyArray<HeldRow> | null>(null);
  const scrolled = useRef(false);
  // Where the last commit (its holds and moves) left scrollTop: a scroll event there is that write's echo, not the reader.
  const committedTop = useRef<number | null>(null);
  const holdNow = useRef(hold);
  holdNow.current = hold;
  const placeNow = useRef(placeOf);
  placeNow.current = placeOf;
  /** A committed row's top in the scroller's content, with an element or in a spacer. */
  const topOfKey = useCallback((key: string): number | null => {
    const element = scroller.current;
    return element === null ? null : (placeNow.current(key, element)?.top ?? null);
  }, [scroller]);
  const capture = useCallback(() => {
    const element = scroller.current;
    scrolled.current = false;
    reading.current = element !== null && !anchored.current() && committed.current.length > 0 ? holdNow.current(element, committed.current) : null;
  }, [scroller]);

  const schedule = useCallback(() => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      update(true);
      // After this frame's scroll events: a resize later in the frame holds where the reader now is
      // (the echo of the feed's own write keeps the place the commit held).
      if (scrolled.current) capture();
    });
  }, [update, capture]);
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  // Measured as they render: a row's height is known before it empties.
  const observer = useRef<ResizeObserver | null>(null);
  const measure = useCallback(() => {
    if (observer.current !== null || typeof ResizeObserver === "undefined") return observer.current;
    observer.current = new ResizeObserver((entries) => {
      // Rows changed size after the layout the reader last saw: the row in view stays where it was.
      const element = scroller.current;
      const anchor = reading.current;
      if (anchor !== null && element !== null && !scrolled.current && !anchored.current() && holdAt(anchor, element, topOfKey)) capture();
      let fresh = false;
      for (const entry of entries) {
        const row = entry.target as HTMLElement;
        if (row.hasAttribute(EMPTY_ATTR)) continue;
        const key = row.dataset.rowKey;
        if (key === undefined) continue;
        const height = entry.borderBoxSize?.[0]?.blockSize ?? row.offsetHeight;
        const before = heights.current.get(key);
        if (measuring.current.delete(key)) fresh = true;
        if (before === undefined) {
          fresh = true;
          total.current = { sum: total.current.sum + height, count: total.current.count + 1 };
        } else total.current = { sum: total.current.sum + height - before, count: total.current.count };
        heights.current.set(key, height);
        // Its margins, read again only when what they depend on changed (not on every streamed chunk).
        const joined = row.hasAttribute("data-joined");
        const marks = marginKey(row.className, joined, joined && row.previousElementSibling?.hasAttribute("data-reacted") === true);
        if (margins.current.get(key)?.key !== marks) {
          const style = getComputedStyle(row);
          margins.current.set(key, { key: marks, top: Number.parseFloat(style.marginTop) || 0, bottom: Number.parseFloat(style.marginBottom) || 0 });
        }
      }
      // Rows measured for the first time may empty now.
      if (fresh) setVersion((value) => value + 1);
      schedule();
    });
    return observer.current;
  }, [schedule, scroller, capture, topOfKey]);
  useEffect(() => () => observer.current?.disconnect(), []);

  // Only rows with content are watched: an empty wrapper's height is the one it was given, and the
  // browser checks every watched element on every frame (2,000 wrappers: ~18 ms a second of a
  // streamed reply). A wrapper that fills or empties is the same element: `watch` follows it.
  const watched = useRef(new WeakSet<Element>());
  const watch = useCallback(
    (node: HTMLElement) => {
      const want = !node.hasAttribute(EMPTY_ATTR);
      if (want === watched.current.has(node)) return;
      if (want) {
        measure()?.observe(node);
        watched.current.add(node);
      } else {
        observer.current?.unobserve(node);
        watched.current.delete(node);
      }
    },
    [measure],
  );
  const rowRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (node === null) return undefined;
      const key = node.dataset.rowKey;
      if (key === undefined) return undefined;
      elements.current.set(key, node);
      watch(node);
      return () => {
        if (elements.current.get(key) === node) elements.current.delete(key);
        observer.current?.unobserve(node);
        watched.current.delete(node);
      };
    },
    [watch],
  );
  // After each commit: rows that filled are watched, rows that emptied are not.
  // The rows with content as last committed: a few dozen keys, not a map of every row per commit.
  const wasMounted = useRef(new Set<string>());
  useLayoutEffect(() => {
    const next = new Set<string>();
    for (let index = 0; index < rows.length; index += 1) if (mounted[index] === 1) next.add(rows[index]!.key);
    for (const key of next) {
      if (wasMounted.current.has(key)) continue;
      const node = elements.current.get(key);
      if (node !== undefined) watch(node);
    }
    for (const key of wasMounted.current) {
      if (next.has(key)) continue;
      const node = elements.current.get(key);
      if (node !== undefined) watch(node);
    }
    wasMounted.current = next;
  });

  const afterCommit = useCallback(() => {
    const element = scroller.current;
    const anchor = held.current;
    held.current = null;
    committed.current = rowsNow.current;
    // Boxes drawn with every row empty: measured (one layout read), then drawn as spacers in a render
    // before this frame paints. A spacer has the box's height, so nothing moves.
    let measuredBox = false;
    for (const { id, keys } of unmeasured.current) {
      const box = boxes.current.get(id);
      if (box === undefined || box.hasAttribute(SPACER_ATTR)) continue;
      const inBox = keys.slice(1).map((key) => elements.current.get(key));
      if (inBox.some((row) => row === undefined || row.parentElement !== box || !row.hasAttribute(EMPTY_ATTR))) continue;
      const frame = box.getBoundingClientRect();
      layouts.current.set(id, { keys, height: frame.height, offsets: inBox.map((row) => row!.getBoundingClientRect().top - frame.top) });
      measuredBox = true;
    }
    unmeasured.current = [];
    if (measuredBox) setVersion((value) => value + 1);
    const find = topOfKey;
    if (anchor !== null && element !== null && !anchored.current()) {
      holdAt(anchor, element, find);
      // Rows this commit mounted may change height in a render of their own right after it (a long
      // reply folds once measured): the same place is held again once those have run, before paint.
      // Not once anything else scrolled the feed in that task (the find bringing its match into view).
      queueMicrotask(() => {
        if (anchored.current() || !element.isConnected || element.scrollTop !== committedTop.current) return;
        holdAt(anchor, element, find);
        committedTop.current = element.scrollTop;
        capture();
      });
    }
    update();
    capture();
    committedTop.current = element?.scrollTop ?? null;
  }, [scroller, update, capture, topOfKey]);

  // Code outside the feed finds a row by its key through the window (feedRows.ts): a row in a spacer has no element until drawn.
  useEffect(
    () =>
      registerFeedRows({
        root: () => scroller.current,
        has: (key) => rowsNow.current.some((row) => row.key === key),
        reveal: (key) => {
          revealed.current.set(key, performance.now() + REVEAL_MS);
          setVersion((value) => value + 1);
        },
      }),
    [scroller],
  );
  const shown = useCallback(() => committed.current.map((row) => ({ key: row.key, filled: wasMounted.current.has(row.key) })), []);

  // Rows that left the chat (a deleted message, another chat's rows) are forgotten.
  const count = rows.length;
  const first = rows[0]?.key;
  useLayoutEffect(() => {
    const keys = new Set(rowsNow.current.map((row) => row.key));
    for (const key of pressed.current) if (!keys.has(key)) pressed.current.delete(key);
    for (const key of guesses.current.keys()) if (!keys.has(key)) guesses.current.delete(key);
    for (const key of seen.current) if (!keys.has(key)) seen.current.delete(key);
    for (const key of measuring.current) if (!keys.has(key)) measuring.current.delete(key);
    for (const key of chunkOf.current.keys()) if (!keys.has(key)) chunkOf.current.delete(key);
    for (const id of layouts.current.keys()) if (!keys.has(id)) layouts.current.delete(id);
    for (const key of margins.current.keys()) if (!keys.has(key)) margins.current.delete(key);
    for (const id of boxRefs.current.keys()) if (!keys.has(id)) boxRefs.current.delete(id);
    for (const [key, height] of heights.current) {
      if (keys.has(key)) continue;
      heights.current.delete(key);
      total.current = { sum: total.current.sum - height, count: total.current.count - 1 };
    }
  }, [count, first]);

  // A row keeps its content once you used something in it that has its own state (Show more, a
  // step group, a field): a click on it, or Enter or Space. Not a press alone: every touch that
  // scrolls starts with one.
  const onPress = useCallback((event: SyntheticEvent) => {
    const press = event.nativeEvent;
    if (press instanceof KeyboardEvent && press.key !== "Enter" && press.key !== " ") return;
    if (!(event.target instanceof Element) || event.target.closest(STATEFUL) === null) return;
    const key = keyOf(event.target);
    if (key !== null) pressed.current.add(key);
  }, []);
  useEffect(() => {
    const up = () => {
      pointerDown.current = false;
    };
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);
  const onPointerDown = useCallback(() => {
    pointerDown.current = true;
  }, []);
  // The focus moving to another row: render, so its neighbours and the first rows fill (↑, ↓, Home).
  const onFocus = useCallback((event: SyntheticEvent) => {
    const key = keyOf(event.target);
    if (key === focused.current) return;
    focused.current = key;
    if (key !== null) setVersion((value) => value + 1);
  }, []);
  const onBlur = useCallback(
    (event: SyntheticEvent) => {
      const next = keyOf((event.nativeEvent as FocusEvent).relatedTarget);
      focused.current = next;
      if (next === null) schedule();
    },
    [schedule],
  );

  const anchorIn = useCallback(
    (list: ReadonlyArray<KeyedRow>) => {
      const element = scroller.current;
      return element === null || list.length === 0 ? null : hold(element, list);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scroller],
  );

  const onScroll = useCallback(() => {
    readTop.current = scroller.current?.scrollTop ?? null;
    if (scroller.current?.scrollTop !== committedTop.current) {
      committedTop.current = null;
      scrolled.current = true;
    }
    schedule();
  }, [schedule, scroller]);

  return { mounted, heightOf, rowRef, anchorIn, onScroll, onPress, onPointerDown, onFocus, onBlur, afterCommit, group, topOf: topOfKey, shown, version: `${version}:${spanIndexes?.from ?? -1}:${spanIndexes?.to ?? -1}` };
}
