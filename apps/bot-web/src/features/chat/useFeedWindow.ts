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
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject, type SyntheticEvent } from "react";

import { ESTIMATE_PX, MARGIN_SCREENS, OVERSCAN_SCREENS, SLACK_SCREENS, mountedRows, nextSpan, spanAt, type Span } from "./feedWindow";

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
  /** The scroller's pointer and key presses, and focus coming and going (capture phase). */
  readonly onPress: (event: SyntheticEvent) => void;
  readonly onFocus: (event: SyntheticEvent) => void;
  readonly onBlur: (event: SyntheticEvent) => void;
  /** Call in the feed's last layout effect, after its own scroll work for the commit. */
  readonly afterCommit: () => void;
  /** Changes whenever which rows have content may have changed (for work that reads the rendered rows). */
  readonly version: string;
}

const keyOf = (target: EventTarget | null): string | null => (target instanceof Element ? (target.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey ?? null) : null);

/** The element's top in its scroller's content (px), through the offset parents between them. */
function topIn(element: HTMLElement, scroller: HTMLElement): number {
  let top = 0;
  let node: HTMLElement | null = element;
  while (node !== null && node !== scroller) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return top;
}

export function useFeedWindow(options: {
  readonly rows: ReadonlyArray<KeyedRow>;
  readonly scroller: RefObject<HTMLDivElement | null>;
  readonly content: RefObject<HTMLDivElement | null>;
  /** Rows that keep their content (the find bar's active match). */
  readonly keep?: ReadonlyArray<string> | undefined;
  /** True while the feed follows the bottom. */
  readonly anchored: () => boolean;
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
  // The window by its end rows' keys: older rows arriving above shift indexes, not keys.
  const [span, setSpan] = useState<{ readonly from: string; readonly to: string } | null>(null);
  const spanNow = useRef(span);
  const [version, setVersion] = useState(0);
  const held = useRef<{ readonly key: string; readonly offset: number } | null>(null);
  const frame = useRef<number | null>(null);

  spanNow.current = span;
  const keep = options.keep;
  const keepSet = keep === undefined || keep.length === 0 ? null : new Set(keep);
  const indexOf = (key: string) => {
    for (let index = rows.length - 1; index >= 0; index -= 1) if (rows[index]!.key === key) return index;
    return -1;
  };
  let spanIndexes: Span | null = null;
  if (span !== null) {
    const from = indexOf(span.from);
    const to = indexOf(span.to);
    if (from !== -1 && to !== -1 && from <= to) spanIndexes = { from, to };
  }
  const mounted = mountedRows({
    count: rows.length,
    span: spanIndexes,
    keyAt: (index) => rows[index]!.key,
    measured: (key) => heights.current.has(key),
    pinned: (key) => key === focused.current || pressed.current.has(key) || keepSet?.has(key) === true,
  });

  const heightOf = useCallback((key: string) => heights.current.get(key) ?? (total.current.count > 0 ? total.current.sum / total.current.count : ESTIMATE_PX), []);

  /** The first row in view and how far its top sits from the view's top, to hold it there. */
  const hold = (scrollerElement: HTMLElement, list: ReadonlyArray<KeyedRow>) => {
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
    return found === null ? null : { key: found.dataset.rowKey!, offset: topIn(found, scrollerElement) - top };
  };

  /** Moves the window if the view needs it (reads layout only: offsets of a few rows). */
  const update = useCallback(() => {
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
    const selection = typeof document.getSelection === "function" ? document.getSelection() : null;
    const selecting = selection !== null && !selection.isCollapsed && selection.rangeCount > 0 && content.current?.contains(selection.getRangeAt(0).commonAncestorContainer) === true;
    const current = spanNow.current;
    let indexes: Span | null = null;
    if (current !== null) {
      let from = -1;
      let to = -1;
      for (let index = 0; index < list.length; index += 1) {
        if (list[index]!.key === current.from) from = index;
        if (list[index]!.key === current.to) to = index;
      }
      if (from !== -1 && to !== -1 && from <= to) indexes = { from, to };
    }
    const next = nextSpan(indexes, around(MARGIN_SCREENS), around(OVERSCAN_SCREENS), around(SLACK_SCREENS), selecting);
    if (next === null) return;
    held.current = anchored.current() ? null : hold(element, list);
    const value = { from: list[next.from]!.key, to: list[next.to]!.key };
    spanNow.current = value;
    setSpan(value);
  }, [scroller, content]);

  const schedule = useCallback(() => {
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      update();
    });
  }, [update]);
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
      let fresh = false;
      for (const entry of entries) {
        const row = entry.target as HTMLElement;
        if (row.hasAttribute("data-placeholder")) continue;
        const key = row.dataset.rowKey;
        if (key === undefined) continue;
        const height = entry.borderBoxSize?.[0]?.blockSize ?? row.offsetHeight;
        const before = heights.current.get(key);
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
  }, [schedule]);
  useEffect(() => () => observer.current?.disconnect(), []);

  const rowRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (node === null) return undefined;
      const key = node.dataset.rowKey;
      if (key === undefined) return undefined;
      elements.current.set(key, node);
      measure()?.observe(node);
      return () => {
        if (elements.current.get(key) === node) elements.current.delete(key);
        observer.current?.unobserve(node);
      };
    },
    [measure],
  );

  const afterCommit = useCallback(() => {
    const element = scroller.current;
    const anchor = held.current;
    held.current = null;
    if (anchor !== null && element !== null && !anchored.current()) {
      const row = elements.current.get(anchor.key);
      if (row !== undefined) {
        const shift = topIn(row, element) - element.scrollTop - anchor.offset;
        if (Math.abs(shift) >= 1) element.scrollTop += shift;
      }
    }
    update();
  }, [scroller, update]);

  // Rows that left the chat (a deleted message, another chat's rows) are forgotten.
  useLayoutEffect(() => {
    const keys = new Set(rows.map((row) => row.key));
    for (const key of pressed.current) if (!keys.has(key)) pressed.current.delete(key);
  }, [rows]);

  // A press, or Enter or Space on something in a row (the arrow keys only move between messages).
  const onPress = useCallback((event: SyntheticEvent) => {
    const press = event.nativeEvent;
    if (press instanceof KeyboardEvent && press.key !== "Enter" && press.key !== " ") return;
    const key = keyOf(event.target);
    if (key !== null) pressed.current.add(key);
  }, []);
  const onFocus = useCallback((event: SyntheticEvent) => {
    focused.current = keyOf(event.target);
  }, []);
  const onBlur = useCallback(
    (event: SyntheticEvent) => {
      const next = keyOf((event.nativeEvent as FocusEvent).relatedTarget);
      focused.current = next;
      if (next === null) schedule();
    },
    [schedule],
  );

  return { mounted, heightOf, rowRef, onScroll: schedule, onPress, onFocus, onBlur, afterCommit, version: `${version}:${spanIndexes?.from ?? -1}:${spanIndexes?.to ?? -1}` };
}
