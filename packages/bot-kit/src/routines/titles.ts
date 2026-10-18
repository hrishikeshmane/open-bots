/**
 * A routine's title as every surface draws it (rows, the dialog, chat chips, the pause card and
 * chips, the palette, pushes): bot-kit's `stripHiddenChars` (bidi overrides and isolates,
 * zero-width and format characters, tag characters, stray controls; the cleaning Bot names and
 * pushes get), on one line. Routines come from T3, which takes any title: the owner's own T3 web,
 * scripts, or an agent where its schedule tools are allowed (Bots' are denied), so this is defense
 * in depth. Pure.
 */
import { stripHiddenChars } from "../bots/hidden.ts";

export const UNTITLED_ROUTINE = "Untitled routine";

/** The title without hidden characters, on one line (empty stays empty): what the form saves. */
export function cleanRoutineTitle(title: string | null | undefined): string {
  return stripHiddenChars(title ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/** "qa3 hid\u202Eden\u200B title" (as escapes) → "qa3 hidden title"; empty after cleaning → "Untitled routine". */
export function routineTitle(title: string | null | undefined): string {
  const clean = cleanRoutineTitle(title);
  return clean === "" ? UNTITLED_ROUTINE : clean;
}
