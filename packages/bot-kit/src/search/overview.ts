/**
 * What a search box lists for a query, before any UI: the Bots whose name (or label or
 * description) matches, best first, then the top message hits in the order they hold on screen
 * (`nextShownOrder`), then a way to see them all. ⌘K's Messages group and the sidebar's inline
 * search (the shell design's §1: Bots, up to 5 messages, "See all results") read it through
 * bot-web's `useSearchOverview`.
 *
 *   matchBots(query, bots, fieldsOf, limit?)          the Bots that match, best first (ties keep their order)
 *   searchOverview({ query, bots, fieldsOf, results, order, botLimit, messageLimit })
 *                                                     { text, messagesOnly, bots, messages, more, seeAll }
 */
import { fuzzyScore } from "./index.ts";
import { parsePaletteQuery } from "./messages.ts";
import type { ShownOrder } from "./stable.ts";

/** The sidebar's message hits (shell design §1: "up to 5"). */
export const OVERVIEW_MESSAGE_LIMIT = 5;

/** Where "See all results" goes: the search page on the query as typed (quotes and all). */
export interface SeeAllTarget {
  readonly to: "/bots/search";
  readonly search: { readonly q?: string };
}

export function seeAllTarget(raw: string): SeeAllTarget {
  const q = raw.trim();
  return { to: "/bots/search", search: q === "" ? {} : { q } };
}

/** The Bots `query` matches (bot-kit `fuzzyScore` on `fieldsOf`, the name first), best first, ties in their order. */
export function matchBots<B>(query: string, bots: ReadonlyArray<B>, fieldsOf: (bot: B) => ReadonlyArray<string>, limit = Number.POSITIVE_INFINITY): ReadonlyArray<B> {
  if (query.trim() === "") return [];
  return bots
    .map((bot, position) => ({ bot, position, score: fuzzyScore(query, fieldsOf(bot)) }))
    .filter((entry): entry is { bot: B; position: number; score: number } => entry.score !== null)
    .toSorted((a, b) => b.score - a.score || a.position - b.position)
    .slice(0, limit)
    .map((entry) => entry.bot);
}

export interface SearchOverview<B, R> {
  /** The query without the quotes of a messages-only search (bot-kit `parsePaletteQuery`). */
  readonly text: string;
  readonly messagesOnly: boolean;
  /** No Bots for a quoted query. */
  readonly bots: ReadonlyArray<B>;
  /** The hits on screen, in their held order. */
  readonly messages: ReadonlyArray<R>;
  /** More hits than shown: "See all results" has more to show. */
  readonly more: boolean;
  /** Null with nothing typed. */
  readonly seeAll: SeeAllTarget | null;
}

export function searchOverview<B, R extends { readonly key: string }>(input: {
  /** As typed. */
  readonly query: string;
  readonly bots: ReadonlyArray<B>;
  readonly fieldsOf: (bot: B) => ReadonlyArray<string>;
  /** The message results for the query (bot-kit `messageResults`), and their held order (keys). */
  readonly results: ReadonlyArray<R>;
  readonly order: ShownOrder | null;
  readonly botLimit?: number | undefined;
}): SearchOverview<B, R> {
  const { text, messagesOnly } = parsePaletteQuery(input.query);
  const byKey = new Map(input.results.map((result) => [result.key, result]));
  const keys = input.order === null ? [] : input.order.keys.slice(0, input.order.shown);
  const messages = keys.flatMap((key) => byKey.get(key) ?? []);
  return {
    text,
    messagesOnly,
    bots: messagesOnly ? [] : matchBots(text, input.bots, input.fieldsOf, input.botLimit),
    messages,
    more: input.results.length > messages.length,
    seeAll: text === "" ? null : seeAllTarget(input.query),
  };
}
