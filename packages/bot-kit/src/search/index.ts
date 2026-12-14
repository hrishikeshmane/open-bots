/**
 * Search for the command palette and other quick pickers: fuzzy matching (fuzzy.ts), message
 * results (messages.ts), the palette overview (overview.ts) and a stable shown order (stable.ts).
 */
export { fuzzyScore, normalizeForSearch, wordScore } from "./fuzzy.ts";
export {
  envelopeSnippet,
  findOccurrences,
  handoffBlockSnippet,
  highlightSegments,
  locateMatchRow,
  matchTime,
  messageResults,
  parsePaletteQuery,
  plainSnippet,
  snippetWindow,
  type MessageResult,
  type PaletteQuery,
  type SearchBot,
} from "./messages.ts";
export { matchBots, OVERVIEW_MESSAGE_LIMIT, searchOverview, seeAllTarget, type SearchOverview, type SeeAllTarget } from "./overview.ts";
export { nextShownOrder, visibleResults, type SettledResults, type ShownOrder } from "./stable.ts";
