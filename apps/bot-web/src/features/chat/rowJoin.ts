/**
 * Which feed rows are bubbles that join their neighbour (theme.css rounds the corners between
 * them to 6px, as Grok's runs do): replies of one turn, your messages in a row, OpenBot's
 * first-run lines. Feed writes the answer on each row's wrapper (`data-joined`, `data-joins-next`,
 * `data-reacted`), so the stylesheet needs no `:has()`: a `:has()` rule on every row made each
 * added or removed element restyle the whole feed (scripts/qa/perf.ts: three quarters of the
 * style time of a streamed reply, two thirds of the long tasks of paging a long chat).
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";

/** A first-run row that is a reply bubble (its card of jobs and the bring-in offer are not). */
const firstRunLine = (row: BotFeedRow | null): boolean => row?.kind === "first-run" && row.bubble.id !== "jobs" && row.bubble.id !== "bring-in";

/** `row`'s bubble joins the bubble of the row right above it. */
export function joinsAbove(row: BotFeedRow, above: BotFeedRow | null): boolean {
  if (above === null) return false;
  if (row.kind === "assistant") return above.kind === "assistant" && row.continues;
  if (row.kind === "user") return above.kind === "user";
  return firstRunLine(row) && firstRunLine(above);
}

export interface RowJoins {
  /** The row right under it joins it (by row key). */
  readonly joinsNext: ReadonlySet<string>;
  /** Of those, the ones with a reaction hanging under their bubble: the row under it leaves it room. */
  readonly reacted: ReadonlySet<string>;
}

const NONE: ReadonlySet<string> = new Set();
const NO_JOINS: RowJoins = { joinsNext: NONE, reacted: NONE };

/**
 * The rows that the next row joins. `hasReaction` is asked only for those (a reaction matters to
 * the layout only between two joined bubbles).
 */
export function rowJoins(rows: ReadonlyArray<BotFeedRow>, hasReaction: (row: BotFeedRow) => boolean): RowJoins {
  let joinsNext: Set<string> | null = null;
  let reacted: Set<string> | null = null;
  for (let index = 1; index < rows.length; index += 1) {
    const above = rows[index - 1]!;
    if (!joinsAbove(rows[index]!, above)) continue;
    (joinsNext ??= new Set()).add(above.key);
    if (hasReaction(above)) (reacted ??= new Set()).add(above.key);
  }
  return joinsNext === null ? NO_JOINS : { joinsNext, reacted: reacted ?? NONE };
}
