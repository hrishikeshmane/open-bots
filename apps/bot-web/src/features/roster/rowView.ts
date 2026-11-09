/**
 * A roster row as a person reads it (Grok's sidebar row, grok-visual-gap §1.2): a face whose one
 * corner badge carries the state, the name and the last line, with the time only in the tooltip.
 * Pure, so the rows on the desktop, the phone home and the pins say the same thing.
 */
import type { RosterRow } from "@open-bots/bot-kit/roster";

import { STATUS_TEXT, WAITING_ON_YOU } from "./model";

/**
 * The face's corner badge, the strongest first: a card, work or a failure (solid), then a reply
 * that hands the next step back (a quiet ring), then the primary Bot's star. Null: a bare face.
 */
export type AvatarBadge = "needs-you" | "working" | "error" | "waiting-on-you" | "primary";

export function avatarBadge(row: Pick<RosterRow, "status"> & Partial<Pick<RosterRow, "waitingOnYou" | "primary">>): AvatarBadge | null {
  if (row.status === "needs-you" || row.status === "working" || row.status === "error") return row.status;
  if (row.waitingOnYou === true) return "waiting-on-you";
  if (row.primary === true) return "primary";
  return null;
}

/** The row's accessible name: who, what state, then its line ("Ana, primary, working: Thinking…"). */
export function rowLabel(row: RosterRow): string {
  const status = STATUS_TEXT[row.status].toLowerCase();
  return `${[row.name, row.primary ? "primary" : null, row.label, status, row.waitingOnYou ? WAITING_ON_YOU : null].filter(Boolean).join(", ")}: ${row.statusLine}`;
}

/** The row's tooltip: the name, the state in words, the tag, when it last moved and what it can reach. */
export function rowTooltip(row: RosterRow, time: string | null, access: string | null = null): string {
  return [row.name, row.statusWord, row.waitingOnYou ? WAITING_ON_YOU : null, row.label, time, access].filter(Boolean).join(" · ");
}

/**
 * Two builds of one row that read the same (every field, the avatar by its look): the roster
 * rebuilds every row on any change, and only a row that differs draws again.
 */
export function sameRow(a: RosterRow, b: RosterRow): boolean {
  if (a === b) return true;
  for (const key of Object.keys(a) as Array<keyof RosterRow>) {
    if (key === "avatar") {
      if (a.avatar?.shape !== b.avatar?.shape || a.avatar?.color !== b.avatar?.color || a.avatar?.glyph !== b.avatar?.glyph) return false;
    } else if (a[key] !== b[key]) return false;
  }
  return Object.keys(b).length === Object.keys(a).length;
}
