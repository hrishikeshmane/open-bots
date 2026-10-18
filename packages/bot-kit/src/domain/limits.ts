/**
 * Text limits with ONE value everywhere: bot-kit's checks, bot-web's inputs and the launcher's
 * BotState validator all read `limits.json` (the launcher in plain JS, from this folder).
 */
import LIMITS from "./limits.json" with { type: "json" };

/** A roster section name (BotState `placement.section`), in UTF-16 units like `maxLength`. */
export const SECTION_MAX: number = LIMITS.sectionMax;
/** A roster tag, the chip by a Bot's name (BotState `placement.label`). */
export const TAG_MAX: number = LIMITS.tagMax;

/** `text` cut to at most `max` UTF-16 units, never inside a surrogate pair. */
export function clipToLength(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}
