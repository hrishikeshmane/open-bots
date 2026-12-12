import type { BotSpec, BotState, RoomSpec, RoomState } from "../domain/index.ts";
import { ATTENTION_PRIORITY, type Attention } from "./attention.ts";

/**
 * The roster holds Bots and Rooms side by side. `key` is stable and unique. `slug` is the local
 * folder name and URL segment (/bots/<slug>): it is on the entry itself, because a Bot whose
 * BotState is missing or unreadable (`state: null`) still has a folder and a URL, and the
 * portable `spec.id` is not the local slug.
 */
export type RosterEntry =
  | {
      readonly kind: "bot";
      readonly key: `bot:${string}`;
      readonly slug: string;
      readonly spec: BotSpec;
      readonly state: BotState | null;
      readonly attention: Attention;
      readonly lastActivityAt: number | null;
    }
  | {
      readonly kind: "room";
      readonly key: `room:${string}`;
      readonly slug: string;
      readonly spec: RoomSpec;
      readonly state: RoomState | null;
      readonly attention: Attention;
      readonly lastActivityAt: number | null;
    };

export const botKey = (slug: string) => `bot:${slug}` as const;
export const roomKey = (slug: string) => `room:${slug}` as const;

export function parseRosterKey(key: string): { kind: "bot" | "room"; slug: string } | null {
  const match = /^(bot|room):([a-z0-9][a-z0-9-]*)$/.exec(key);
  return match ? { kind: match[1] as "bot" | "room", slug: match[2]! } : null;
}

export interface RosterSection {
  readonly id: string;
  readonly title: string;
  readonly entries: ReadonlyArray<RosterEntry>;
}

function placement(entry: RosterEntry) {
  return entry.state?.placement ?? { section: null, pinned: false, hidden: false };
}

/** Pinned first, then whatever needs attention, then most recent activity, then name. */
export function compareRosterEntries(a: RosterEntry, b: RosterEntry): number {
  const pinned = Number(placement(b).pinned) - Number(placement(a).pinned);
  if (pinned !== 0) return pinned;
  const priority = ATTENTION_PRIORITY[a.attention.state] - ATTENTION_PRIORITY[b.attention.state];
  if (priority !== 0) return priority;
  const recency = (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0);
  if (recency !== 0) return recency;
  const name = a.spec.name.localeCompare(b.spec.name);
  return name !== 0 ? name : a.slug.localeCompare(b.slug);
}

/**
 * Groups visible entries into sections: "Pinned", the user's named sections
 * (alphabetical), then "Bots" and "Group chats" for unsectioned entries. Hidden
 * entries are returned separately for the "Hidden" disclosure.
 */
export function buildRosterSections(entries: ReadonlyArray<RosterEntry>): {
  readonly sections: ReadonlyArray<RosterSection>;
  readonly hidden: ReadonlyArray<RosterEntry>;
} {
  const visible = entries.filter((entry) => !placement(entry).hidden);
  const hidden = entries.filter((entry) => placement(entry).hidden).toSorted(compareRosterEntries);
  const pinned = visible.filter((entry) => placement(entry).pinned);
  const named = new Map<string, Array<RosterEntry>>();
  const bots: Array<RosterEntry> = [];
  const rooms: Array<RosterEntry> = [];
  for (const entry of visible) {
    if (placement(entry).pinned) continue;
    const section = placement(entry).section;
    if (section) named.set(section, [...(named.get(section) ?? []), entry]);
    else if (entry.kind === "bot") bots.push(entry);
    else rooms.push(entry);
  }
  const sections: Array<RosterSection> = [];
  if (pinned.length > 0) sections.push({ id: "pinned", title: "Pinned", entries: pinned.toSorted(compareRosterEntries) });
  for (const [title, list] of [...named].toSorted(([a], [b]) => a.localeCompare(b))) {
    sections.push({ id: `section:${title}`, title, entries: list.toSorted(compareRosterEntries) });
  }
  if (bots.length > 0) sections.push({ id: "bots", title: "Bots", entries: bots.toSorted(compareRosterEntries) });
  if (rooms.length > 0) sections.push({ id: "rooms", title: "Group chats", entries: rooms.toSorted(compareRosterEntries) });
  return { sections, hidden };
}
