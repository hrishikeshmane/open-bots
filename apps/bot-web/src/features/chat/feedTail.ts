/**
 * A streamed chunk changes the feed's last rows only: bot-kit hands back every other row as the same
 * object. These let a pass over the rows re-read only what changed: `firstChange` finds where the
 * new list starts to differ by object identity alone (no row's fields are read), and the passes
 * built on it keep what they found in the unchanged rows. In a 2,000-row chat a chunk then costs
 * the feed the rows it touched, not every row loaded (unit feed-6).
 */

/** The first index at which `next` holds another object than `previous`: their common length when one starts the other (`next.length` for the same list). 0 with no previous list. */
export function firstChange<T>(previous: ReadonlyArray<T> | null, next: ReadonlyArray<T>): number {
  if (previous === null) return 0;
  const end = Math.min(previous.length, next.length);
  if (previous === next) return end;
  let index = 0;
  while (index < end && previous[index] === next[index]) index += 1;
  return index;
}

/**
 * The index of the last row that passes `test` (-1 for none), re-reading only the rows from where
 * the list changed. `test` must read the row alone: the answer for an unchanged row is kept.
 */
export function createLastMatch<T>(test: (row: T) => boolean): (rows: ReadonlyArray<T>) => number {
  let seen: ReadonlyArray<T> | null = null;
  let found = -1;
  return (rows) => {
    if (rows === seen) return found;
    const from = firstChange(seen, rows);
    let at = -1;
    for (let index = rows.length - 1; index >= from; index -= 1) {
      if (test(rows[index]!)) {
        at = index;
        break;
      }
    }
    if (at === -1) {
      // The last match before the change still is, or there is none there (-1 covered every row).
      if (found < from) at = found;
      else for (let index = from - 1; index >= 0; index -= 1) {
        if (test(rows[index]!)) {
          at = index;
          break;
        }
      }
    }
    seen = rows;
    found = at;
    return at;
  };
}

/**
 * The indexes of every row that passes `test`, in order, re-reading only the rows from where the
 * list changed (`reset`: read every row again, for a test that reads more than the row).
 */
export function createMatches<T>(test: (row: T) => boolean): (rows: ReadonlyArray<T>, reset?: boolean) => ReadonlyArray<number> {
  let seen: ReadonlyArray<T> | null = null;
  let found: ReadonlyArray<number> = [];
  return (rows, reset = false) => {
    if (rows === seen && !reset) return found;
    const from = reset ? 0 : firstChange(seen, rows);
    const next: Array<number> = [];
    for (const index of found) {
      if (index >= from) break;
      next.push(index);
    }
    for (let index = from; index < rows.length; index += 1) if (test(rows[index]!)) next.push(index);
    seen = rows;
    found = next;
    return next;
  };
}

/** Each row's index by its key, kept up to date from where the list changed (a page of older rows above: every row again). */
export function createIndexByKey<T extends { readonly key: string }>(): (rows: ReadonlyArray<T>) => ReadonlyMap<string, number> {
  let seen: ReadonlyArray<T> | null = null;
  const map = new Map<string, number>();
  return (rows) => {
    if (rows === seen) return map;
    const from = firstChange(seen, rows);
    if (seen !== null) for (let index = from; index < seen.length; index += 1) {
      const key = seen[index]!.key;
      if (map.get(key) === index) map.delete(key);
    }
    for (let index = from; index < rows.length; index += 1) map.set(rows[index]!.key, index);
    seen = rows;
    return map;
  };
}
