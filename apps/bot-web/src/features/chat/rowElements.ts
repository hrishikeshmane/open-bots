import { useRef, type ReactElement } from "react";

/**
 * The feed's row elements, made once per row object. A streamed update changes one row (bot-kit
 * keeps the others identical), so the other rows hand React the element it already has, which it
 * skips without calling or comparing anything: a 60-turn chat stops paying for a few hundred
 * elements (and memo checks) on every frame.
 *
 * An element is made again when its row, the row above it (spacing), its `extra` (data only some
 * kinds read, e.g. the pending row's send time) or any of `shared` (props every row takes) changed.
 */
export interface RowElementCache<R extends object> {
  readonly get: (rows: ReadonlyArray<R>, shared: ReadonlyArray<unknown>, extra: (row: R) => unknown, make: (row: R, above: R | null) => ReactElement) => ReadonlyArray<ReactElement>;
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
      return rows.map((row, index) => {
        const above = index === 0 ? null : rows[index - 1]!;
        const value = extra(row);
        const entry = entries.get(row);
        if (entry && entry.above === above && Object.is(entry.extra, value)) return entry.element;
        const element = make(row, above);
        entries.set(row, { above, extra: value, element });
        return element;
      });
    },
  };
}

/** One cache per mounted feed (see `createRowElementCache`). */
export function useRowElements<R extends object>(
  rows: ReadonlyArray<R>,
  shared: ReadonlyArray<unknown>,
  extra: (row: R) => unknown,
  make: (row: R, above: R | null) => ReactElement,
): ReadonlyArray<ReactElement> {
  const cache = useRef<RowElementCache<R> | null>(null);
  cache.current ??= createRowElementCache<R>();
  return cache.current.get(rows, shared, extra, make);
}
