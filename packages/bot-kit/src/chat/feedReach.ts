/**
 * The pending row while this page can't reach the computer (qa-2 b-13): the chat's record is the
 * last one the page heard, so a reply that was being written still reads as under way, but nothing
 * can say what it does now. The row says the computer can't be reached instead of a phrase from
 * the past, with no timer (a clock counting up would claim work this page can't see). The rest of
 * the chat (the composer's Stop, the header's word) follows the same connection state where it is
 * drawn; when the page reaches the computer again the derive's own row comes back.
 */
import type { BotFeedRow } from "./feed.ts";

/** What the pending row says while the computer can't be reached. */
export const UNREACHABLE_PENDING = "Can't reach your computer";

type PendingRow = Extract<BotFeedRow, { kind: "pending" }>;

const marked = new WeakMap<PendingRow, PendingRow>();

/** The pending row as it reads while the computer can't be reached (the same object for the same row). */
export function unreachablePending(row: PendingRow): PendingRow {
  let made = marked.get(row);
  if (made === undefined) {
    made = { ...row, label: UNREACHABLE_PENDING, startedAt: null, waitedMs: 0, progress: null, unreachable: true };
    marked.set(row, made);
  }
  return made;
}

/** The rows with their pending row (if any) as it reads while the computer can't be reached; the same array when there is none. */
export function withUnreachablePending(rows: ReadonlyArray<BotFeedRow>): ReadonlyArray<BotFeedRow> {
  const index = rows.findLastIndex((row) => row.kind === "pending");
  if (index < 0) return rows;
  const next = rows.slice();
  next[index] = unreachablePending(rows[index] as PendingRow);
  return next;
}

/**
 * What the composer is told about the reply under way. While the computer can't be reached the
 * reply still counts as under way: a message sent then steers or queues, as the chat will take it,
 * and one that doesn't get through comes back into the field (a send the composer thinks starts a
 * reply is never given back: its failed bubble holds it, and a steer has no bubble). Stop stands
 * down instead, the way it does while a card holds the turn.
 */
export function composerTurn(input: { readonly running: boolean; readonly unreachable: boolean; readonly cardsHolding: number }): { readonly running: boolean; readonly held: boolean } {
  return { running: input.running, held: input.cardsHolding > 0 || input.unreachable };
}
