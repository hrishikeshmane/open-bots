/**
 * The sidebar's inline search (shell design §1, T3's SidebarThreadHeader): what is typed in the
 * field above the roster, which result is highlighted, and the results' options, shared by the
 * field (sidebar top) and the listbox that replaces the roster while a query is typed (sidebar
 * main). Pure helpers below the store, tested in sidebarSearchState.test.ts.
 *
 *   useSidebarQuery()                    the query as typed ("" when none: the roster shows)
 *   sidebarSearch.setQuery(text)         a new query starts the highlight at the top
 *   sidebarOptions(overview, rowOf)      Bots, then Group chats, then Messages (Bot chats', then group chats'), then See all results
 *   searchFieldKey(key, state)           what ↑/↓, ↵ and Esc do in the field
 */
import type { MessageResult, SeeAllTarget } from "@open-bots/bot-kit/search";
import { useSyncExternalStore } from "react";

/** A group chat message hit, as far as the listbox needs it (useRoomSearch `RoomSearchHit`). */
export interface RoomHitRef {
  readonly room: string;
  readonly id: string;
}

/** One option of the results listbox; `key` is stable across renders (the highlight follows it). */
export type SidebarOption<Row, Result, Room extends { readonly slug: string } = { readonly slug: string }, Hit extends RoomHitRef = RoomHitRef> =
  | { readonly kind: "bot"; readonly key: string; readonly row: Row }
  | { readonly kind: "room"; readonly key: string; readonly room: Room }
  | { readonly kind: "message"; readonly key: string; readonly result: Result }
  | { readonly kind: "room-message"; readonly key: string; readonly hit: Hit }
  | { readonly kind: "see-all"; readonly key: "see-all"; readonly target: SeeAllTarget };

export interface SidebarSearchState {
  readonly query: string;
  /** The highlighted option's key; null: the first. */
  readonly highlight: string | null;
  /** The listbox's option keys in order, published by the results (the field reads them for its keys). */
  readonly keys: ReadonlyArray<string>;
}

let state: SidebarSearchState = { query: "", highlight: null, keys: [] };
const listeners = new Set<() => void>();
const set = (next: SidebarSearchState) => {
  if (next.query === state.query && next.highlight === state.highlight && next.keys === state.keys) return;
  state = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const get = () => state;
// How the results open an option (they know the rows and the router); the field's ↵ calls it.
let opener: ((key: string) => void) | null = null;

export const sidebarSearch = {
  get,
  subscribe,
  setQuery: (query: string) => set({ ...state, query, highlight: null }),
  clear: () => set({ ...state, query: "", highlight: null }),
  setHighlight: (highlight: string | null) => set({ ...state, highlight }),
  setKeys: (keys: ReadonlyArray<string>) => set(sameKeys(keys, state.keys) ? state : { ...state, keys }),
  /** The results register how an option opens; returns the unregister. */
  setOpener: (open: (key: string) => void) => {
    opener = open;
    return () => {
      if (opener === open) opener = null;
    };
  },
  open: (key: string) => opener?.(key),
};

const sameKeys = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) => a.length === b.length && a.every((key, index) => key === b[index]);

export function useSidebarSearch(): SidebarSearchState {
  return useSyncExternalStore(subscribe, get, get);
}

/** The query as typed; a whitespace-only one is no query (the roster stays). */
export function useSidebarQuery(): string {
  return useSyncExternalStore(subscribe, () => state.query.trim(), () => "");
}

/** The listbox's id; option `index` is `${SIDEBAR_RESULTS_ID}-${index}` (the field's aria-activedescendant). */
export const SIDEBAR_RESULTS_ID = "sidebar-search-results";

/**
 * The options in the listbox's order: the roster Bots the query names (as their roster rows; a Bot
 * with no row is left out), then the group chats it names, then the message hits in their held
 * order, then the group chats' message hits (newest first), then See all results.
 */
export function sidebarOptions<Row, Result extends Pick<MessageResult, "key">, Room extends { readonly slug: string } = { readonly slug: string }, Hit extends RoomHitRef = RoomHitRef>(
  overview: {
    readonly bots: ReadonlyArray<{ readonly slug: string }>;
    readonly rooms?: ReadonlyArray<Room> | undefined;
    readonly messages: ReadonlyArray<Result>;
    readonly roomMessages?: ReadonlyArray<Hit> | undefined;
    readonly seeAll: SeeAllTarget | null;
  },
  rowOf: (slug: string) => Row | undefined,
): ReadonlyArray<SidebarOption<Row, Result, Room, Hit>> {
  const bots = overview.bots.flatMap((bot) => {
    const row = rowOf(bot.slug);
    return row === undefined ? [] : [{ kind: "bot" as const, key: `bot:${bot.slug}`, row }];
  });
  const rooms = (overview.rooms ?? []).map((room) => ({ kind: "room" as const, key: `room:${room.slug}`, room }));
  const messages = overview.messages.map((result) => ({ kind: "message" as const, key: `message:${result.key}`, result }));
  const roomMessages = (overview.roomMessages ?? []).map((hit) => ({ kind: "room-message" as const, key: `room-message:${hit.room}:${hit.id}`, hit }));
  const seeAll = overview.seeAll === null ? [] : [{ kind: "see-all" as const, key: "see-all" as const, target: overview.seeAll }];
  return [...bots, ...rooms, ...messages, ...roomMessages, ...seeAll];
}

/** The highlighted option's index: the highlight's own, else the first (it follows its option as late hits arrive). */
export function activeIndexOf(keys: ReadonlyArray<string>, highlight: string | null): number {
  return Math.max(0, highlight === null ? 0 : keys.indexOf(highlight));
}

/**
 * What a key in the search field does (T3's handleThreadSearchKeyDown): ↑/↓ move the highlight
 * (wrapping), ↵ opens the highlighted option, Esc clears the query, and a second Esc (nothing
 * typed) leaves the field. Null: the field's own (typing, ←/→, Home…).
 */
export function searchFieldKey(
  key: string,
  input: { readonly query: string; readonly keys: ReadonlyArray<string>; readonly highlight: string | null },
): { readonly kind: "highlight"; readonly key: string } | { readonly kind: "open"; readonly key: string } | { readonly kind: "clear" } | { readonly kind: "blur" } | null {
  if (key === "Escape") return input.query === "" ? { kind: "blur" } : { kind: "clear" };
  if (input.query.trim() === "" || input.keys.length === 0) return null;
  const at = activeIndexOf(input.keys, input.highlight);
  if (key === "ArrowDown") return { kind: "highlight", key: input.keys[(at + 1) % input.keys.length]! };
  if (key === "ArrowUp") return { kind: "highlight", key: input.keys[(at - 1 + input.keys.length) % input.keys.length]! };
  if (key === "Enter") return { kind: "open", key: input.keys[at]! };
  return null;
}
