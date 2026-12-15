/**
 * What an unfolded routine group calls each of its runs (ChatsSection's `RoutineGroup`): when it
 * ran, "Today 6:29 PM" or "Oct 15 7:30 AM" (with the year when it isn't this one). Two runs in the
 * same minute would read alike, so only then their times show seconds ("Today 6:29:05 PM"), and
 * runs in the same second as well say which they were, oldest first ("Today 6:29:05 PM · 2nd run").
 */

import { appLocale } from "@open-bots/bot-kit/locale";

const DAY: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
const MINUTE: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
const SECOND: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit", second: "2-digit" };

/** When one run ran, to the minute (or the second). */
export function runWhen(iso: string, nowMs: number, { seconds = false }: { readonly seconds?: boolean } = {}): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "Routine run";
  const today = new Date(nowMs);
  const time = at.toLocaleTimeString(appLocale(), seconds ? SECOND : MINUTE);
  if (at.toDateString() === today.toDateString()) return `Today ${time}`;
  return `${at.toLocaleDateString(appLocale(), { ...DAY, ...(at.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) })} ${time}`;
}

/** "1st", "2nd", "3rd", "4th", … "11th", "12th", "13th", "21st". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th"}`;
}

/** The local minute (or second) a time falls in, as the headings show it; null for no time. */
function slot(iso: string, seconds: boolean): string | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return [at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes(), ...(seconds ? [at.getSeconds()] : [])].join("-");
}

const countBy = (keys: ReadonlyArray<string | null>): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>();
  for (const key of keys) if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
};

/** Each run's heading, in the order given (`ats`: when each ran, ISO). */
export function runHeadings(ats: ReadonlyArray<string>, nowMs: number): ReadonlyArray<string> {
  const minutes = ats.map((iso) => slot(iso, false));
  const perMinute = countBy(minutes);
  const secondsOf = ats.map((iso) => slot(iso, true));
  const perSecond = countBy(secondsOf);
  // Within one second: which run each was, oldest first (the list's own order breaks a tie).
  const order = new Map<number, number>();
  const bySecond = new Map<string, Array<number>>();
  ats.forEach((_, index) => {
    const key = secondsOf[index] ?? null;
    if (key !== null && (perSecond.get(key) ?? 0) > 1) bySecond.set(key, [...(bySecond.get(key) ?? []), index]);
  });
  for (const indexes of bySecond.values()) {
    indexes.toSorted((a, b) => Date.parse(ats[a]!) - Date.parse(ats[b]!) || a - b).forEach((index, place) => order.set(index, place + 1));
  }
  return ats.map((iso, index) => {
    const minute = minutes[index] ?? null;
    const shared = minute !== null && (perMinute.get(minute) ?? 0) > 1;
    const heading = runWhen(iso, nowMs, { seconds: shared });
    const place = order.get(index);
    // run-copy-ok: a routine's runs ("Today 6:29:05 PM · 2nd run").
    return place === undefined ? heading : `${heading} · ${ordinal(place)} run`;
  });
}
