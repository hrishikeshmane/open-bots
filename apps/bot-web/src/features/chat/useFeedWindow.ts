/**
 * The feed's window in the page (feedWindow.ts has the rules): measures every row with content
 * (a ResizeObserver on its wrapper), finds the rows near the view by their offsets, and says which
 * rows render their content. When the window moves while you read, the first row in view is held
 * where it was: scrollTop takes its shift (nothing, where the browser's own scroll anchoring already
 * did it). While the feed follows the bottom (`anchored`), the feed's own follow keeps it there.
 *
 * Kept with content whatever the window: the row with the focus, rows you pressed or typed in (their
 * own state, Show more or an open step group, would be lost with their content), the rows `keep`
 * names (the find bar's match), and every row while text is selected in the feed.
 */
import { createElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type RefObject, type SyntheticEvent } from "react";
import { flushSync } from "react-dom";

import { EMPTY_ATTR, ESTIMATE_PX, MARGIN_SCREENS, OVERSCAN_SCREENS, SLACK_SCREENS, assignChunks, mountedRows, nextSpan, spanAt, toMeasure, type Span } from "./feedWindow";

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
  /** The rows' elements (one per row, in order) as the content root's children: older rows in boxes (feedWindow `assignChunks`). */
  readonly group: (elements: ReadonlyArray<ReactElement>) => ReadonlyArray<ReactElement>;
}

/** The attribute on a box of older rows (feedWindow `assignChunks`). */
export const CHUNK_ATTR = "data-feed-chunk";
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

/** Puts the first of `rows` still in the chat back where it sat (scrollTop takes its shift); false when none is. */
export function holdAt(rows: ReadonlyArray<HeldRow>, scroller: HTMLElement, find: (key: string) => HTMLElement | null): boolean {
  for (const held of rows) {
    const row = find(held.key);
    if (row === null || !row.isConnected) continue;
    const shift = topIn(row, scroller) - scroller.scrollTop - held.offset;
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
  // Every key seen, and the rows still to be measured once (they arrived together: a page of history).
  const seen = useRef(new Set<string>());
  const measuring = useRef(new Set<string>());
  // The rows as last committed (their wrappers are in the DOM), to read where the reader is before a commit.
  const committed = useRef<ReadonlyArray<KeyedRow>>([]);
  const frame = useRef<number | null>(null);

  spanNow.current = span;
  const keep = options.keep;
  const keepSet = keep === undefined || keep.length === 0 ? null : new Set(keep);
  const indexOf = (key: string) => {
    for (let index = rows.length - 1; index >= 0; index -= 1) if (rows[index]!.key === key) return index;
    return -1;
  };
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
  const arrived: Array<string> = [];
  for (const row of rows) if (!seen.current.has(row.key)) arrived.push(row.key);
  for (const key of arrived) seen.current.add(key);
  for (const key of toMeasure(arrived, (key) => heights.current.has(key))) measuring.current.add(key);
  const mounted = mountedRows({
    count: rows.length,
    span: spanIndexes,
    keyAt: (index) => rows[index]!.key,
    pinned: (key) => pinnedKeys.has(key) || pressed.current.has(key) || measuring.current.has(key),
  });
  // Older rows in boxes: kept between renders by row key.
  const chunkOf = useRef(new Map<string, string>());
  const joinedAbove = options.joinedAbove;
  const chunks = assignChunks({ count: rows.length, keyAt: (index) => rows[index]!.key, empty: (index) => mounted[index] === 0, joinedAbove: joinedAbove ?? (() => false), assigned: chunkOf.current });
  const chunkElements = useRef(new Map<string, { readonly children: ReadonlyArray<ReactElement>; readonly element: ReactElement }>());
  const group = (elements: ReadonlyArray<ReactElement>): ReadonlyArray<ReactElement> => {
    const out: Array<ReactElement> = [];
    const made = new Map<string, { readonly children: ReadonlyArray<ReactElement>; readonly element: ReactElement }>();
    for (let index = 0; index < elements.length; ) {
      const id = chunks[index] ?? null;
      if (id === null) {
        out.push(elements[index]!);
        index += 1;
        continue;
      }
      let end = index + 1;
      while (end < elements.length && chunks[end] === id) end += 1;
      const children = elements.slice(index, end);
      const kept = chunkElements.current.get(id);
      // The same rows' elements: the same box element, which React skips whole.
      const element = kept !== undefined && sameElements(kept.children, children) ? kept.element : createElement("div", { className: "flex flex-col", [CHUNK_ATTR]: "", key: `chunk:${id}` }, children);
      made.set(id, { children, element });
      out.push(element);
      index = end;
    }
    chunkElements.current = made;
    return out;
  };
  // Where the reader is, read before this render's commit changes any row: held after it (afterCommit).
  // Not while the feed follows the bottom: it keeps the view there itself.
  const element = scroller.current;
  held.current = element !== null && !anchored.current() && committed.current.length > 0 ? hold(element, committed.current) : null;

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

  /** The first row in view and how far its top sits from the view's top, to hold it there. */
  function hold(scrollerElement: HTMLElement, list: ReadonlyArray<KeyedRow>) {
    const top = scrollerElement.scrollTop;
    const at = (index: number) => elements.current.get(list[index]!.key) ?? null;
    let low = 0;
    let high = list.length - 1;
    let found: HTMLElement | null = null;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const element = at(mid);
      if (element === null) return null;
      if (topIn(element, scrollerElement) + element.offsetHeight > top) {
        found = element;
        high = mid - 1;
      } else low = mid + 1;
    }
    if (found === null) return null;
    // The row held is the first whose top is in view and that has its content: a row that starts
    // above the view can change its own height (a long reply folds as it mounts), and holding its
    // top would move everything under it; a blank wrapper (a view that landed in rows not yet
    // filled, measured at another chat width) would move the rows the reader came from. Else the
    // first row whose top is in view, else the first row the view meets.
    let start = Math.max(0, low);
    const bottom = top + scrollerElement.clientHeight;
    let topInView = -1;
    for (let index = start; index < list.length; index += 1) {
      const element = at(index);
      if (element === null) break;
      const rowTop = topIn(element, scrollerElement);
      if (rowTop >= bottom) break;
      if (rowTop < top) continue;
      if (topInView === -1) topInView = index;
      if (!element.hasAttribute(EMPTY_ATTR)) {
        topInView = index;
        break;
      }
    }
    if (topInView !== -1) start = topInView;
    // A few rows from there: a day's caption is keyed by the message under it and goes when older
    // rows arrive, so the first of these still in the chat after the commit is held.
    const rows: Array<HeldRow> = [];
    for (let index = start; index < list.length && rows.length < 4; index += 1) {
      const element = at(index);
      if (element !== null) rows.push({ key: list[index]!.key, offset: topIn(element, scrollerElement) - top });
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
    const at = (index: number) => elements.current.get(list[index]!.key) ?? null;
    for (const index of [0, list.length - 1]) if (at(index) === null) return;
    const tops = new Map<number, number>();
    const topOf = (index: number) => {
      let value = tops.get(index);
      if (value === undefined) {
        const row = at(index);
        value = row === null ? 0 : topIn(row, element);
        tops.set(index, value);
      }
      return value;
    };
    const bottomOf = (index: number) => topOf(index) + (at(index)?.offsetHeight ?? 0);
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
      if (anchor !== null && element !== null && !scrolled.current && !anchored.current() && holdAt(anchor, element, (key) => elements.current.get(key) ?? null)) capture();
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
      }
      // Rows measured for the first time may empty now.
      if (fresh) setVersion((value) => value + 1);
      schedule();
    });
    return observer.current;
  }, [schedule, scroller, capture]);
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
  const wasMounted = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const next = new Map<string, number>();
    for (let index = 0; index < rows.length; index += 1) {
      const key = rows[index]!.key;
      next.set(key, mounted[index]!);
      if (wasMounted.current.get(key) === mounted[index]) continue;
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
    const find = (key: string) => elements.current.get(key) ?? null;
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
  }, [scroller, update, capture]);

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
    if (scroller.current?.scrollTop !== committedTop.current) {
      committedTop.current = null;
      scrolled.current = true;
    }
    schedule();
  }, [schedule, scroller]);

  return { mounted, heightOf, rowRef, anchorIn, onScroll, onPress, onPointerDown, onFocus, onBlur, afterCommit, group, version: `${version}:${spanIndexes?.from ?? -1}:${spanIndexes?.to ?? -1}` };
}
