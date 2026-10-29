/**
 * Search lists that hold still (T3 #24343, ported from client-runtime `state/threadSearch.ts`
 * `nextShownOrder` / `visibleThreadSearch` @ 9e09926d): rows already on screen keep their places
 * when late results arrive, so neither the pointer nor the keyboard's highlight moves under you,
 * and a query that refines the last one keeps its rows until its own answer comes.
 *
 *   nextShownOrder(previous, query, rankedKeys, limit)   ShownOrder: keep it in state, show keys[0, shown)
 *   visibleResults(query, ready, previous)               what to show while `query`'s answer is out
 */
import { normalizeForSearch } from "./index.ts";

export interface ShownOrder {
  readonly query: string;
  readonly keys: ReadonlyArray<string>;
  /** How many of `keys` are on screen; only those hold their places. */
  readonly shown: number;
}

/** Rows past the limit that a late answer's best matches may take. */
const LATE_ROOM = 3;

/**
 * The order to show `ranked` in: for a new query, as ranked (up to `limit`); for the same query,
 * the rows on screen first, where they were (minus any gone), then the rest as ranked, with up
 * to LATE_ROOM extra rows so newly arrived matches still show. Returns `previous` itself when
 * nothing changed (no state update).
 */
export function nextShownOrder(previous: ShownOrder | null, query: string, ranked: ReadonlyArray<string>, limit: number): ShownOrder {
  if (previous?.query !== query) return { query, keys: ranked, shown: Math.min(limit, ranked.length) };
  const listed = new Set(ranked);
  const kept = previous.keys.slice(0, previous.shown).filter((key) => listed.has(key));
  const held = new Set(kept);
  const seen = new Set(previous.keys);
  const rest = ranked.filter((key) => !held.has(key));
  const arrived = rest.filter((key) => !seen.has(key)).length;
  const keys = [...kept, ...rest];
  const shown = Math.min(keys.length, limit + LATE_ROOM, Math.max(limit, kept.length + Math.min(arrived, LATE_ROOM)));
  const unchanged = shown === previous.shown && keys.length === previous.keys.length && keys.every((key, index) => key === previous.keys[index]);
  return unchanged ? previous : { query, keys, shown };
}

export interface SettledResults<T> {
  readonly query: string;
  readonly results: ReadonlyArray<T>;
}

/**
 * What a search list shows for `query`: its own results once they are in (`ready`), else the
 * previous ones when `query` refines or widens their query (so rows don't blink out and back on
 * every keystroke), else nothing.
 */
export function visibleResults<T>(query: string, ready: SettledResults<T> | null, previous: SettledResults<T> | null): SettledResults<T> {
  if (ready !== null) return ready;
  const current = normalizeForSearch(query);
  const before = normalizeForSearch(previous?.query ?? "");
  return previous !== null && current !== "" && before !== "" && (current.startsWith(before) || before.startsWith(current)) ? previous : { query: "", results: [] };
}
