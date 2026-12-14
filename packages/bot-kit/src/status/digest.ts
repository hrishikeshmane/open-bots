/**
 * The status and waiting digest (research 28 §5 item 1, after T3 Tots' `t3q.py` overview, waiting
 * and health; ours reads the server through the adapter and the launcher's own state, never a
 * database): per Bot its last run and outcome, what waits on the owner (cards by kind in every
 * chat, held channel messages, handoffs, a reply that hands back), the next routine, today's
 * automatic runs against the cap, and one health word. `GET /v1/status/bots` answers it,
 * `openbots status --bots` prints `digestText` (`--json`: the digest itself).
 */
import type { AttentionInput, ThreadPendingPreview } from "@open-bots/t3-adapter/types";

import { chatWorks } from "../bots/chats.ts";
import { isoAt } from "../chat/format.ts";
import { modelUnavailable } from "../chat/providerErrors.ts";
import { sinceText } from "../chat/waiting.ts";
import { replyMarker } from "../routines/outcome.ts";
import { asksYou } from "../roster/asksYou.ts";
import { freshHandBack, needsYou } from "./needsYou.ts";
import { pendingRequestLabel, summarizeMessage } from "../roster/status.ts";
import { targetLines, terminalSafe, type CardTarget } from "./target.ts";

/** One chat of a Bot as the server's shell lists it, with its newest message when read. */
export interface DigestChat extends AttentionInput {
  readonly id: string;
  /** What the owner calls it: the Bot's name for its home chat, else the chat's title. */
  readonly title: string;
  readonly home: boolean;
  /** The run going in it (T3's shell), for `working`. Optional: fixtures predate it. */
  readonly activeRunId?: string | null;
  readonly latestRunStartedAt?: string | null;
  readonly updatedAt?: string | null;
  readonly lastMessage?: { readonly role: string; readonly text: string; readonly fromUser?: boolean } | null;
  /** What the pending request is about (adapter `pendingPreview`), when it was read. */
  readonly pendingDetail?: ThreadPendingPreview | null;
  /** What the pending approval is about (`cardTarget` on its chat), when it was read: shown on this computer only. */
  readonly pendingTarget?: CardTarget | null;
}

export interface DigestRoutine {
  readonly id: string;
  readonly title: string;
  readonly enabled: boolean;
  readonly nextRunAt: string | null;
  /** "never" | "running" | "succeeded" | "failed" today. */
  readonly lastRunStatus: string;
  /** When it last ran (the proactive brief's "ran since"); absent from older digests. */
  readonly lastRunAt?: string | null;
}

export interface DigestBotInput {
  readonly slug: string;
  readonly name: string;
  /** Its chats: the home chat, side chats, channel chats. */
  readonly chats: ReadonlyArray<DigestChat>;
  readonly routines: ReadonlyArray<DigestRoutine>;
  /** Today's automatic runs against its cap (the limits worker), or null without one. */
  readonly runsToday: { readonly count: number; readonly cap: number; readonly paused: boolean } | null;
  /** Handoffs or answers that wait for the owner's tap (the handoff ledger). */
  readonly handoffsWaiting: number;
  /** Channel messages held for the owner (the channel session was off, or stale until "go"). */
  readonly heldMessages: number;
  /** Cards that stopped waiting today with nobody's answer (the notifier's `stale-request` entries). */
  readonly staleToday?: number;
}

export type CardKind = "approval" | "question" | "sign-in";
/** One word per Bot: what most needs saying. */
export type HealthWord = "failing" | "paused" | "waiting" | "working" | "ok" | "new";
export type RunOutcomeWord = "ok" | "quiet" | "failed" | "limit" | "running" | "stopped";

export interface DigestCard {
  /** The chat it waits in (the owner's name for it) and its id. */
  readonly chat: string;
  readonly chatId: string;
  readonly requestId: string;
  readonly kind: CardKind;
  /** The roster's words for it ("Wants to run a command", "Has a question"). */
  readonly label: string;
  readonly since: string | null;
  /** An approval's command, files or app action (target.ts), or null: what an allow says yes to. */
  readonly target: CardTarget | null;
}

export interface BotDigest {
  readonly slug: string;
  readonly name: string;
  readonly health: HealthWord;
  /**
   * A run of it is at work in some chat (bot-kit bots `chatWorks`: one that only waits on your
   * answer isn't), whatever `health` puts first: automatic work waits for it.
   */
  readonly working: boolean;
  readonly lastRun: { readonly at: string; readonly chat: string; readonly outcome: RunOutcomeWord; readonly line: string } | null;
  readonly waiting: {
    /** Everything that waits on the owner: cards, held messages, handoffs, and a hand-back reply. */
    readonly count: number;
    /** It needs you, by bot-kit status `needsYou` (the push title's and the badges' rule). */
    readonly needsYou: boolean;
    readonly cards: ReadonlyArray<DigestCard>;
    readonly byKind: Readonly<Record<CardKind, number>>;
    readonly handoffs: number;
    readonly heldMessages: number;
    /** The newest chat whose last reply hands the next step back (no card open there). */
    readonly asksYou: { readonly chat: string; readonly chatId: string; readonly line: string } | null;
  };
  readonly nextRoutine: { readonly id: string; readonly title: string; readonly at: string } | null;
  /** Its routines (`openbots routines`), soonest first, paused ones last. */
  readonly routines: ReadonlyArray<DigestRoutine>;
  readonly runsToday: { readonly count: number; readonly cap: number; readonly paused: boolean } | null;
  /** Cards that stopped waiting today unanswered (their run ended, a Stop, a restart): nothing to do now. */
  readonly staleToday: number;
}

export interface Digest {
  readonly version: 1;
  readonly generatedAt: string;
  readonly bots: ReadonlyArray<BotDigest>;
  readonly totals: { readonly bots: number; readonly waiting: number; readonly failing: number };
}

const epoch = (iso: string | null | undefined) => {
  const value = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(value) ? value : null;
};

const cardKind = (kind: string): CardKind => (kind === "user_input" ? "question" : kind === "auth_refresh" ? "sign-in" : "approval");
const ACTIVE = new Set(["preparing", "starting", "queued", "running"]);
const fromOwner = (message: NonNullable<DigestChat["lastMessage"]>) => message.fromUser ?? message.role === "user";

/** The run's outcome in one word, from the chat's status and its last reply's marker. */
function outcomeOf(chat: DigestChat): RunOutcomeWord {
  if (ACTIVE.has(chat.status)) return "running";
  if (chat.status === "failed") return "failed";
  if (chat.status === "interrupted") return "stopped";
  const message = chat.lastMessage;
  if (!message || fromOwner(message)) return "ok";
  const marker = replyMarker(message.text);
  return marker?.kind === "quiet" ? "quiet" : marker?.kind === "failure" ? "failed" : marker?.kind === "limit" ? "limit" : "ok";
}

/** A line from a reply or an error, as the terminal shows it: credentials masked, no control or hidden characters. */
const safeLine = (line: string) => terminalSafe(line, { maxLines: 1, maxChars: 120 }).text;

/** A chat's run line: its error, else its reply's first line (safeLine). */
function runLine(chat: DigestChat): string {
  return safeLine(rawRunLine(chat));
}

function rawRunLine(chat: DigestChat): string {
  if (chat.status === "failed") return modelUnavailable(chat.lastError) ? "Model not available" : chat.lastError ? summarizeMessage(chat.lastError, 90) : "Couldn't reply";
  const message = chat.lastMessage;
  return message && !fromOwner(message) ? summarizeMessage(message.text, 90) : "";
}

export function digestBot(bot: DigestBotInput, options: { readonly now: number; readonly timeZone?: string }): BotDigest {
  const cards: Array<DigestCard> = [];
  for (const chat of bot.chats) {
    const request = chat.pendingRuntimeRequest;
    if (request === null) continue;
    const detail = chat.pendingDetail?.requestId === request.id ? chat.pendingDetail : null;
    const kind = cardKind(request.kind);
    cards.push({ chat: chat.title, chatId: chat.id, requestId: request.id, kind, label: pendingRequestLabel(request.kind, detail), since: request.createdAt ?? null, target: kind === "approval" ? (chat.pendingTarget ?? null) : null });
  }
  const byKind: Record<CardKind, number> = { approval: 0, question: 0, "sign-in": 0 };
  for (const card of cards) byKind[card.kind] += 1;
  // The last run is the newest that ended (one still going has no outcome yet: `working` says it).
  const newest = bot.chats.filter((chat) => epoch(chat.latestRunCompletedAt) !== null).toSorted((a, b) => (epoch(b.latestRunCompletedAt) ?? 0) - (epoch(a.latestRunCompletedAt) ?? 0));
  const last = newest[0] ?? null;
  // A hand-back counts only where no card, run or failure says more, and only the Bot's own reply.
  // …and only while it is fresh (a day: needsYou's rule): a week-old question has gone quiet.
  const asking = newest.find((chat) => freshHandBack(epoch(chat.latestRunCompletedAt), options.now) && chat.pendingRuntimeRequest === null && chat.status !== "failed" && !ACTIVE.has(chat.status) && chat.lastMessage && !fromOwner(chat.lastMessage) && replyMarker(chat.lastMessage.text) === null && asksYou(chat.lastMessage.text));
  const asksYouNow = asking ? { chat: asking.title, chatId: asking.id, line: safeLine(summarizeMessage(asking.lastMessage!.text, 90)) } : null;
  const next = bot.routines
    .filter((routine) => routine.enabled && epoch(routine.nextRunAt) !== null && epoch(routine.nextRunAt)! >= options.now - 60_000)
    .toSorted((a, b) => epoch(a.nextRunAt)! - epoch(b.nextRunAt)!)[0];
  const count = cards.length + bot.heldMessages + bot.handoffsWaiting + (asksYouNow ? 1 : 0);
  const waitsOnYou = needsYou({ cards: cards.length, handoffs: bot.handoffsWaiting, heldMessages: bot.heldMessages, handBackAt: asking ? epoch(asking.latestRunCompletedAt) : null }, options.now);
  const failing = last?.status === "failed" || (last !== null && outcomeOf(last) === "failed") || bot.routines.some((routine) => routine.enabled && routine.lastRunStatus === "failed");
  const health: HealthWord =
    bot.chats.length === 0 ? "new" : failing ? "failing" : bot.runsToday?.paused ? "paused" : waitsOnYou ? "waiting" : bot.chats.some((chat) => ACTIVE.has(chat.status)) ? "working" : "ok";
  return {
    slug: bot.slug,
    name: bot.name,
    health,
    working: bot.chats.some(chatWorks),
    lastRun: last === null ? null : { at: last.latestRunCompletedAt!, chat: last.title, outcome: outcomeOf(last), line: runLine(last) },
    waiting: { count, needsYou: waitsOnYou, cards, byKind, handoffs: bot.handoffsWaiting, heldMessages: bot.heldMessages, asksYou: asksYouNow },
    nextRoutine: next ? { id: next.id, title: next.title, at: next.nextRunAt! } : null,
    routines: bot.routines.toSorted((a, b) => Number(b.enabled) - Number(a.enabled) || (epoch(a.nextRunAt) ?? Infinity) - (epoch(b.nextRunAt) ?? Infinity) || a.title.localeCompare(b.title)),
    runsToday: bot.runsToday,
    staleToday: bot.staleToday ?? 0,
  };
}

export function buildDigest(input: { readonly now: number; readonly timeZone?: string; readonly bots: ReadonlyArray<DigestBotInput> }): Digest {
  const bots = input.bots.map((bot) => digestBot(bot, input)).toSorted((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
  return {
    version: 1,
    generatedAt: isoAt(input.now),
    bots,
    // The Bots that need you, by needsYou (each Bot's `waiting` is built from the same facts).
    totals: { bots: bots.length, waiting: bots.filter((bot) => bot.waiting.needsYou).length, failing: bots.filter((bot) => bot.health === "failing").length },
  };
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** A digest time as the terminal prints it, in the owner's zone ("3:00 AM", "Thu, 3:00 AM", "Oct 29, 3:00 AM"): `status --bots` and `routines` alike. */
export function digestWhen(digest: Pick<Digest, "generatedAt">, options: { readonly now?: number; readonly timeZone?: string; readonly locale?: string } = {}): (iso: string) => string {
  const now = options.now ?? Date.parse(digest.generatedAt);
  return (iso) => sinceText(Date.parse(iso), now, { ...(options.locale ? { locale: options.locale } : {}), ...(options.timeZone ? { timeZone: options.timeZone } : {}) });
}

/** The digest as `openbots status --bots` prints it: one line per Bot, an indented line for what waits. */
export function digestText(digest: Digest, options: { readonly now?: number; readonly timeZone?: string; readonly locale?: string } = {}): string {
  if (digest.bots.length === 0) return "No Bots yet.";
  const when = digestWhen(digest, options);
  const lines: Array<string> = [];
  for (const bot of digest.bots) {
    const parts = [bot.name, bot.health];
    if (bot.lastRun) parts.push(`last worked ${when(bot.lastRun.at)} (${bot.lastRun.outcome})`);
    if (bot.runsToday) parts.push(`${bot.runsToday.count} of ${bot.runsToday.cap} times started on its own today${bot.runsToday.paused ? ", paused" : ""}`);
    if (bot.nextRoutine) parts.push(`next: ${bot.nextRoutine.title} at ${when(bot.nextRoutine.at)}`);
    lines.push(parts.join(" · "));
    const waits: Array<string> = [];
    for (const kind of ["approval", "question", "sign-in"] as const) {
      const mine = bot.waiting.cards.filter((card) => card.kind === kind);
      if (mine.length === 0) continue;
      const first = mine[0]!;
      waits.push(`${plural(mine.length, kind === "sign-in" ? "sign-in" : kind)} (${first.label}${first.since ? `, since ${when(first.since)}` : ""}${first.chat !== bot.name ? `, in ${first.chat}` : ""})`);
    }
    if (bot.waiting.handoffs > 0) waits.push(plural(bot.waiting.handoffs, "handoff"));
    if (bot.waiting.heldMessages > 0) waits.push(plural(bot.waiting.heldMessages, "held channel message"));
    if (bot.waiting.asksYou) waits.push(`its last reply asks you${bot.waiting.asksYou.chat !== bot.name ? ` (in ${bot.waiting.asksYou.chat})` : ""}`);
    if (waits.length > 0) lines.push(`  waits on you: ${waits.join("; ")}`);
    // Each approval with what it would allow (the terminal only): its card id's end names it to `openbots answer`.
    for (const card of bot.waiting.cards) {
      if (card.kind !== "approval") continue;
      lines.push(`  card …${card.requestId.slice(-12)}${card.chat !== bot.name ? ` (in ${card.chat})` : ""}: ${card.label}`);
      if (card.target) lines.push(...targetLines(card.target, "    "));
      else lines.push("    the app shows nothing more about it: answer it there");
    }
    if (bot.staleToday > 0) lines.push(`  ${plural(bot.staleToday, "request")} stopped waiting today before anyone answered`);
  }
  return lines.join("\n");
}
