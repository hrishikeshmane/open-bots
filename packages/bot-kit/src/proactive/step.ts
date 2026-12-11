/**
 * The proactive loop's decisions (docs/design/proactive.md): one pure `proactiveStep` per look,
 * from the time, the owner's switches and window, today's record and the facts, to at most one
 * message (a brief or a check-in) and the record after it. The worker only gathers and sends.
 *
 * A day moves through: quiet (quiet hours: nothing is sent) → due (quiet hours ended, the brief
 * not yet handled) → briefed (sent, quiet: nothing to say, missed: the computer woke too late, or
 * held: a brief within 12 hours already went, after a zone change) → check-ins (0 to
 * MAX_CHECK_INS_PER_DAY, each only when `checkInReasons` finds something) → quiet again.
 *
 * The silence rule (`checkInReasons`): a check-in says something only when something cannot wait,
 * and each thing is told once a day. Quiet days stay quiet: no reason, no message, no model turn.
 * Pure and dependency-free.
 */
import { isoAt } from "../chat/format.ts";
import type { DayNow, DayWindow } from "./day.ts";
import { dayNow } from "./day.ts";
import type { MeetingSoon, ProactiveFacts } from "./facts.ts";
import { factKeys, factsWorthABrief } from "./facts.ts";

/** A card has waited this long before a check-in names it: past the push's 15-minute reminder, before its 2-hour one. */
export const CARD_WAIT_MS = 60 * 60_000;
/** A brief is still a morning brief this long after quiet hours end (a computer that slept through 7:00 and woke at 11). */
export const BRIEF_CATCH_UP_MS = 6 * 60 * 60_000;
/** Never two briefs closer than this, whatever the dates say (a zone change can make a new date at once). */
export const MIN_BRIEF_GAP_MS = 12 * 60 * 60_000;
/** At most this many check-ins a day. */
export const MAX_CHECK_INS_PER_DAY = 3;
/** At least this long between two proactive messages by default (Settings: every 1, 2 or 4 hours). */
export const CHECK_IN_GAP_MS = 2 * 60 * 60_000;
/** A meeting this close, with prep ready, can't wait. */
export const MEETING_SOON_MS = 30 * 60_000;
/** Day records kept (a week and a day: the cost line reads a week). */
export const KEEP_DAYS = 8;

export interface ProactiveSwitches {
  readonly brief: boolean;
  readonly checkIns: boolean;
  /** Hours between two proactive messages (absent: CHECK_IN_GAP_MS). */
  readonly checkInHours?: number;
}

export type BriefOutcome = "sent" | "quiet" | "missed" | "held";

export interface BriefMark {
  readonly outcome: BriefOutcome;
  readonly at: string;
}

export interface CheckInMark {
  readonly at: string;
  readonly reasons: ReadonlyArray<ReasonKind>;
}

/** One day's record (the launcher keeps KEEP_DAYS of them). */
export interface ProactiveDay {
  /** The owner's local date the day started ("YYYY-MM-DD", the window's zone at that time). */
  readonly date: string;
  readonly zone: string;
  readonly brief: BriefMark | null;
  readonly checkIns: ReadonlyArray<CheckInMark>;
  /** Fact keys the owner was told today (in the brief or a check-in): never told twice in a day. */
  readonly told: ReadonlyArray<string>;
}

export type ReasonKind = "card-waiting" | "run-failed" | "cap-paused" | "urgent-event" | "meeting-soon";

export interface Reason {
  readonly kind: ReasonKind;
  readonly key: string;
  readonly line: string;
}

/** Why a reason meets the bar, in the design note's words (also the reason's order: the most urgent first). */
export const REASON_WHY: Readonly<Record<ReasonKind, string>> = {
  "meeting-soon": "A meeting starts within 30 minutes and its prep is ready: later is too late.",
  "card-waiting": "A Bot has been stopped on your answer for over an hour.",
  "run-failed": "Work you set up didn't happen, and you would otherwise find out later.",
  "cap-paused": "A Bot's routines stopped for the rest of the day.",
  "urgent-event": "A routine's trigger you marked urgent fired.",
};

const ORDER: ReadonlyArray<ReasonKind> = ["meeting-soon", "card-waiting", "run-failed", "cap-paused", "urgent-event"];

const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));

/** The silence rule: what in the facts can't wait and wasn't told today, the most urgent first. Empty: say nothing. */
export function checkInReasons(facts: ProactiveFacts, told: ReadonlySet<string>, now: number): ReadonlyArray<Reason> {
  const reasons: Array<Reason> = [];
  const add = (kind: ReasonKind, key: string, line: string) => {
    if (!told.has(key)) reasons.push({ kind, key, line });
  };
  for (const meeting of facts.meetings) {
    if (meetingCannotWait(meeting, now)) add("meeting-soon", meeting.key, `"${meeting.title}" starts in ${minutes(meeting.startsAt - now)} min; prep is ready`);
  }
  for (const card of facts.cards) {
    if (card.since !== null && now - card.since >= CARD_WAIT_MS) add("card-waiting", card.key, `${card.bot} waits on your ${card.kind} "${card.label}" in ${card.chat} (${minutes(now - card.since)} min)`);
  }
  for (const run of facts.ran) if (run.failed) add("run-failed", run.key, `${run.bot} · ${run.title} failed`);
  for (const bot of facts.paused) add("cap-paused", bot.key, `${bot.bot} reached its cap of ${bot.cap} runs; its routines are paused until midnight`);
  for (const event of facts.urgent) add("urgent-event", event.key, `${event.bot}: ${event.title}`);
  return reasons.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

const meetingCannotWait = (meeting: MeetingSoon, now: number) => meeting.prepReady && meeting.startsAt > now && meeting.startsAt - now <= MEETING_SOON_MS;

/** Why the primary Bot can't take a message right now (the worker reads it), or null: it can. */
export type TargetBlock =
  /** No Bot is primary: nobody speaks. */
  | "no-primary"
  /** The routine isn't there yet, or the owner paused it (T3's switch, the cap's pause). */
  | "routine-off"
  /** The cap on automatic work has no room left for this Bot today. */
  | "cap"
  /** The owner is in a conversation with the Bot (a run, a message in the last minutes, typing): wait for a pause. */
  | "busy";

export interface StepInput {
  readonly now: number;
  readonly switches: ProactiveSwitches;
  readonly window: DayWindow;
  /** The newest stored day (any date), or null. */
  readonly day: ProactiveDay | null;
  /** The last brief sent, epoch ms (any day), or null. */
  readonly lastBriefAt: number | null;
  /** Whether this install ever sent a brief (the first one may mention what a calendar adds). */
  readonly everBriefed: boolean;
  readonly facts: ProactiveFacts;
  readonly brief: TargetBlock | null;
  readonly checkIn: TargetBlock | null;
}

export type Wait =
  | "off"
  | "quiet-hours"
  | "no-primary"
  | "routine-off"
  | "cap"
  | "busy"
  | "daily-cap"
  | "too-soon"
  | "nothing-meets-the-bar"
  | "handled";

export type Send =
  | { readonly kind: "brief"; readonly keys: ReadonlyArray<string>; readonly firstBrief: boolean }
  | { readonly kind: "check-in"; readonly reasons: ReadonlyArray<Reason> };

export interface StepOutput {
  /** The day record after this look (store it). */
  readonly day: ProactiveDay;
  /** At most one message to send now (then `markSent`), or null. */
  readonly send: Send | null;
  /** Why nothing is sent (null when `send` is set). */
  readonly wait: Wait | null;
  readonly at: DayNow;
}

const freshDay = (at: DayNow, zone: string): ProactiveDay => ({ date: at.date, zone, brief: null, checkIns: [], told: [] });

const lastMessageAt = (day: ProactiveDay): number | null => {
  const times = [...(day.brief?.outcome === "sent" ? [Date.parse(day.brief.at)] : []), ...day.checkIns.map((mark) => Date.parse(mark.at))].filter(Number.isFinite);
  return times.length === 0 ? null : Math.max(...times);
};

/** One look's decision. */
export function proactiveStep(input: StepInput): StepOutput {
  const at = dayNow(input.now, input.window);
  const day = input.day !== null && input.day.date === at.date ? input.day : freshDay(at, input.window.zone);
  const iso = isoAt(input.now);
  const done = (wait: Wait, next: ProactiveDay = day): StepOutput => ({ day: next, send: null, wait, at });
  if (!input.switches.brief && !input.switches.checkIns) return done("off");
  if (at.phase === "quiet") return done("quiet-hours");

  // A brief the owner paused (its routine's switch) or nobody can send (no primary Bot) doesn't hold
  // check-ins back; it stays unhandled, so a resume inside the catch-up window still sends it.
  const briefPending = input.switches.brief && day.brief === null && input.brief !== "routine-off" && input.brief !== "no-primary";
  if (briefPending) {
    const mark = (outcome: BriefOutcome) => done("handled", { ...day, brief: { outcome, at: iso } });
    if (input.now - at.startedAt > BRIEF_CATCH_UP_MS) return mark("missed");
    if (input.lastBriefAt !== null && input.now - input.lastBriefAt < MIN_BRIEF_GAP_MS) return mark("held");
    if (!factsWorthABrief(input.facts) && input.everBriefed) return mark("quiet");
    if (input.brief !== null) return done(input.brief);
    return { day, send: { kind: "brief", keys: factKeys(input.facts), firstBrief: !input.everBriefed }, wait: null, at };
  }

  if (!input.switches.checkIns) return done(input.switches.brief && day.brief === null && input.brief !== null ? input.brief : "handled");
  if (day.checkIns.length >= MAX_CHECK_INS_PER_DAY) return done("daily-cap");
  const last = lastMessageAt(day);
  const gap = input.switches.checkInHours === undefined ? CHECK_IN_GAP_MS : input.switches.checkInHours * 3_600_000;
  if (last !== null && input.now - last < gap) return done("too-soon");
  const reasons = checkInReasons(input.facts, new Set(day.told), input.now);
  if (reasons.length === 0) return done("nothing-meets-the-bar");
  if (input.checkIn !== null) return done(input.checkIn);
  return { day, send: { kind: "check-in", reasons }, wait: null, at };
}

/** The day after a send went through (the routine took it): recorded, its facts told. */
export function markSent(day: ProactiveDay, send: Send, now: number): ProactiveDay {
  const at = isoAt(now);
  const told = [...new Set([...day.told, ...(send.kind === "brief" ? send.keys : send.reasons.map((reason) => reason.key))])];
  return send.kind === "brief"
    ? { ...day, brief: { outcome: "sent", at }, told }
    : { ...day, checkIns: [...day.checkIns, { at, reasons: [...new Set(send.reasons.map((reason) => reason.kind))] }], told };
}

/** The stored days with `day` in place of its date's, the newest KEEP_DAYS. */
export function withDay(days: ReadonlyArray<ProactiveDay>, day: ProactiveDay): ReadonlyArray<ProactiveDay> {
  return [...days.filter((other) => other.date !== day.date), day].sort((a, b) => a.date.localeCompare(b.date)).slice(-KEEP_DAYS);
}

/** The check-in's facts as plain lines (the routine prompt's `{{body.facts}}`). */
export function checkInLines(reasons: ReadonlyArray<Reason>): string {
  return reasons.map((reason) => `- ${reason.line}`).join("\n");
}
