import { useRef, type ReactElement } from "react";

/**
 * The feed's row elements, made once per row object and only for the rows that are drawn. A
 * streamed update changes one row (bot-kit keeps the others identical), so the other rows hand
 * React the element it already has, which it skips without calling or comparing anything. A row
 * far from the view (in a spacer, or an empty wrapper) never asks for its element: a 2,000-row chat
 * makes and checks elements for the hundred or so rows drawn, not for every row on every chunk
 * (unit feed-6's profile: making every row's element was the feed's largest cost per chunk).
 *
 * An element is made again when its row, the row above it (spacing), its `extra` (data only some
 * kinds read, e.g. the pending row's send time) or any of `shared` (props every row takes) changed.
 */
export interface RowElementCache<R extends object> {
  /** The element of `rows[index]`, made (or taken from the cache) when asked for. */
  readonly get: (rows: ReadonlyArray<R>, shared: ReadonlyArray<unknown>, extra: (row: R, index: number) => unknown, make: (row: R, above: R | null, index: number) => ReactElement) => (index: number) => ReactElement;
}

interface Entry<R> {
  readonly above: R | null;
  readonly extra: unknown;
  readonly element: ReactElement;
}

const sameList = (a: ReadonlyArray<unknown>, b: ReadonlyArray<unknown>) => a.length === b.length && a.every((value, index) => Object.is(value, b[index]));

export function createRowElementCache<R extends object>(): RowElementCache<R> {
  let entries = new WeakMap<R, Entry<R>>();
  let shared: ReadonlyArray<unknown> = [];
  return {
    get(rows, nextShared, extra, make) {
      // New shared props: every element is stale (and the old entries can go).
      if (!sameList(shared, nextShared)) {
        shared = nextShared;
        entries = new WeakMap();
      }
      const cache = entries;
      return (index) => {
        const row = rows[index]!;
        const above = index === 0 ? null : rows[index - 1]!;
        const value = extra(row, index);
        const entry = cache.get(row);
        if (entry && entry.above === above && Object.is(entry.extra, value)) return entry.element;
        const element = make(row, above, index);
        cache.set(row, { above, extra: value, element });
        return element;
      };
    },
  };
}

/** One cache per mounted feed (see `createRowElementCache`): the element of the row at an index, made when asked for. */
export function useRowElements<R extends object>(
  rows: ReadonlyArray<R>,
  shared: ReadonlyArray<unknown>,
  extra: (row: R, index: number) => unknown,
  make: (row: R, above: R | null, index: number) => ReactElement,
): (index: number) => ReactElement {
  const cache = useRef<RowElementCache<R> | null>(null);
  cache.current ??= createRowElementCache<R>();
  return cache.current.get(rows, shared, extra, make);
}
