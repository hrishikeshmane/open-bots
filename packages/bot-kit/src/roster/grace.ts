/**
 * The 2 s Working grace (T3 #24760, research 29 #25): a Bot that stops working keeps reading as
 * working for a moment, so a run that ends just before its continuation starts (a chained run, a
 * queued message) doesn't flicker its row, its badge or the announcer's "is done". Only what the
 * row shows is held (the status, its word and line, unread); a card, a failure or the Stop target
 * stay the live ones: a Bot that needs you or failed shows it at once.
 *
 *   holdWorking(memory, rows, now)    the rows to show, the memory for the next call, and when to call again
 *   withHeldRows(view, rows)          the view with those rows in every list (and its counts)
 */
import type { RosterStatus } from "./status.ts";
import type { RosterRow, RosterView } from "./view.ts";

/** How long a Bot that stopped working keeps reading as working (T3's WORKING_EXIT_GRACE_MS). */
export const WORKING_EXIT_GRACE_MS = 2_000;

/** Per Bot: its last row while working, and when the grace ends (null while it works). */
export type WorkingGraceMemory = ReadonlyMap<string, { readonly row: RosterRow; readonly deadline: number | null }>;

const ACTIONABLE: ReadonlySet<RosterStatus> = new Set(["needs-you", "error"]);

export function holdWorking(
  previous: WorkingGraceMemory | null,
  rows: ReadonlyArray<RosterRow>,
  now: number,
): { readonly rows: ReadonlyArray<RosterRow>; readonly memory: WorkingGraceMemory; readonly nextDeadline: number | null } {
  const memory = new Map<string, { readonly row: RosterRow; readonly deadline: number | null }>();
  let nextDeadline: number | null = null;
  let changed = false;
  const shown = rows.map((row) => {
    if (row.status === "working") {
      memory.set(row.slug, { row, deadline: null });
      return row;
    }
    const before = previous?.get(row.slug);
    if (before === undefined || ACTIONABLE.has(row.status)) return row;
    const deadline = before.deadline ?? now + WORKING_EXIT_GRACE_MS;
    if (deadline <= now) return row;
    memory.set(row.slug, { row: before.row, deadline });
    nextDeadline = nextDeadline === null ? deadline : Math.min(nextDeadline, deadline);
    changed = true;
    return { ...row, status: "working" as const, statusWord: before.row.statusWord, statusLine: before.row.statusLine, unread: before.row.unread };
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
    recent: swap(view.recent),
    order,
    counts,
  };
}
