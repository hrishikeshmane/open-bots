/**
 * What a roster row may hold back for a moment, so it never flickers (bot-kit, pure):
 *
 *   Working (2 s, T3 #24760, research 29 #25)  a Bot that stops working keeps reading as working,
 *       so a run that ends just before its continuation starts (a chained run, a queued message)
 *       doesn't flicker its row, its badge or the announcer's "is done".
 *   A new card (SELF_ANSWER_GRACE_MS, the chat's own hold: chat/selfAnswer.ts)  the row keeps what
 *       it showed before the card, as the chat keeps it out of sight: the Bot's level answers most
 *       cards itself by then, and the row must not flash "Wants to run a command" for one that
 *       was never the owner's. A card already there when the roster first sees the Bot shows at once.
 *
 * Only what the row shows is held (the status, its word and line, unread, the quiet ring); the
 * card, the failure and the Stop target stay the live ones. A failure shows at once.
 *
 *   holdRows(memory, rows, now)    the rows to show, the memory for the next call, and when to call again
 *   withHeldRows(view, rows)       the view with those rows in every list (and its counts)
 */
import { SELF_ANSWER_GRACE_MS } from "../chat/selfAnswer.ts";
import type { RosterStatus } from "./status.ts";
import type { RosterRow, RosterView } from "./view.ts";

/** How long a Bot that stopped working keeps reading as working (T3's WORKING_EXIT_GRACE_MS). */
export const WORKING_EXIT_GRACE_MS = 2_000;

interface RowGrace {
  /** The row as it last showed, held or live: a card waiting out of sight keeps showing it. */
  readonly shown: RosterRow;
  /** Its last row while working, and when it stopped (null while it works); null when it wasn't. */
  readonly working: { readonly row: RosterRow; readonly stoppedAt: number | null } | null;
  /** The card it shows or holds, and when that card arrived. */
  readonly card: { readonly id: string; readonly at: number } | null;
}

/** Per Bot, what `holdRows` saw last. */
export type RowGraceMemory = ReadonlyMap<string, RowGrace>;

/** `row` showing `look`'s state, with its own card, failure and Stop target. */
const showing = (row: RosterRow, look: RosterRow): RosterRow => ({
  ...row,
  status: look.status,
  statusWord: look.statusWord,
  statusLine: look.statusLine,
  unread: look.unread,
  waitingOnYou: look.waitingOnYou,
});

export function holdRows(
  previous: RowGraceMemory | null,
  rows: ReadonlyArray<RosterRow>,
  now: number,
): { readonly rows: ReadonlyArray<RosterRow>; readonly memory: RowGraceMemory; readonly nextDeadline: number | null } {
  const memory = new Map<string, RowGrace>();
  let nextDeadline: number | null = null;
  const until = (deadline: number) => {
    nextDeadline = nextDeadline === null ? deadline : Math.min(nextDeadline, deadline);
  };
  let changed = false;
  const shown = rows.map((row) => {
    const before = previous?.get(row.slug);
    let grace: RowGrace = { shown: row, working: row.status === "working" ? { row, stoppedAt: null } : null, card: null };
    if (row.status === "needs-you") {
      const id = row.pendingRequestId ?? "";
      // First seen with its card: it was there before the roster was, so it shows at once.
      const card = before === undefined ? { id, at: Number.NEGATIVE_INFINITY } : before.card?.id === id ? before.card : { id, at: now };
      const deadline = card.at + SELF_ANSWER_GRACE_MS;
      if (before !== undefined && deadline > now) {
        grace = { shown: showing(row, before.shown), working: before.working, card };
        until(deadline);
      } else grace = { ...grace, card };
    } else if (before?.working && row.status !== "working" && row.status !== "error" && row.workUnknown !== true) {
      // (A row that stops reading as working because the computer can't be reached is not a run
      // that ended: holding Working… would say for 2 s what nobody knows.)
      const stoppedAt = before.working.stoppedAt ?? now;
      const deadline = stoppedAt + WORKING_EXIT_GRACE_MS;
      if (deadline > now) {
        grace = { shown: showing(row, before.working.row), working: { row: before.working.row, stoppedAt }, card: null };
        until(deadline);
      }
    }
    memory.set(row.slug, grace);
    if (grace.shown !== row) changed = true;
    return grace.shown;
  });
  return { rows: changed ? shown : rows, memory, nextDeadline };
}

/** The view with `rows` (by slug) in place of its own, in every list, and its counts again. */
export function withHeldRows(view: RosterView, rows: ReadonlyArray<RosterRow>): RosterView {
  const bySlug = new Map(rows.map((row) => [row.slug, row] as const));
  const swap = (list: ReadonlyArray<RosterRow>) => (list.some((row) => bySlug.get(row.slug) !== row) ? list.map((row) => bySlug.get(row.slug) ?? row) : list);
  const order = swap(view.order);
  if (order === view.order) return view;
  const counts: Record<RosterStatus, number> = { "needs-you": 0, error: 0, unread: 0, working: 0, idle: 0 };
  for (const row of order) counts[row.status] += 1;
  return {
    ...view,
    sections: view.sections.map((section) => ({ ...section, rows: swap(section.rows) })),
    pinned: swap(view.pinned),
    pinnedShown: swap(view.pinnedShown),
    pinnedMore: view.pinnedMore === null ? null : { ...view.pinnedMore, rows: swap(view.pinnedMore.rows) },
    order,
    counts,
  };
}
