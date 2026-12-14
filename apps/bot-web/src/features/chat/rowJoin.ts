/**
 * Which feed rows are bubbles that join their neighbour (theme.css rounds the corners between
 * them to 6px, as Grok's runs do): replies of one turn, your messages in a row, OpenBot's
 * first-run lines. Feed writes the answer on each drawn row's wrapper (`data-joined`, `data-joins-next`,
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

/**
 * Whether the row under `rows[index]` joins it: 0 no, 1 yes, 2 yes and a reaction hangs under it
 * (the row under it leaves it room). `hasReaction` is asked only for a joined row (a reaction
 * matters to the layout only between two joined bubbles). Asked per drawn row, never for every row.
 */
export function joinBelow(rows: ReadonlyArray<BotFeedRow>, index: number, hasReaction: (row: BotFeedRow) => boolean): 0 | 1 | 2 {
  const below = rows[index + 1];
  const row = rows[index];
  if (below === undefined || row === undefined || !joinsAbove(below, row)) return 0;
  return hasReaction(row) ? 2 : 1;
}
