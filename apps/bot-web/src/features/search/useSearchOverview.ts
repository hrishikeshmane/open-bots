/**
 * Search's data for any search box (bot-kit `searchOverview`): the Bots that match, best first,
 * the group chats whose name (or purpose) matches, then the top message hits holding their places while late ones arrive (bot-kit
 * `nextShownOrder`, T3 #24343), then "See all results" (`/bots/search?q=`). ⌘K's Messages group
 * reads it with PALETTE_MESSAGE_LIMIT, the search page with no limit, and the sidebar's inline
 * search (shell design §1) with OVERVIEW_MESSAGE_LIMIT (5).
 *
 *   const search = useSearchOverview(query, { includeHidden: false });   // the sidebar: roster Bots, 5 hits
 *   search.bots, search.rooms, search.messages, search.status ("Searching…" in the list's footer), search.seeAll
 *
 * A group chat's own lines live in the launcher's room log, not in T3's chats: the launcher
 * searches them (`useRoomMessageSearch`), and `roomMessages` lists their hits, newest first, after
 * the Bot-chat hits (ROOM_MESSAGE_LIMIT in the sidebar; every one on the search page).
 */
import { matchBots, nextShownOrder, OVERVIEW_MESSAGE_LIMIT, parsePaletteQuery, searchOverview, type MessageResult, type SearchOverview, type ShownOrder } from "@open-bots/bot-kit/search";
import { useMemo, useState } from "react";

import { useRooms, type RoomView } from "../../lib/rooms";

import { useMessageSearch, useSearchBots, type MessageSearch, type SearchBotEntry } from "./useMessageSearch";
import { useRoomMessageSearch, type RoomSearchHit } from "./useRoomSearch";

/** The sidebar's most group chat hits (below its Bot-chat hits): "See all results" has the rest. */
export const ROOM_MESSAGE_LIMIT = 3;

export interface SearchOverviewState extends SearchOverview<SearchBotEntry, MessageResult<SearchBotEntry>> {
  readonly environmentId: MessageSearch["environmentId"];
  readonly status: MessageSearch["status"];
  /** The query the message hits are for (their highlight, and the chat's find when one opens). */
  readonly messageQuery: string;
  readonly error: string | null;
  /** The group chats the query names (none for a quoted query, or with `bots: false`). */
  readonly rooms: ReadonlyArray<RoomView>;
  /** Messages in the group chats (the launcher's room log), newest first, at most `roomMessageLimit`. */
  readonly roomMessages: ReadonlyArray<RoomSearchHit>;
  /** The query the group chat hits are for (their highlight). */
  readonly roomMessageQuery: string;
}

/** A group chat's searchable words: its name, then its purpose. */
export const roomSearchFields = (room: RoomView): ReadonlyArray<string> => [room.name, room.purpose ?? ""];

/** A Bot's searchable words: its name, then its label and description. */
export const botSearchFields = (bot: SearchBotEntry): ReadonlyArray<string> => [bot.name, bot.record.spec?.label ?? "", bot.record.spec?.description ?? ""];

export interface SearchOverviewOptions {
  /** Most message hits (+3 late ones); default OVERVIEW_MESSAGE_LIMIT. */
  readonly messageLimit?: number;
  readonly botLimit?: number;
  /** Match Bots and group chats at all (default true); ⌘K lists its own jumps to both, so it skips them. */
  readonly bots?: boolean;
  /**
   * Hidden Bots among the Bot rows (default true). The sidebar filters the roster in place, so it
   * asks for roster Bots only (a hidden Bot showing there would undo "Hide"). Message hits keep
   * every Bot's messages either way.
   */
  readonly includeHidden?: boolean;
  /** Most group chat message hits (default ROOM_MESSAGE_LIMIT); 0 searches no group chat (⌘K). */
  readonly roomMessageLimit?: number;
}

export function useSearchOverview(raw: string, options: SearchOverviewOptions = {}): SearchOverviewState {
  const messageLimit = options.messageLimit ?? OVERVIEW_MESSAGE_LIMIT;
  const matchesBots = options.bots ?? true;
  const includeHidden = options.includeHidden ?? true;
  const text = parsePaletteQuery(raw).text;
  const search = useMessageSearch(text);
  const roomMessageLimit = options.roomMessageLimit ?? ROOM_MESSAGE_LIMIT;
  const roomSearch = useRoomMessageSearch(roomMessageLimit > 0 ? text : "");
  const allBots = useSearchBots();
  const allRooms = useRooms().rooms;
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
  const rooms = useMemo(() => (!matchesBots || overview.messagesOnly ? EMPTY : matchBots(overview.text, allRooms, roomSearchFields, options.botLimit)), [matchesBots, overview.messagesOnly, overview.text, allRooms, options.botLimit]);
  const roomMessages = useMemo(() => (roomSearch.results.length <= roomMessageLimit ? roomSearch.results : roomSearch.results.slice(0, roomMessageLimit)), [roomSearch.results, roomMessageLimit]);
  // Still searching while either search is out ("Searching…" under the rows, never instead of them).
  const status = search.status === "loading" || roomSearch.status === "loading" ? "loading" : search.status === "idle" && roomSearch.status === "ready" ? "ready" : search.status;
  return { ...overview, more: overview.more || roomSearch.results.length > roomMessages.length, rooms, roomMessages, roomMessageQuery: roomSearch.query, environmentId: search.environmentId, status, messageQuery: search.query, error: search.error };
}

const EMPTY: ReadonlyArray<never> = [];
