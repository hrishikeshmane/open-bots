/**
 * What the proactive loop knows at one look (docs/design/proactive.md "What a brief contains"):
 * the status digest's facts (cards, handoffs, held channel messages, routines and their last runs,
 * the cap's pauses) plus what the primary Bot can read, and nothing else. Every fact has a stable
 * key, so the day record can say what the owner was already told. `factLines` is the text the
 * routine's prompt receives (inside T3's untrusted webhook frame): plain lines, no model wrote them.
 * Pure and dependency-free.
 */
import type { Digest } from "../status/digest.ts";
import { clockWords } from "./day.ts";

export type CardKind = "approval" | "question" | "sign-in";

export interface WaitingCard {
  readonly key: string;
  readonly bot: string;
  readonly chat: string;
  readonly kind: CardKind;
  readonly label: string;
  /** When it started waiting, epoch ms (null: unknown, never counts as waiting long). */
  readonly since: number | null;
}

export interface WaitingCount {
  readonly key: string;
  readonly bot: string;
  readonly count: number;
}

export interface RanRoutine {
  readonly key: string;
  readonly bot: string;
  readonly title: string;
  readonly at: number;
  readonly failed: boolean;
}

export interface TodayRoutine {
  readonly bot: string;
  readonly title: string;
  readonly at: number;
}

export interface PausedBot {
  readonly key: string;
  readonly bot: string;
  readonly cap: number;
}

/**
 * An event a routine's trigger marked urgent. Nothing marks one yet (event triggers have no urgency
 * field, docs/design/proactive.md "Follow-ups"): the slot is here so the bar is whole and tested.
 */
export interface UrgentEvent {
  readonly key: string;
  readonly bot: string;
  readonly title: string;
  readonly at: number;
}

/**
 * A meeting that starts soon and has prep ready. The launcher reads no calendar today (the primary
 * Bot does, in its own turn): the slot is here for when a calendar read lands.
 */
export interface MeetingSoon {
  readonly key: string;
  readonly title: string;
  readonly startsAt: number;
  readonly prepReady: boolean;
}

/** What the primary Bot can read, from its saved grants and the connected apps. */
export interface BotReads {
  readonly calendar: boolean;
  readonly mail: boolean;
}

export interface ProactiveFacts {
  readonly cards: ReadonlyArray<WaitingCard>;
  readonly handoffs: ReadonlyArray<WaitingCount>;
  readonly held: ReadonlyArray<WaitingCount>;
  /** Routine runs since the last quiet hours began (the brief's "overnight"), and failures since. */
  readonly ran: ReadonlyArray<RanRoutine>;
  readonly today: ReadonlyArray<TodayRoutine>;
  readonly paused: ReadonlyArray<PausedBot>;
  readonly urgent: ReadonlyArray<UrgentEvent>;
  readonly meetings: ReadonlyArray<MeetingSoon>;
  readonly reads: BotReads;
}

export const NO_READS: BotReads = Object.freeze({ calendar: false, mail: false });

export const EMPTY_FACTS: ProactiveFacts = Object.freeze({ cards: [], handoffs: [], held: [], ran: [], today: [], paused: [], urgent: [], meetings: [], reads: NO_READS });

/** At most this many lines per section: a brief is a few lines, not a report. */
export const MAX_LINES_PER_SECTION = 6;
/** A label longer than this is cut (a card's label can be a whole command). */
const MAX_LABEL = 100;

const clip = (text: string, max = MAX_LABEL) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
};

const parseAt = (value: string | null | undefined): number | null => {
  if (typeof value !== "string") return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
};

export interface FactsOptions {
  readonly now: number;
  /** The last quiet hours' start, epoch ms: runs after it are "overnight". */
  readonly since: number;
  /** When the current day ends (quiet hours start), epoch ms: "today's routines" stop there. */
  readonly until: number;
  /** The proactive routines' own ids: never facts about themselves. */
  readonly own: ReadonlyArray<string>;
  readonly reads: BotReads;
  readonly urgent?: ReadonlyArray<UrgentEvent>;
  readonly meetings?: ReadonlyArray<MeetingSoon>;
}

/** The digest's routine with the last run's time (collectStatus adds `lastRunAt`). */
type RoutineWithRun = Digest["bots"][number]["routines"][number] & { readonly lastRunAt?: string | null };

/** The facts from the status digest. */
export function factsFromDigest(digest: Pick<Digest, "bots">, options: FactsOptions): ProactiveFacts {
  const own = new Set(options.own);
  const cards: Array<WaitingCard> = [];
  const handoffs: Array<WaitingCount> = [];
  const held: Array<WaitingCount> = [];
  const ran: Array<RanRoutine> = [];
  const today: Array<TodayRoutine> = [];
  const paused: Array<PausedBot> = [];
  for (const bot of digest.bots) {
    for (const card of bot.waiting.cards) {
      cards.push({ key: `card:${card.chatId}:${card.requestId}`, bot: bot.name, chat: card.chat, kind: card.kind, label: clip(card.label), since: parseAt(card.since) });
    }
    if (bot.waiting.handoffs > 0) handoffs.push({ key: `handoffs:${bot.slug}:${bot.waiting.handoffs}`, bot: bot.name, count: bot.waiting.handoffs });
    if (bot.waiting.heldMessages > 0) held.push({ key: `held:${bot.slug}:${bot.waiting.heldMessages}`, bot: bot.name, count: bot.waiting.heldMessages });
    for (const routine of bot.routines as ReadonlyArray<RoutineWithRun>) {
      if (own.has(routine.id)) continue;
      const lastAt = parseAt(routine.lastRunAt);
      if (lastAt !== null && lastAt >= options.since && lastAt <= options.now && (routine.lastRunStatus === "succeeded" || routine.lastRunStatus === "failed")) {
        ran.push({ key: `run:${routine.id}:${lastAt}`, bot: bot.name, title: clip(routine.title, 60), at: lastAt, failed: routine.lastRunStatus === "failed" });
      }
      const next = parseAt(routine.nextRunAt);
      if (routine.enabled && next !== null && next > options.now && next < options.until) today.push({ bot: bot.name, title: clip(routine.title, 60), at: next });
    }
    // The Bot's own word for its newest run beats T3's "succeeded" (a [ROUTINE_FAILURE] reply, a plan limit).
    const last = bot.lastRun;
    const lastAt = parseAt(last?.at);
    if (last !== null && lastAt !== null && lastAt >= options.since && (last.outcome === "failed" || last.outcome === "limit")) {
      const already = ran.find((run) => run.bot === bot.name && Math.abs(run.at - lastAt) < 5 * 60_000);
      if (already === undefined) ran.push({ key: `run:${bot.slug}:${lastAt}`, bot: bot.name, title: clip(last.chat, 60), at: lastAt, failed: true });
      else if (!already.failed) ran[ran.indexOf(already)] = { ...already, failed: true };
    }
    if (bot.runsToday?.paused === true) paused.push({ key: `paused:${bot.slug}`, bot: bot.name, cap: bot.runsToday.cap });
  }
  cards.sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity));
  ran.sort((a, b) => Number(b.failed) - Number(a.failed) || a.at - b.at);
  today.sort((a, b) => a.at - b.at);
  return { cards, handoffs, held, ran, today, paused, urgent: options.urgent ?? [], meetings: options.meetings ?? [], reads: options.reads };
}

/** Every key a set of facts holds (what a brief tells). */
export function factKeys(facts: ProactiveFacts): ReadonlyArray<string> {
  return [...facts.cards, ...facts.handoffs, ...facts.held, ...facts.ran, ...facts.paused, ...facts.urgent, ...facts.meetings].map((fact) => fact.key);
}

/** Whether the facts hold anything the owner would want in a brief (apps the Bot reads count: it may find something there). */
export function factsWorthABrief(facts: ProactiveFacts): boolean {
  return factKeys(facts).length > 0 || facts.today.length > 0 || facts.reads.calendar || facts.reads.mail;
}

const KIND_WORDS: Readonly<Record<CardKind, string>> = { approval: "approval", question: "question", "sign-in": "sign-in" };

/** "2 h", "35 min", "just now". */
export function waitedWords(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} days`;
}

const timeIn = (at: number, zone: string, locale: string) => new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: zone }).format(at);

function capped<T>(items: ReadonlyArray<T>, line: (item: T) => string): ReadonlyArray<string> {
  const shown = items.slice(0, MAX_LINES_PER_SECTION).map((item) => `- ${line(item)}`);
  return items.length > MAX_LINES_PER_SECTION ? [...shown, `- and ${items.length - MAX_LINES_PER_SECTION} more`] : shown;
}

export interface LinesOptions {
  readonly now: number;
  readonly zone: string;
  readonly locale?: string;
  /** The quiet hours' start, as the owner set it ("22:00"): "Ran since 10:00 PM". */
  readonly quietStart: string;
  /** This is the first brief this install sends: the Bot may say once what connecting a calendar adds. */
  readonly firstBrief: boolean;
}

/** The brief's facts as plain lines (the routine prompt's `{{body.facts}}`). Never empty. */
export function briefLines(facts: ProactiveFacts, options: LinesOptions): string {
  const locale = options.locale ?? "en-US";
  const day = new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: options.zone }).format(options.now);
  const lines: Array<string> = [`Now: ${day} (${options.zone}).`];
  const waiting = [
    ...facts.cards.map((card) => `${card.bot}: ${KIND_WORDS[card.kind]} "${card.label}" in ${card.chat}${card.since === null ? "" : `, waiting ${waitedWords(options.now - card.since)}`}`),
    ...facts.handoffs.map((item) => `${item.bot}: ${item.count === 1 ? "a handoff waits" : `${item.count} handoffs wait`} for your Send`),
    ...facts.held.map((item) => `${item.bot}: ${item.count === 1 ? "a channel message is" : `${item.count} channel messages are`} held for you`),
    ...facts.paused.map((item) => `${item.bot}: routines paused, it reached its cap of ${item.cap} runs today`),
  ];
  lines.push(waiting.length === 0 ? "Waiting on you: nothing." : "Waiting on you:", ...capped(waiting, (line) => line));
  const since = clockWords(options.quietStart, locale);
  lines.push(facts.ran.length === 0 ? `Ran since ${since}: nothing.` : `Ran since ${since}:`, ...capped(facts.ran, (run) => `${run.bot} · ${run.title}: ${run.failed ? "failed" : "done"} at ${timeIn(run.at, options.zone, locale)}`));
  lines.push(facts.today.length === 0 ? "Routines later today: none." : "Routines later today:", ...capped(facts.today, (item) => `${timeIn(item.at, options.zone, locale)} ${item.bot} · ${item.title}`));
  const reads = [facts.reads.calendar ? "a calendar" : null, facts.reads.mail ? "mail" : null].filter((item) => item !== null);
  lines.push(reads.length === 0 ? "Apps you can read: no calendar or mail." : `Apps you can read: ${reads.join(" and ")}.`);
  if (options.firstBrief) lines.push("This is the first brief.");
  return lines.join("\n");
}
