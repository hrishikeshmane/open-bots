/**
 * Fuzzy matching for the command palette and other quick pickers. Pure and small: every query
 * word must match one of the fields, as a substring, or (in the first field, the title) as a
 * subsequence ("cos" finds "Chief of Staff", "inbtri" finds "Inbox Triage"); the score ranks
 * exact matches over whole words over prefixes over word starts over substrings over scattered letters, and earlier
 * fields (the title) over later ones (keywords, group).
 *
 *   const score = fuzzyScore("cos", ["Chief of Staff", "bot daily"]);   // number, or null for no match
 */

/** Lowercase, diacritics removed, whitespace collapsed. */
export function normalizeForSearch(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const BOUNDARY = /[\s\-_./:·,()[\]]/;

const isBoundary = (text: string, index: number) => index === 0 || BOUNDARY.test(text[index - 1]!);

/**
 * One query word against one normalized field: higher is better, null when it does not match.
 *   1000 the whole field · 900 the field's first word · 850 + a whole word elsewhere ("auth" in
 *   "use auth" beats "author": T3 #24032) · 800 + a field prefix · 600 + a word start ·
 *   400 a substring · up to ~300 for a subsequence (word starts and runs of consecutive letters score more).
 */
export function wordScore(word: string, field: string, subsequences = true): number | null {
  if (word === "" || field === "") return null;
  if (field === word) return 1000;
  const bonus = Math.min(word.length, 49);
  let substring: number | null = null;
  for (let index = field.indexOf(word); index !== -1; index = field.indexOf(word, index + 1)) {
    const end = index + word.length;
    const whole = end === field.length || BOUNDARY.test(field[end]!);
    const score = index === 0 ? (whole ? 900 : 800 + bonus) : isBoundary(field, index) ? (whole ? 850 + bonus : 600 + bonus) : 400;
    if (substring === null || score > substring) substring = score;
    if (score >= 900) break;
  }
  if (substring !== null || !subsequences) return substring;
  // Subsequence: prefer word starts and runs; the plain left-most walk finds any match it missed.
  // It must start on a word start ("tal" is not "s-t-op al-l").
  const starts = [...field].some((letter, index) => letter === word[0] && isBoundary(field, index));
  if (!starts) return null;
  const score = subsequence(word, field, true) ?? subsequence(word, field, false);
  // Letters that mostly land on word starts or runs ("cos" in "Chief of Staff"), not anywhere.
  if (score === null || score < word.length * 4) return null;
  return Math.max(1, Math.min(300, score * 6));
}

function subsequence(word: string, field: string, preferStarts: boolean): number | null {
  let score = 0;
  let position = 0;
  let previous = -2;
  for (const letter of word) {
    let found = -1;
    for (let cursor = position; cursor < field.length; cursor += 1) {
      if (field[cursor] !== letter) continue;
      if (found === -1) found = cursor;
      if (!preferStarts || cursor === previous + 1 || isBoundary(field, cursor)) {
        found = cursor;
        break;
      }
    }
    if (found === -1) return null;
    score += found === previous + 1 ? 12 : isBoundary(field, found) ? 16 : 2;
    score -= Math.min(found - previous - 1, 6);
    previous = found;
    position = found + 1;
  }
  return score;
}

/**
 * A query against a candidate's fields (most important first). Every query word must match some
 * field; each word adds its best field score, weighted down by field position. Null: no match.
 * An empty query matches everything with score 0.
 */
export function fuzzyScore(query: string, fields: ReadonlyArray<string>): number | null {
  const words = normalizeForSearch(query).split(" ").filter(Boolean);
  if (words.length === 0) return 0;
  const normalized = fields.map(normalizeForSearch);
  let total = 0;
  for (const word of words) {
    let best: number | null = null;
    normalized.forEach((field, position) => {
      // Scattered letters only in the title: in keywords and groups they match almost anything.
      const score = wordScore(word, field, position === 0);
      if (score === null) return;
      const weighted = score / (1 + position * 0.5);
      if (best === null || weighted > best) best = weighted;
    });
    if (best === null) return null;
    total += best;
  }
  return total;
}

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
