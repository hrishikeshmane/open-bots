/**
 * Group chat message hits as the search lists show them, beside the Bot-chat hits (results.tsx):
 * the group chat's faces and name, the time, and who wrote it ("You: ", the Bot's name, someone
 * bridged) before the snippet. Opening one opens the group chat at that message (useRoomSearch
 * `roomMessagePath`; the room page reads the link: chat/roomMessageLink.ts).
 */
import { matchTime } from "@open-bots/bot-kit/search";
import { useCallback, useMemo } from "react";

import { useBotDirectory } from "../../lib/bots";
import { useRooms, type RoomView } from "../../lib/rooms";
import type { RoomFace } from "../rooms/RoomFaces";
import { roomLook } from "../rooms/RoomsSection";
import { roomMessagePath, type RoomSearchHit } from "./useRoomSearch";

export interface RoomHitLook {
  /** The group chat's faces (none when the list doesn't have it yet). */
  readonly facesOf: (hit: RoomSearchHit) => ReadonlyArray<RoomFace>;
  /** "You: ", "Writer: ", or nothing for the room's own line. */
  readonly speakerOf: (hit: RoomSearchHit) => string;
}

/** Who wrote a hit, as the row says it before the snippet. */
export function roomHitSpeaker(hit: Pick<RoomSearchHit, "author">, nameOf: (slug: string) => string): string {
  if (hit.author.kind === "owner") return "You: ";
  if (hit.author.kind === "bot") return `${nameOf(hit.author.slug)}: `;
  if (hit.author.kind === "person") return `${hit.author.name}: `;
  return "";
}

export function useRoomHitLook(): RoomHitLook {
  const { rooms } = useRooms();
  const { records } = useBotDirectory();
  const look = useMemo(() => roomLook(rooms, records, Date.now()), [rooms, records]);
  const bySlug = useMemo(() => new Map<string, RoomView>(rooms.map((room) => [room.slug, room])), [rooms]);
  const facesOf = useCallback((hit: RoomSearchHit) => {
    const room = bySlug.get(hit.room);
    return room === undefined ? [] : look.facesOf(room);
  }, [bySlug, look]);
  const speakerOf = useCallback((hit: RoomSearchHit) => roomHitSpeaker(hit, look.nameOf), [look]);
  return { facesOf, speakerOf };
}

export const roomHitTime = (hit: RoomSearchHit, nowMs: number): string | null => matchTime(hit.at, nowMs);

/** Opens the hit's group chat at its message. */
export function openRoomHit(push: (path: string) => void, hit: RoomSearchHit): void {
  push(roomMessagePath(hit));
}
