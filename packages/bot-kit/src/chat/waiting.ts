/**
 * How long a card has waited for you, in words (docs/hld/phone-loop.md §8.3): the server never
 * expires a pending approval, so a card can wait for days, and the card says since when. The push
 * reminders (notify `dueReminders`) use the same words.
 *
 *   sinceText(epoch, now)      "9:14 AM" · "yesterday, 9:14 PM" · "Mon, 9:14 PM" · "Oct 12, 9:14 PM"
 *   waitingSince(iso, now)     "Waiting since 9:14 AM", or null while it has waited under a minute
 */
import { dayCaption, dayKey, formatClock, isoAt } from "./format.ts";

export interface SinceOptions {
  readonly locale?: string;
  readonly timeZone?: string;
}

export function sinceText(epoch: number, now: number, options: SinceOptions = {}): string {
  const clock = formatClock(isoAt(epoch), options.locale, options.timeZone) ?? "";
  if (dayKey(epoch, options.timeZone) === dayKey(now, options.timeZone)) return clock;
  const day = dayCaption(epoch, now, options.locale, options.timeZone);
  return `${day === "Yesterday" ? "yesterday" : day.length > 3 && /^[A-Z][a-z]+day$/.test(day) ? day.slice(0, 3) : day}, ${clock}`;
}

/** The card's line, once it has waited `minMs` (a minute): a card that just arrived needs none. */
export function waitingSince(createdAt: string | null | undefined, now: number, options: SinceOptions & { readonly minMs?: number } = {}): string | null {
  const epoch = createdAt ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(epoch) || now - epoch < (options.minMs ?? 60_000)) return null;
  return `Waiting since ${sinceText(epoch, now, options)}`;
}
