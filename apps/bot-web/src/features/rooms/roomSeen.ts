/**
 * When you last looked at each group chat, in this browser (localStorage `openbots:room-seen`:
 * slug -> the newest line's time then, ISO). A group chat has no read state of its own: the
 * launcher's room log keeps none, and its members' own chats' `lastVisitedAt` say when you opened
 * those, which a group chat never does. So the "New" line in a group chat (chat/UnreadLine) is this
 * browser's: another device starts from its own last look. The time kept is the room log's (the
 * launcher's clock), never this browser's, so a clock that is off moves nothing.
 */
import type { UnreadEntry } from "@open-bots/bot-kit/chat";

import type { RoomLine } from "../../lib/rooms";

const KEY = "openbots:room-seen";
/** At most this many rooms remembered (the oldest looks go first). */
const MAX_ROOMS = 200;

type SeenStorage = Pick<Storage, "getItem" | "setItem">;

function browserStorage(): SeenStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readAll(storage: SeenStorage | null): Record<string, string> {
  if (storage === null) return {};
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? "{}");
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string" && Number.isFinite(Date.parse(entry[1]))));
  } catch {
    return {};
  }
}

/** When you last looked at the room (null: never, in this browser). */
export function readRoomSeen(slug: string, storage: SeenStorage | null = browserStorage()): string | null {
  return readAll(storage)[slug] ?? null;
}

/** You looked at the room up to `at` (a line's time); only ever moves forward. */
export function writeRoomSeen(slug: string, at: string, storage: SeenStorage | null = browserStorage()): void {
  if (storage === null || !Number.isFinite(Date.parse(at))) return;
  const all = readAll(storage);
  const before = all[slug];
  if (before !== undefined && Date.parse(before) >= Date.parse(at)) return;
  all[slug] = at;
  const kept = Object.entries(all)
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
    .slice(0, MAX_ROOMS);
  try {
    storage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Site data full or blocked: the line just shows again next time.
  }
}

/** The newest time among the room log's lines (what a look sees up to), or null. */
export function newestLineAt(lines: ReadonlyArray<Pick<RoomLine, "createdAt">>): string | null {
  let newest: string | null = null;
  for (const line of lines) if (Number.isFinite(Date.parse(line.createdAt)) && (newest === null || Date.parse(line.createdAt) > Date.parse(newest))) newest = line.createdAt;
  return newest;
}

/** A room line as the "New" line's placement reads it: your messages and members' replies have a time; event lines do not. */
export function roomUnreadEntry(line: Pick<RoomLine, "kind" | "author" | "createdAt">): UnreadEntry {
  const timed = line.kind === "owner" || (line.kind === "reply" && line.author.kind === "bot");
  const at = timed ? Date.parse(line.createdAt) : Number.NaN;
  return { at: Number.isFinite(at) ? at : null, own: line.kind === "owner", caption: false, continues: false };
}
