/**
 * Text a card names safely: hidden characters and lookalike letters (a Cyrillic "а" in a Latin
 * name, a punycode domain) shown escaped or with their ASCII form beside them, never as they
 * would pass for something else. Pure; the destination's view, the feed, a handoff and a mention read it.
 */
import { asciiLookalike, asciiSkeleton, findHiddenChars, mixedScriptWords, revealText } from "../bots/hidden.ts";
import { domainToAscii, idnBeside } from "./punycode.ts";

/** Every character outside printable ASCII as `\u{…}`: what a look-alike really says. */
export function escapedForm(value: string): string {
  return [...revealText(value)].map((char) => (/[\x20-\x7e]/.test(char) ? char : `\\u{${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}}`)).join("");
}

/**
 * Why a destination is drawn like something it isn't (code review 5), or null: letters from
 * another script that look Latin ("lіlet" with a Cyrillic і), words mixing scripts, characters
 * that don't show, or a punycode (internationalized) domain. Uses the lint's confusables tables.
 */
export function lookalikeProblem(value: string): string | null {
  const hidden = findHiddenChars(value);
  if (hidden.length > 0) return `“${escapedForm(value)}” has ${hidden.length === 1 ? "a character" : `${hidden.length} characters`} that don't show`;
  const imitation = asciiLookalike(value);
  if (imitation !== null) {
    // The impostors by code point only: the letter itself would read as the real one again.
    const impostors = [...new Set([...value].filter((char) => /[^\x20-\x7e]/.test(char)))]
      .slice(0, 4)
      .map((char) => `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")} for “${asciiSkeleton(char)}”`)
      .join(", ");
    return `“${escapedForm(value)}” is drawn like “${imitation.reads}”: ${impostors}`;
  }
  const mixed = mixedScriptWords(value)[0];
  if (mixed !== undefined) return `“${escapedForm(value)}” mixes ${mixed.scripts.join(" and ")} letters`;
  if (/(^|[.@])xn--/i.test(value)) return `“${value}” uses an internationalized (punycode) domain: check how it really reads`;
  return null;
}

/**
 * How a destination is named everywhere the card names it (the row, the confirm tap, Send, the
 * flags, the outcome; QA R3-003): escaped when it's drawn like something else or hides
 * characters, and an internationalized email domain with its other spelling beside it.
 */
export function shownValue(value: string, { beside = true }: { readonly beside?: boolean } = {}): string {
  const escaped = lookalikeProblem(value) === null ? value : escapedForm(value);
  if (!beside) return escaped;
  const idn = value.includes("@") ? idnBeside(value) : /[^\x00-\x7f]/.test(value) && /^[^\s/@#]+\.[^\s/@#]+$/.test(value) ? domainToAscii(value) : null;
  return idn === null ? escaped : `${escaped} (${idn})`;
}

/** Text from the input shown beside a destination (a display name): hidden characters escaped, never live. */
export const safeText = (value: string): string => (findHiddenChars(value).length > 0 || lookalikeProblem(value) !== null ? escapedForm(value) : value);
