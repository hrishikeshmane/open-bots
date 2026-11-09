/**
 * How long a card has waited for you, in words (docs/hld/phone-loop.md §8.3): the server never
 * expires a pending approval, so a card can wait for days, and the card says since when. The push
 * reminders (notify `dueReminders`) use the same words.
 *
 *   sinceText(epoch, now)      "9:14 AM" · "yesterday, 9:14 PM" · "Mon, 9:14 PM" · "Oct 12, 9:14 PM"
 *   waitingSince(iso, now)     "Waiting since 9:14 AM", or null while it has waited under a minute
 *   waitingSinceChangesAt(iso, now)   when that line next reads differently (a card's only timer)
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

/**
 * When `waitingSince` next reads differently (epoch ms), so a card wakes then and not every minute:
 * the line appears once the card has waited `minMs`, then changes only at the zone's midnights
 * ("9:14 AM" → "yesterday, 9:14 AM" → "Mon, 9:14 AM" → "Oct 12, 9:14 AM"). Null: no valid time.
 */
export function waitingSinceChangesAt(createdAt: string | null | undefined, now: number, options: { readonly timeZone?: string; readonly minMs?: number } = {}): number | null {
  const epoch = createdAt ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(epoch)) return null;
  const shows = epoch + (options.minMs ?? 60_000);
  return now < shows ? shows : nextMidnight(now, options.timeZone);
}

/** The zone's next midnight after `now`: its clock now, rolled to the next day, then nudged by an hour across a DST change. */
function nextMidnight(now: number, timeZone?: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(now);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const sinceMidnight = ((get("hour") * 60 + get("minute")) * 60 + get("second")) * 1000 + (now % 1000);
  const today = dayKey(now, timeZone);
  let at = now - sinceMidnight + 86_400_000;
  for (let step = 0; step < 2 && dayKey(at, timeZone) === today; step += 1) at += 3_600_000;
  for (let step = 0; step < 2 && dayKey(at - 3_600_000, timeZone) !== today; step += 1) at -= 3_600_000;
  return at;
}
