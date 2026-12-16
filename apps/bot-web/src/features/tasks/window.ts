/**
 * The Tasks list's window (TasksPage `TaskList`): which rows are drawn when there are many. Rows
 * near the view are drawn, in order, and the rows between drawn runs are one spacer each, at their
 * measured height (an estimate before a row was ever drawn), so a person with 2,000 rows has the
 * page a person with 40 has. The rules are the chat feed's (features/chat/feedWindow.ts), smaller:
 * Tasks rows are short and nothing streams into them.
 *
 * Pure: the page measures the DOM and hands these the numbers.
 */

/** A list this long or shorter draws every row (a normal day, and what the e2e scripts count). */
export const DRAW_ALL_UP_TO = 80;
/** Before the first measure, the first this many rows are drawn. */
export const FIRST_ROWS = 40;
/** A row's height before it was ever drawn: the measured rows' average, else this (one line and its name). */
export const ROW_ESTIMATE_PX = 58;
/** Rows this many screens above and below the view are drawn when the window moves. */
export const OVERSCAN_SCREENS = 1;
/**
 * The window moves once the view comes this close (screens) to one of its ends: a quarter screen
 * from where it last moved, so each move draws a few rows in its frame (at half a screen, a move's
 * frame was missed now and then during a wheel)...
 */
export const MARGIN_SCREENS = 0.75;
/** ...or once it reaches further than this (screens) past the view: it shrinks back. */
export const SLACK_SCREENS = 2.5;

/** An inclusive run of row indexes. */
export interface Span {
  readonly from: number;
  readonly to: number;
}

/** One row in list order: its group (each group's rows start where the page measured them) and its height. */
export interface Placed {
  readonly group: string;
  readonly height: number;
}

/**
 * The rows that meet [top, bottom] (list px). Each group's first row starts at `groupTop` (under
 * its heading), and each row after it where the one before ends. A range past every row gives the
 * row nearest it.
 */
export function rowsIn(rows: ReadonlyArray<Placed>, groupTop: (group: string) => number | undefined, top: number, bottom: number): Span | null {
  if (rows.length === 0) return null;
  let from = -1;
  let to = -1;
  let y = 0;
  let group: string | null = null;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    if (row.group !== group) {
      group = row.group;
      y = groupTop(group) ?? y;
    }
    const end = y + row.height;
    if (end > top && y < bottom) {
      if (from < 0) from = index;
      to = index;
    } else if (y >= bottom) return from >= 0 ? { from, to } : { from: index, to: index };
    y = end;
  }
  if (from >= 0) return { from, to };
  const last = rows.length - 1;
  return { from: last, to: last };
}

/**
 * Where the window goes for a view of [top, bottom] (list px, `screen` tall): unchanged (the same
 * object) while the view stays inside it with a margin and it reaches no further than the slack,
 * else the view and a screen each side.
 */
export function nextSpan(current: Span | null, rows: ReadonlyArray<Placed>, groupTop: (group: string) => number | undefined, top: number, bottom: number, screen: number): Span | null {
  const need = rowsIn(rows, groupTop, top - MARGIN_SCREENS * screen, bottom + MARGIN_SCREENS * screen);
  if (need === null) return null;
  if (current !== null && current.to < rows.length) {
    const slack = rowsIn(rows, groupTop, top - SLACK_SCREENS * screen, bottom + SLACK_SCREENS * screen)!;
    const inside = need.from >= current.from && need.to <= current.to;
    const tight = current.from >= slack.from && current.to <= slack.to;
    if (inside && tight) return current;
  }
  const want = rowsIn(rows, groupTop, top - OVERSCAN_SCREENS * screen, bottom + OVERSCAN_SCREENS * screen)!;
  return current !== null && current.from === want.from && current.to === want.to ? current : want;
}
