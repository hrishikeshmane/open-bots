/**
 * What the chat's find does after each scan of the rendered messages (pure; useChatFind applies it).
 * The server (T3's `searchThread`, `~/lib/chatFind`) counts every match in the chat and names the
 * active one by its message; this decides which rendered match that is, or loads one more older
 * page when its message isn't loaded yet. Paging is capped: at most FIND_PAGE_BUDGET pages per
 * active match or per opened search result, and a match that ran out pages no further, whatever
 * scans follow (new rows, a streamed token, a loaded page), until you step to another one.
 */
import type { ChatFindTarget } from "./intent";

/** Older pages one active match or one opened result may load. */
export const FIND_PAGE_BUDGET = 25;

/** A rendered match: its feed row and its place among that row's matches. */
export interface MatchId {
  readonly rowKey: string;
  readonly occurrence: number;
}

/** The server's active match: its message and its place among that message's matches. */
export interface ServerMatch {
  readonly entryId: string;
  readonly occurrence: number;
}

export type Seek =
  /**
   * Loading older pages until the active match's message is loaded; `key` names that match. `done`:
   * it ran out and said so; `afterTarget`: an opened result ran out, and its note stays.
   */
  | { readonly reason: "match"; readonly key: string; readonly pages: number; readonly done?: true; readonly afterTarget?: true }
  /** Loading older pages until an opened search result's message is loaded. */
  | { readonly reason: "target"; readonly pages: number; readonly target: ChatFindTarget };

export interface FindDecision {
  /** The rendered match to mark, or null. */
  readonly active: MatchId | null;
  /** The row of the server's active match, once it is loaded (ringed where no text match shows). */
  readonly row: string | null;
  readonly seek: Seek | null;
  /** A new note, or undefined to keep the one shown. */
  readonly note?: string | null;
  /** Load one more older page, then scan again. */
  readonly load: boolean;
  /** A row to ring at once (the opened result's message, where the query isn't in its text as rendered). */
  readonly ring: string | null;
  /** The server index (oldest first) to make active: the opened result's first match. */
  readonly select?: number;
}

export const sameMatch = (a: MatchId | null, b: MatchId | null): boolean => a !== null && b !== null && a.rowKey === b.rowKey && a.occurrence === b.occurrence;

/** Said when the active match's message is older than the pages a step may load. */
export const FURTHER_BACK_NOTE = "Too far back to show";
/** Said when the whole chat is loaded and the match is in something it doesn't show. */
export const NOT_SHOWN_NOTE = "That match isn't shown in the chat";

export function decideFind(
  seek: Seek | null,
  input: {
    /** This scan's rendered matches, oldest first. */
    readonly found: ReadonlyArray<MatchId>;
    /** The server's answer: every match counted, the active one named; null while it has none. */
    readonly server: { readonly total: number; readonly match: ServerMatch | null; readonly key: string } | null;
    /** The rows a message is shown in, in order (an assistant message may be several). */
    readonly rowsOf: (entryId: string) => ReadonlyArray<string>;
    readonly hasMore: boolean;
    /** The row an opened result's message is (bot-kit `locateMatchRow` over the rows), or null. */
    readonly locate: (target: ChatFindTarget) => string | null;
    readonly budget?: number;
  },
): FindDecision {
  const { found, server, hasMore } = input;
  const budget = input.budget ?? FIND_PAGE_BUDGET;
  const idle = { active: null, row: null, seek: null, load: false, ring: null };

  if (seek?.reason === "target") {
    const rowKey = input.locate(seek.target);
    if (rowKey !== null) {
      // Its index needs the server's count: wait for it (the next scan comes with the answer).
      if (server === null) return { ...idle, seek };
      const first = found.findIndex((match) => match.rowKey === rowKey);
      if (first === -1) return { ...idle, ring: rowKey };
      // Every newer message is loaded (the feed pages back from the newest), so the matches from
      // this one on are the newest ones the server counts too.
      const select = server.total === 0 ? undefined : Math.min(server.total - 1, Math.max(0, server.total - (found.length - first)));
      return { ...idle, active: found[first]!, row: rowKey, ...(select === undefined ? {} : { select }) };
    }
    if (hasMore && seek.pages < budget) return { ...idle, seek: { ...seek, pages: seek.pages + 1 }, load: true };
    // Out of pages: the server's own active match pages no further either (no fall-through).
    return { ...idle, seek: server === null ? null : { reason: "match", key: server.key, pages: budget, done: true, afterTarget: true }, note: hasMore ? "That message is further back than this looked" : "That message isn't in this chat any more" };
  }

  const match = server?.match ?? null;
  if (server === null || match === null) return idle;
  const rows = input.rowsOf(match.entryId);
  if (rows.length > 0) {
    const own = found.filter((candidate) => rows.includes(candidate.rowKey));
    // The server and the page may count a message's matches differently (markdown, hidden parts): the nearest one then.
    const active = own[Math.min(match.occurrence, own.length - 1)] ?? null;
    // Its message is here after all (a page the feed loaded itself): a "too far back" said for it no longer holds.
    const sought = seek?.reason === "match" && seek.key === server.key ? seek : null;
    return { ...idle, active, row: active?.rowKey ?? rows[0]!, ...(sought !== null && sought.afterTarget !== true ? { note: null } : {}) };
  }
  const own = seek?.reason === "match" && seek.key === server.key ? seek : null;
  if (own?.done) return { ...idle, seek: own };
  const pages = own?.pages ?? 0;
  if (hasMore && pages < budget) return { ...idle, seek: { reason: "match", key: server.key, pages: pages + 1 }, load: true };
  return { ...idle, seek: { reason: "match", key: server.key, pages, done: true }, note: hasMore ? FURTHER_BACK_NOTE : NOT_SHOWN_NOTE };
}
