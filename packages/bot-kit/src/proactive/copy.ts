/**
 * The proactive loop's words: the two routines' titles and prompts (what the owner sees on the
 * routine, word for word), the Settings rows and the first-run offer. Owner-facing text lives here
 * so Settings (S5), the first run and the launcher say the same thing. Pure.
 */
import { clockWords } from "./day.ts";
import { MAX_CHECK_INS_PER_DAY } from "./step.ts";

export const BRIEF_TITLE = "Morning brief";
export const CHECK_IN_TITLE = "Check-ins";

/** The placeholder both prompts end with: T3 fills it from the posted body, inside its untrusted-data frame. */
export const FACTS_PLACEHOLDER = "{{body.facts}}";

/** The brief routine's prompt (its `{{body.facts}}` is `briefLines`). */
export const BRIEF_PROMPT = [
  "Write my morning brief from the facts below and, if you can read them, my calendar and mail for today.",
  "- At most six short lines, the most important decision or deadline first. For each thing that waits on me, name the Bot and what it needs.",
  "- Add a meeting or an email only when you can read it now and it matters today, one line each. Before bringing back an older request, look for a later answer: a missing \"done\" doesn't mean I haven't handled it.",
  "- Use only what is below and what you read. Never guess, fill in, or call my day clear when you couldn't see it.",
  "- When the facts show a routine failed or an app is disconnected, say which Bot, what couldn't be checked and what that means for me, without guessing what it would have found.",
  "- Don't mention apps you can't read. Only if the facts say this is the first brief and you can read no calendar, end with one line: connecting a calendar in Connect apps would add meeting prep.",
  "- Send and change nothing. If nothing at all needs me, reply with just NO_REPLY. If you can't write the brief at all, start with [ROUTINE_FAILURE] and the reason.",
  "",
  "Facts from OpenBots:",
  FACTS_PLACEHOLDER,
].join("\n");

/** The check-in routine's prompt (its `{{body.facts}}` is `checkInLines`). */
export const CHECK_IN_PROMPT = [
  "Something can't wait. Tell me in one to three short lines, the most urgent first: what changed, which Bot, and what I should do.",
  "No greeting and no summary of the day, and don't repeat a check-in you already sent unless something changed. Send and change nothing. If none of it needs me any more, reply with just NO_REPLY. If the facts below are missing or unreadable, start with [ROUTINE_FAILURE] and say so.",
  "",
  "What can't wait:",
  FACTS_PLACEHOLDER,
].join("\n");

/** The posted body (T3 renders `{{body.facts}}` from it). */
export const proactiveBody = (kind: "brief" | "check-in", facts: string): string => JSON.stringify({ openbots: 1, kind, facts });

/**
 * The day window as the words need it: when the brief comes (`end`), when check-ins stop (`start`),
 * and whether quiet hours hold pushes. The loop keeps this window whether or not they do (day.ts
 * `dayWindow`), so with quiet hours off the brief still comes at `end`, and the words say a time.
 */
export interface WindowWords {
  readonly start: string;
  readonly end: string;
  readonly quietHoursOn: boolean;
  /** The window's IANA zone (day.ts `DayWindow`): named after a time only when the reader is in another one. */
  readonly zone?: string;
}

/** The zone this code runs in: the reader's, in a browser. */
const localZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

/** One spelling per zone ("Etc/UTC" and "UTC" are the same), or null for one this runtime doesn't know. */
const canonicalZone = (zone: string): string | null => {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
};

/**
 * A wall time of the window as the reader reads it: "7:00 AM", or "7:00 AM UTC" when the window's
 * zone isn't the reader's (qa-3 h-06: a browser in Los Angeles read "Each morning at 7:00 AM" for a
 * brief at 7:00 UTC, 11 PM there). `readerZone`: tests pass one; else this runtime's.
 */
export function windowClock(clock: string, zone: string | undefined, readerZone: string = localZone()): string {
  const words = clockWords(clock);
  const own = zone === undefined ? null : canonicalZone(zone);
  if (own === null || own === canonicalZone(readerZone)) return words;
  const name = new Intl.DateTimeFormat("en-US", { timeZone: own, timeZoneName: "short" }).formatToParts(Date.UTC(2026, 0, 1)).find((part) => part.type === "timeZoneName")?.value;
  return name ? `${words} ${name}` : words;
}

const apart = (hours: number) => (hours === 1 ? "an hour" : `${hours} hours`);

/** Settings rows (S5 builds the page; the launcher's one plain row uses these too). */
export const PROACTIVE_COPY = {
  brief: "Morning brief",
  briefDetail: (window: WindowWords) =>
    window.quietHoursOn
      ? `When quiet hours end (${windowClock(window.end, window.zone)}), a few lines on what needs you today. Nothing on a day with nothing to say.`
      : `Each morning at ${windowClock(window.end, window.zone)}, a few lines on what needs you today. Nothing on a day with nothing to say. Turn on quiet hours to pick another time.`,
  checkIns: "Check-ins",
  /** `hours`: the least time between two messages (Settings' "How often"); the cap is the loop's MAX_CHECK_INS_PER_DAY. */
  checkInsDetail: (window: WindowWords, hours: number, max: number = MAX_CHECK_INS_PER_DAY) =>
    `During the day, a message only when something can't wait: at most ${max} a day, at least ${apart(hours)} apart, ${window.quietHoursOn ? "never in quiet hours" : `only between ${windowClock(window.end, window.zone)} and ${windowClock(window.start, window.zone)}`}.`,
  /** The most automatic runs the two switches add in a day (the launcher's `today.runsAtMost`), against the Bot's cap. */
  // run-copy-ok: the brief and check-ins are routines; their runs count against the daily cap on automatic work.
  runsLine: (runs: number, withBrief: boolean, cap: number) => `${withBrief ? "With the brief, at most" : "At most"} ${runs} run${runs === 1 ? "" : "s"} a day of its ${cap}.`,
  noPrimary: "Star a Bot as primary to get these. It's the one that writes them.",
  offer: "Want a short brief each morning?",
  offerDetail: (window: WindowWords) =>
    `${window.quietHoursOn ? `When your quiet hours end (${windowClock(window.end, window.zone)})` : `Each morning at ${windowClock(window.end, window.zone)}`}, I'll send a few lines: what's waiting on you, what ran overnight and what's coming up. The rest of the day I stay quiet unless something can't wait.`,
  offerYes: "Yes, brief me",
  offerNo: "Not now",
  offerOn: (window: WindowWords) => `Done. Your first brief comes ${window.quietHoursOn ? `when quiet hours end (${windowClock(window.end, window.zone)})` : `at ${windowClock(window.end, window.zone)}`}.`,
} as const;

/** When each routine runs, in the Routines panel's and the chat's words: "Each morning at 7:00 AM", "Every 2 hours, if needed". */
export function proactiveWhen(kind: "brief" | "check-in", options: { readonly end: string; readonly checkInHours: number; readonly zone?: string }): string {
  if (kind === "brief") return `Each morning at ${windowClock(options.end, options.zone)}`;
  return `Every ${options.checkInHours === 1 ? "hour" : `${options.checkInHours} hours`}, if needed`;
}

/**
 * `proactiveWhen` for a routine by its id, from the launcher's view: the brief's or the check-ins'
 * words, else null (not one of them, or the view not read yet). They are webhook routines the
 * launcher fires, so their schedule alone would read as an event routine's.
 */
export function proactiveWhenOf(
  view: {
    readonly routines: { readonly brief: { readonly id: string } | null; readonly checkIns: { readonly id: string } | null };
    readonly settings: { readonly checkInHours: number };
    readonly window: { readonly end: string; readonly zone?: string };
  } | null,
  routineId: string,
): string | null {
  if (view === null) return null;
  const options = { end: view.window.end, checkInHours: view.settings.checkInHours, ...(view.window.zone === undefined ? {} : { zone: view.window.zone }) };
  if (view.routines.brief?.id === routineId) return proactiveWhen("brief", options);
  if (view.routines.checkIns?.id === routineId) return proactiveWhen("check-in", options);
  return null;
}
