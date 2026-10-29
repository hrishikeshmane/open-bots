/**
 * What a screen reader hears as Bots change state (T3 #23752 #23839, research 29 #16): "Ana needs
 * you", "Ana is done", "Ana failed". The first sighting of a Bot (opening the app, reconnecting, a
 * Bot that appears) is a silent baseline, so nothing already true is read out; each change is
 * read once. The open chat speaks for its own Bot (`nextChatAnnouncement`: working, its first
 * "needs you", done; the dock speaks for what changes among its cards), so the roster's
 * announcer skips it. Both read the rows after the Working grace (./grace.ts), so a chained run
 * says "is done" once, at the end.
 *
 *   nextRosterAnnouncement(memory, rows, openSlug)   { memory, announcement | null }
 *   nextChatAnnouncement(memory, snapshot)           { memory, announcement | null }
 */
import type { RosterStatus } from "./status.ts";
import type { RosterRow } from "./view.ts";

export type RosterAnnouncementMemory = ReadonlyMap<string, { readonly status: RosterStatus; readonly pendingRequestId: string | null; readonly handoffWaiting: boolean }>;

export function nextRosterAnnouncement(
  previous: RosterAnnouncementMemory | null,
  rows: ReadonlyArray<Pick<RosterRow, "slug" | "name" | "status" | "pendingRequestId" | "handoffWaiting">>,
  openSlug: string | null,
): { readonly memory: RosterAnnouncementMemory; readonly announcement: string | null } {
  const memory = new Map(rows.map((row) => [row.slug, { status: row.status, pendingRequestId: row.pendingRequestId, handoffWaiting: row.handoffWaiting }] as const));
  const said: Array<string> = [];
  for (const row of rows) {
    const before = previous?.get(row.slug);
    if (before === undefined || row.slug === openSlug) continue;
    if (row.status === "needs-you") {
      // A new card (or a handoff to tap) is news even while it needed you already.
      if (before.status !== "needs-you" || before.pendingRequestId !== row.pendingRequestId || (row.handoffWaiting && !before.handoffWaiting)) said.push(`${row.name} needs you`);
    } else if (row.status === "error") {
      if (before.status !== "error") said.push(`${row.name} failed`);
    } else if (before.status === "working" && row.status !== "working") {
      said.push(`${row.name} is done`);
    }
  }
  return { memory, announcement: said.length === 0 ? null : said.join(". ") };
}

/** The open chat's state as its announcer reads it; `key` is the chat (a new key is a new baseline). */
export interface ChatAnnouncementSnapshot {
  readonly key: string;
  readonly name: string;
  readonly state: "working" | "needs-you" | "idle";
  /** What it waits on ("Change files (1 of 2)"), while it needs you. */
  readonly waitingOn: string | null;
}

export function nextChatAnnouncement(
  previous: ChatAnnouncementSnapshot | null,
  next: ChatAnnouncementSnapshot,
): { readonly memory: ChatAnnouncementSnapshot; readonly announcement: string | null } {
  if (previous === null || previous.key !== next.key) return { memory: next, announcement: null };
  if (next.state === "needs-you") {
    // Only the first card (none → some): changes inside the dock (another card, one of two
    // answered) are the dock's own live region's to say, never both (review R2).
    if (previous.state === "needs-you") return { memory: next, announcement: null };
    return { memory: next, announcement: next.waitingOn ? `${next.name} needs you: ${next.waitingOn}` : `${next.name} needs you` };
  }
  if (next.state === previous.state) return { memory: next, announcement: null };
  if (next.state === "working") return { memory: next, announcement: `${next.name} is working` };
  // Idle: the end of a turn is news; a card answered with nothing after it is not.
  return { memory: next, announcement: previous.state === "working" ? `${next.name} is done` : null };
}
