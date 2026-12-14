/**
 * Message search in the group chats: their lines live in the launcher's room log, not in T3's
 * chats, so the Bot-chat search (`useMessageSearch`) never sees them; the launcher searches the
 * logs (`GET /v1/search/rooms`, bot-kit control `rooms.search`). Same gate and pace as the Bot-chat
 * search: debounced, only a query T3 would search too (`messageSearchQuery`), and the last hits stay
 * while a refining query is out (bot-kit `visibleResults`). No launcher: nothing, quietly.
 *
 *   const rooms = useRoomMessageSearch(text);   // rooms.status, rooms.query, rooms.results (newest first)
 *   roomMessagePath(hit)                        // "/rooms/<slug>#message=<id>": the group chat, at that message
 */
import type { RoomSearchHit } from "@open-bots/bot-kit/control";
import { visibleResults, type SettledResults } from "@open-bots/bot-kit/search";
import { messageSearchQuery } from "@open-bots/t3-adapter";
import { useEffect, useState } from "react";

import { roomPath } from "../../app/shell/selection";
import { launcherControlClient } from "../../connection/control";
import { MESSAGE_HASH_KEY } from "../../lib/messageLink";
import { MESSAGE_SEARCH_DEBOUNCE_MS } from "./useMessageSearch";

export type { RoomSearchHit } from "@open-bots/bot-kit/control";

export interface RoomMessageSearch {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly query: string;
  readonly results: ReadonlyArray<RoomSearchHit>;
}

/** A hit's stable key (the listbox's highlight follows it). */
export const roomHitKey = (hit: Pick<RoomSearchHit, "room" | "id">): string => `${hit.room}:${hit.id}`;

/** Where a hit opens: its group chat, scrolled to the message (the room page reads the hash). */
export const roomMessagePath = (hit: Pick<RoomSearchHit, "room" | "id">): string => `${roomPath(hit.room)}#${MESSAGE_HASH_KEY}=${encodeURIComponent(hit.id)}`;

const IDLE: RoomMessageSearch = { status: "idle", query: "", results: [] };
const EMPTY: ReadonlyArray<never> = [];

export function useRoomMessageSearch(text: string): RoomMessageSearch {
  const query = messageSearchQuery(text);
  const [answer, setAnswer] = useState<{ readonly query: string; readonly status: "ready" | "error"; readonly results: ReadonlyArray<RoomSearchHit> } | null>(null);
  // Kept from earlier renders (React's pattern for information from previous renders).
  const [previous, setPrevious] = useState<SettledResults<RoomSearchHit> | null>(null);
  useEffect(() => {
    if (query === null) return;
    const control = launcherControlClient();
    if (control === null) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void control.rooms.search(query).then((result) => {
        if (current) setAnswer(result.ok ? { query, status: "ready", results: result.value.results } : { query, status: "error", results: EMPTY });
      });
    }, MESSAGE_SEARCH_DEBOUNCE_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query]);
  if (query === null || launcherControlClient() === null) return IDLE;
  const ready = answer !== null && answer.query === query ? answer : null;
  if (ready !== null && ready.status === "ready" && (previous?.query !== ready.query || previous.results !== ready.results)) setPrevious({ query: ready.query, results: ready.results });
  const visible = ready?.status === "error" ? null : visibleResults(query, ready, previous);
  return {
    status: ready === null ? "loading" : ready.status,
    query: visible?.query || query,
    results: visible === null || visible.results.length === 0 ? EMPTY : visible.results,
  };
}
