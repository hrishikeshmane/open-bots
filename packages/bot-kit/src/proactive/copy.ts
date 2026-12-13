/**
 * The proactive loop's words: the two routines' titles and prompts (what the owner sees on the
 * routine, word for word), the Settings rows and the first-run offer. Owner-facing text lives here
 * so Settings (S5), the first run and the launcher say the same thing. Pure.
 */
import { clockWords } from "./day.ts";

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

/** Settings rows (S5 builds the page; the launcher's one plain row uses these too). */
export const PROACTIVE_COPY = {
  brief: "Morning brief",
  briefDetail: (end: string) => `When quiet hours end (${clockWords(end)}), a few lines on what needs you today. Nothing on a day with nothing to say.`,
  checkIns: "Check-ins",
  checkInsDetail: "During the day, a message only when something can't wait. At most 3 a day, never in quiet hours.",
  noPrimary: "Star a Bot as primary to get these. It's the one that writes them.",
  offer: "Want a short brief each morning?",
  offerDetail: (end: string) => `When your quiet hours end (${clockWords(end)}), I'll send a few lines: what's waiting on you, what ran overnight and what's coming up. The rest of the day I stay quiet unless something can't wait.`,
  offerYes: "Yes, brief me",
  offerNo: "Not now",
  offerOn: "Done. Your first brief comes when quiet hours end.",
} as const;
