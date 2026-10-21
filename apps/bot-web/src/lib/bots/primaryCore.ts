/**
 * The primary Bot's pure parts for bot-web (primary.ts wires them): which Bot holds the star, and
 * what a move of the star does to Look ahead routines. No client, no React.
 */
import { lookAheadSource, primaryBotSlug, type BotRecord } from "@open-bots/bot-kit/bots";
import type { RoutineClockInfo } from "@open-bots/bot-kit/control";

/** The one primary Bot among the directory's records (two stars after a stop half way: the newest). */
export function primarySlugOf(records: ReadonlyArray<Pick<BotRecord, "slug" | "state">>): string | null {
  return primaryBotSlug(records.flatMap((record) => (record.state ? [{ slug: record.slug, primary: record.state.primary, updatedAt: record.state.updatedAt }] : [])));
}

/** The Bot's Look ahead routine (the launcher's clock knows its card), or null. */
export function lookAheadRoutineId(info: RoutineClockInfo | null, slug: string): string | null {
  if (info === null) return null;
  const source = lookAheadSource(slug);
  return Object.entries(info.routines).find(([, entry]) => entry.botId === slug && entry.source === source)?.[0] ?? null;
}

/**
 * What the star's move does to Look ahead routines: off for every Bot that lost it (setEnabled,
 * never a delete). Starring never turns one on by itself: the offer comes back and its Create does.
 */
export function lookAheadToggles(info: RoutineClockInfo | null, unstarred: ReadonlyArray<string>): ReadonlyArray<{ readonly id: string; readonly enabled: false }> {
  return unstarred.flatMap((bot) => {
    const id = lookAheadRoutineId(info, bot);
    return id === null ? [] : [{ id, enabled: false as const }];
  });
}
