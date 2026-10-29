/**
 * Search's data for any search box (bot-kit `searchOverview`): the Bots that match, best first,
 * then the top message hits holding their places while late ones arrive (bot-kit
 * `nextShownOrder`, T3 #24343), then "See all results" (`/bots/search?q=`). ⌘K's Messages group
 * reads it with PALETTE_MESSAGE_LIMIT, the search page with no limit, and the sidebar's inline
 * search (shell design §1) with OVERVIEW_MESSAGE_LIMIT (5).
 *
 *   const search = useSearchOverview(query, { includeHidden: false });   // the sidebar: roster Bots, 5 hits
 *   search.bots, search.messages, search.status ("Searching…" in the list's footer), search.seeAll
 */
import { nextShownOrder, OVERVIEW_MESSAGE_LIMIT, parsePaletteQuery, searchOverview, type MessageResult, type SearchOverview, type ShownOrder } from "@open-bots/bot-kit/search";
import { useMemo, useState } from "react";

import { useMessageSearch, useSearchBots, type MessageSearch, type SearchBotEntry } from "./useMessageSearch";

export interface SearchOverviewState extends SearchOverview<SearchBotEntry, MessageResult<SearchBotEntry>> {
  readonly environmentId: MessageSearch["environmentId"];
  readonly status: MessageSearch["status"];
  /** The query the message hits are for (their highlight, and the chat's find when one opens). */
  readonly messageQuery: string;
  readonly error: string | null;
}

/** A Bot's searchable words: its name, then its label and description. */
export const botSearchFields = (bot: SearchBotEntry): ReadonlyArray<string> => [bot.name, bot.record.spec?.label ?? "", bot.record.spec?.description ?? ""];

export interface SearchOverviewOptions {
  /** Most message hits (+3 late ones); default OVERVIEW_MESSAGE_LIMIT. */
  readonly messageLimit?: number;
  readonly botLimit?: number;
  /** Match Bots at all (default true); ⌘K lists its own Bot jumps, so it skips them. */
  readonly bots?: boolean;
  /**
   * Hidden Bots among the Bot rows (default true). The sidebar filters the roster in place, so it
   * asks for roster Bots only (a hidden Bot showing there would undo "Hide"). Message hits keep
   * every Bot's messages either way.
   */
  readonly includeHidden?: boolean;
}

export function useSearchOverview(raw: string, options: SearchOverviewOptions = {}): SearchOverviewState {
  const messageLimit = options.messageLimit ?? OVERVIEW_MESSAGE_LIMIT;
  const matchesBots = options.bots ?? true;
  const includeHidden = options.includeHidden ?? true;
  const text = parsePaletteQuery(raw).text;
  const search = useMessageSearch(text);
  const allBots = useSearchBots();
  const bots = useMemo(
    () => (!matchesBots ? [] : includeHidden ? allBots : allBots.filter((bot) => bot.record.state?.placement.hidden !== true)),
    [allBots, matchesBots, includeHidden],
  );
  // Kept from earlier renders (React's pattern for information from previous renders).
  const [shownOrder, setShownOrder] = useState<ShownOrder | null>(null);
  const order = nextShownOrder(
    shownOrder,
    search.query,
    search.results.map((result) => result.key),
    messageLimit,
  );
  if (order !== shownOrder) setShownOrder(order);
  const overview = useMemo(
    () => searchOverview({ query: raw, bots, fieldsOf: botSearchFields, results: search.results, order, botLimit: options.botLimit }),
    [raw, bots, search.results, order, options.botLimit],
  );
  return { ...overview, environmentId: search.environmentId, status: search.status, messageQuery: search.query, error: search.error };
}
