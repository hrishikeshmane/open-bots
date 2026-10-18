/**
 * What the chat's find does after each scan of the loaded messages (pure; useChatFind applies it):
 * which match is active, whether to load one more older page, and what to say. Paging is capped:
 * at most FIND_PAGE_BUDGET pages per search, per step past the oldest, or per opened result. A
 * search that ran out remembers its query (`exhausted`) and pages no further for it, whatever
 * scans follow (new rows, a streamed token, a loaded page), until the query changes or you
 * step older (↑) yourself.
 */
import type { ChatFindTarget } from "./intent";

/** Older pages one search, one step past the oldest or one opened result may load. */
export const FIND_PAGE_BUDGET = 25;

export interface MatchId {
  readonly rowKey: string;
  readonly occurrence: number;
}

export type Paging =
  | { readonly reason: "empty"; readonly pages: number }
  | { readonly reason: "older"; readonly pages: number; readonly anchor: MatchId }
  | { readonly reason: "target"; readonly pages: number; readonly target: ChatFindTarget };

export interface FindState {
  readonly active: MatchId | null;
  readonly paging: Paging | null;
  /** The query whose search ran out of pages: no more paging for it until the query changes or ↑. */
  readonly exhausted: string | null;
}

export interface FindDecision {
  readonly active: MatchId | null;
  readonly paging: Paging | null;
  readonly exhausted: string | null;
  /** A new note, or undefined to keep the one shown. */
  readonly note?: string | null;
  /** Load one more older page, then scan again. */
  readonly load: boolean;
  /** A row to ring (the opened result's message, where the query isn't in its text as rendered). */
  readonly ring: string | null;
}

export const sameMatch = (a: MatchId | null, b: MatchId | null): boolean => a !== null && b !== null && a.rowKey === b.rowKey && a.occurrence === b.occurrence;

/** Said when a search used its pages and older history may still hold a match. */
export const RAN_OUT_NOTE = "Not in recent messages · ↑ looks further back";

export function decideFind(
  state: FindState,
  input: {
    /** This scan's matches, oldest first. */
    readonly found: ReadonlyArray<MatchId>;
    readonly query: string;
    readonly hasMore: boolean;
    /** The row an opened result's message is (bot-kit `locateMatchRow` over the rows), or null. */
    readonly locate: (target: ChatFindTarget) => string | null;
    readonly budget?: number;
  },
): FindDecision {
  const { active, paging, exhausted } = state;
  const { found, hasMore } = input;
  const budget = input.budget ?? FIND_PAGE_BUDGET;
  const query = input.query.trim();
  const keep = { active, paging, exhausted, load: false, ring: null };

  if (paging?.reason === "target") {
    const rowKey = input.locate(paging.target);
    if (rowKey !== null) {
      const first = found.find((match) => match.rowKey === rowKey) ?? null;
      return { ...keep, paging: null, active: first, ring: first === null ? rowKey : null };
    }
    if (hasMore && paging.pages < budget) return { ...keep, paging: { ...paging, pages: paging.pages + 1 }, load: true };
    // Out of pages (or history): say so, show the newest match if any, and page no further for it.
    return {
      ...keep,
      paging: null,
      exhausted: query,
      active: found.at(-1) ?? null,
      note: hasMore ? "That message is further back than this looked" : "That message isn't in this chat any more",
    };
  }

  if (paging?.reason === "older") {
    const index = found.findIndex((match) => sameMatch(match, paging.anchor));
    if (index > 0) return { ...keep, paging: null, active: found[index - 1]! };
    if (hasMore && paging.pages < budget) return { ...keep, paging: { ...paging, pages: paging.pages + 1 }, load: true };
    return { ...keep, paging: null, exhausted: hasMore ? query : exhausted, note: hasMore ? RAN_OUT_NOTE : "No older matches" };
  }

  if (active !== null && found.some((match) => sameMatch(match, active))) return keep;
  if (found.length > 0) return { ...keep, paging: null, active: found.at(-1)! };
  if (query === "") return { ...keep, active: null, paging: null };
  // This query already used its pages: rescans (new rows, streamed tokens) change nothing.
  if (exhausted === query) return { ...keep, active: null, paging: null };
  const pages = paging?.reason === "empty" ? paging.pages : 0;
  if (hasMore && pages < budget) return { ...keep, active: null, paging: { reason: "empty", pages: pages + 1 }, load: true };
  return { ...keep, active: null, paging: null, exhausted: query, ...(hasMore ? { note: RAN_OUT_NOTE } : {}) };
}
