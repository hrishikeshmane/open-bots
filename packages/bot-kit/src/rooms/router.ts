/**
 * The RoomRouter (handoffs-rooms.md "Rooms phase 1 (v0.5)", R4, R7, R9): a pure state machine over
 * a room's router state. The launcher's room host feeds it events (an owner message, a turn that
 * finished, Stop, Resume) and does what it returns: append the log lines (it is the log's only
 * writer), wake one member, interrupt one.
 *
 *   - no mention: the lead answers; `@Name`s: those members, in mention order, one turn each;
 *   - one member at a time; a new owner message waits for the exchange in progress;
 *   - rounds = 2: a round-1 reply may hand off once, to a member of this room, at most
 *     `maxPerOwnerMessage` (2) per owner message, one handoff turn per member; round 2 can't;
 *   - `NO_REPLY` passes; a Bot's `@Name` is never read (only blocks are);
 *   - the budget is checked before every wake; spent accumulates from finished turns (a turn
 *     counted once, an unreadable one at the estimate: Fable rooms r1 change 3);
 *   - Stop: paused first, the running turn interrupted and kept as `stopped` (what it says later is
 *     logged, never routed), the rest dropped and logged.
 */
import { quietReply } from "../routines/outcome.ts";
import type { RoomBotMember, RoomBudget, RoomChain, RoomEventCode, RoomMessageKind, RoomState, RoomTurn } from "../domain/room.ts";
import { roomReplyHandoff } from "./block.ts";

export type RouterState = RoomState["router"];

/** What a turn that couldn't be read costs at least (and at most the largest turn today, if larger). */
export const MIN_TURN_ESTIMATE = 20_000;
/**
 * A room's daily token budget. Every token counts (cache reads too: the honest number, as the app
 * shows usage elsewhere): a one-line reply of a real Claude Bot is about 19k, so the default is
 * about 50 wakes a day (v0.5 QA).
 */
export const DEFAULT_ROOM_BUDGET = 1_000_000;
export const MIN_ROOM_BUDGET = 10_000;
export const MAX_ROOM_BUDGET = 10_000_000;
/** "1M", "250k": a budget as Room settings › Usage and New room write it. */
export const budgetLabel = (tokens: number): string => (tokens >= 1_000_000 && tokens % 1_000_000 === 0 ? `${tokens / 1_000_000}M` : `${Math.round(tokens / 1000).toLocaleString("en-US")}k`);
/** Six Bots: with the two handoffs a message may lead to, 8 turns, inside the 12 a chain holds (domain/room.ts). */
export const MAX_ROOM_BOTS = 6;
export const MIN_ROOM_BOTS = 2;
export const MAX_ROOMS = 8;
/** Turns in a row whose tokens couldn't be read before the room pauses (security review M3). */
export const MAX_ESTIMATED_IN_ROW = 2;
export const USAGE_PAUSE_TEXT = "Couldn't read what this group chat used, so it paused.";
export const MAX_QUEUED_MESSAGES = 20;
export const ROOM_ROUNDS = 2;

export interface RouterContext {
  /** The room's Bots, in roster order. */
  readonly members: ReadonlyArray<{ readonly slug: string; readonly mentionName: string; readonly role: RoomBotMember["role"] }>;
  /** Display names by slug (cards and refusals), falling back to the mention name. */
  readonly names?: ReadonlyMap<string, string>;
  /** The owner's day, YYYY-MM-DD. */
  readonly today: string;
  readonly budget: number;
  readonly maxHandoffs: number;
  /** Unreadable turns in a row before the room pauses (MAX_ESTIMATED_IN_ROW; the launcher's dev mode may raise it). */
  readonly maxEstimatedInRow?: number;
  /** Settings' Pause handoffs (or a switch that can't be read: fail closed): no member's block asks another (research 25 §6.5). */
  readonly handoffsPaused?: boolean;
}

export type LogAuthor = { readonly kind: "owner" } | { readonly kind: "bot"; readonly slug: string } | { readonly kind: "system" };

export interface LogDraft {
  /** Set for the owner's message and a reply (the caller minted it); the host mints the rest. */
  readonly id?: string;
  readonly kind: RoomMessageKind;
  readonly author: LogAuthor;
  readonly text: string;
  readonly mentions?: ReadonlyArray<string>;
  readonly causation: { readonly rootId: string; readonly round: number; readonly parentId?: string };
  readonly source?: { readonly threadId: string; readonly runId?: string };
  readonly handoff?: { readonly from: string; readonly to: string; readonly task: string };
  readonly event?: { readonly code: RoomEventCode; readonly slug?: string; readonly dropped?: ReadonlyArray<string> };
}

export interface RouterStep {
  readonly router: RouterState;
  readonly log: ReadonlyArray<LogDraft>;
  /** The member to wake now (the host delivers it), or null. */
  readonly wake: RoomTurn | null;
  /** The running turn to interrupt (Stop room), or null. */
  readonly interrupt: RoomTurn | null;
  /** Set when an owner message was refused (nothing changed): what the composer says. */
  readonly refused?: string;
}

export const leadOf = (members: RouterContext["members"]): string | null => members.find((member) => member.role === "lead")?.slug ?? members[0]?.slug ?? null;
const nameOf = (ctx: RouterContext, slug: string): string => ctx.names?.get(slug) ?? ctx.members.find((member) => member.slug === slug)?.mentionName ?? slug;
const maxTurns = (ctx: RouterContext): number => ctx.members.length + ctx.maxHandoffs;

/** The budget on `today`: a new day starts at zero. */
export function budgetToday(budget: RoomBudget | undefined, today: string): RoomBudget {
  return budget !== undefined && budget.day === today ? budget : { day: today, spent: 0, largest: 0, estimated: 0, estimatedInRow: budget?.estimatedInRow ?? 0, runs: [], turns: [] };
}

/**
 * What one more turn is likely to cost (the composer's "about 95k" before a send): the median of
 * the turns read whole today, else MIN_TURN_ESTIMATE (a real one-line reply is about 19k).
 */
export function wakeEstimate(budget: RoomBudget | undefined): number {
  const turns = [...(budget?.turns ?? [])].sort((a, b) => a - b);
  if (turns.length === 0) return MIN_TURN_ESTIMATE;
  const middle = Math.floor(turns.length / 2);
  return Math.round(turns.length % 2 === 1 ? turns[middle]! : (turns[middle - 1]! + turns[middle]!) / 2);
}

/** What an unreadable turn counts as: the largest turn today, at least MIN_TURN_ESTIMATE. */
export const turnEstimate = (budget: RoomBudget): number => Math.max(MIN_TURN_ESTIMATE, budget.largest);

/**
 * `budget` with one finished turn added (once per run id). `tokens` null: unreadable, the estimate.
 * `partial`: `tokens` is only a lower bound (a stopped, failed or timed-out turn: round-4 review),
 * so the larger of it and the estimate counts; a number was read, so it isn't counted toward the
 * two-in-a-row pause.
 */
export function addTurn(budget: RoomBudget, runId: string | null | undefined, tokens: number | null, partial = false): RoomBudget {
  if (typeof runId === "string" && budget.runs.includes(runId)) return budget;
  const readable = typeof tokens === "number" && Number.isFinite(tokens) && tokens >= 0;
  const read = readable ? Math.round(tokens) : 0;
  const cost = !readable ? turnEstimate(budget) : partial ? Math.max(read, turnEstimate(budget)) : read;
  return {
    ...budget,
    spent: budget.spent + cost,
    largest: readable ? Math.max(budget.largest, read) : budget.largest,
    estimated: budget.estimated + (readable && cost === read ? 0 : 1),
    estimatedInRow: readable ? 0 : (budget.estimatedInRow ?? 0) + 1,
    runs: typeof runId === "string" ? [...budget.runs, runId].slice(-200) : budget.runs,
    turns: readable && !partial ? [...(budget.turns ?? []), read].slice(-200) : (budget.turns ?? []),
  };
}

export const overBudget = (router: RouterState, ctx: RouterContext): boolean => budgetToday(router.budget, ctx.today).spent >= ctx.budget;

const event = (code: RoomEventCode, text: string, causation: LogDraft["causation"], slug?: string): LogDraft => ({
  kind: "event",
  author: { kind: "system" },
  text,
  causation,
  event: slug === undefined ? { code } : { code, slug },
});

function startChain(rootId: string, mentions: ReadonlyArray<string>, ctx: RouterContext): RoomChain {
  const lead = leadOf(ctx.members);
  const known = mentions.filter((slug) => ctx.members.some((member) => member.slug === slug));
  const order = known.length > 0 ? [...new Set(known)] : lead !== null ? [lead] : [];
  return {
    rootId: rootId as RoomChain["rootId"],
    pending: order.map((slug, index) => ({ id: `${rootId}-${index + 1}`, slug: slug as RoomTurn["slug"], round: 1, cause: known.length > 0 ? "mention" : "lead" })),
    current: null,
    turnsUsed: 0,
    handoffs: 0,
    handedTo: [],
    replies: [],
    seq: order.length,
  };
}

const budgetPauseText = (ctx: RouterContext) => `This group chat used its ${Math.round(ctx.budget / 1000)}k tokens for today.`;
const budgetRefusal = (ctx: RouterContext) => `${budgetPauseText(ctx)} Raise its budget to keep going.`;

/**
 * Wakes the next member when nothing runs, the room isn't paused and the budget allows. A message
 * whose last turn reached the budget pauses the room right then (v0.5 QA bug 6), not on the next send.
 */
function advance(router: RouterState, ctx: RouterContext, log: Array<LogDraft>): { router: RouterState; wake: RoomTurn | null } {
  let state = router;
  let ended: RoomChain | null = null;
  for (;;) {
    if (state.state !== "active") return { router: state, wake: null };
    const chain = state.chain;
    if (chain !== null && chain.current !== null) return { router: state, wake: null };
    if (chain !== null && chain.pending.length === 0) {
      ended = chain;
      state = { ...state, chain: null };
      continue;
    }
    if (chain === null) {
      const [next, ...rest] = state.queue;
      if (next === undefined) {
        if (ended !== null && overBudget(state, ctx)) {
          log.push(event("budget", budgetPauseText(ctx), { rootId: ended.rootId, round: 0 }));
          return { router: { ...state, state: "paused", pausedReason: "budget" }, wake: null };
        }
        return { router: state, wake: null };
      }
      state = { ...state, queue: rest, chain: startChain(next.id, next.mentions, ctx) };
      continue;
    }
    if (overBudget(state, ctx)) {
      log.push(event("budget", budgetPauseText(ctx), { rootId: chain.rootId, round: chain.pending[0]!.round }));
      return { router: { ...state, state: "paused", pausedReason: "budget" }, wake: null };
    }
    const [turn, ...pending] = chain.pending;
    return { router: { ...state, chain: { ...chain, pending, current: turn!, turnsUsed: chain.turnsUsed + 1 } }, wake: turn! };
  }
}

/** Whether an owner message can be taken now, and if not, why (the composer's line). */
export function ownerRefusal(router: RouterState, ctx: RouterContext): string | null {
  if (router.state === "archived") return "This group chat is closed.";
  if (router.state === "paused" && router.pausedReason === "members") return "Add a Bot to keep this group chat going.";
  if (router.state === "paused" && router.pausedReason === "store") return USAGE_PAUSE_TEXT;
  if (router.state === "paused" && router.pausedReason === "usage") return `${USAGE_PAUSE_TEXT} Resume it from its card in the chat.`;
  if (overBudget(router, ctx)) return budgetRefusal(ctx);
  if (ctx.members.length < MIN_ROOM_BOTS) return "Add a Bot to keep this group chat going.";
  if (router.queue.length >= MAX_QUEUED_MESSAGES) return "Too many messages are waiting. Let the group chat catch up.";
  return null;
}

/**
 * The owner wrote. `mentions`: resolved slugs (scanMentions). A stopped room resumes; a closed room
 * or one short of Bots refuses (nothing logged), and so does a budget pause (its card is up, the
 * composer off). Over its budget while active (a budget lowered below today's spend) the message
 * waits in the queue and the room pauses with the same card: Raise and resume sends it (QA MVP: it
 * was refused, a toast over the composer and no card).
 */
export function onOwnerMessage(router: RouterState, input: { readonly id: string; readonly text: string; readonly mentions: ReadonlyArray<string> }, ctx: RouterContext): RouterStep {
  const refused = ownerRefusal(router, ctx);
  const mentions = input.mentions.filter((slug) => ctx.members.some((member) => member.slug === slug));
  const log: Array<LogDraft> = [{ id: input.id, kind: "owner", author: { kind: "owner" }, text: input.text, mentions, causation: { rootId: input.id, round: 0 } }];
  const budgetPaused = router.state === "paused" && router.pausedReason === "budget";
  if (refused !== null && refused === budgetRefusal(ctx) && !budgetPaused && ctx.members.length >= MIN_ROOM_BOTS && router.queue.length < MAX_QUEUED_MESSAGES) {
    const queue = [...router.queue, { id: input.id as RoomChain["rootId"], mentions: mentions as Array<RoomTurn["slug"]> }];
    const budget = budgetToday(router.budget, ctx.today);
    // A turn still running (or a stopped one finishing) ends first: its end pauses the room, card and all.
    // A stopped room goes on as a write after Stop does, so that end reaches the budget check (review r-mvp-polish).
    if (router.chain?.current) {
      const { pausedReason: _reason, ...rest } = router;
      const going = router.state === "paused" && router.pausedReason === "stopped" ? { ...rest, state: "active" as const } : router;
      return { router: { ...going, budget, queue }, log, wake: null, interrupt: null };
    }
    log.push(event("budget", budgetPauseText(ctx), { rootId: input.id, round: 0 }));
    return { router: { ...router, budget, state: "paused", pausedReason: "budget", queue }, log, wake: null, interrupt: null };
  }
  if (refused !== null) return { router, log: [], wake: null, interrupt: null, refused };
  let state: RouterState = { ...router, budget: budgetToday(router.budget, ctx.today) };
  if (state.state === "paused") {
    const { pausedReason: _reason, ...rest } = state;
    state = { ...rest, state: "active" };
  }
  state = state.chain === null ? { ...state, chain: startChain(input.id, mentions, ctx) } : { ...state, queue: [...state.queue, { id: input.id as RoomChain["rootId"], mentions: mentions as Array<RoomTurn["slug"]> }] };
  const next = advance(state, ctx, log);
  return { router: next.router, log, wake: next.wake, interrupt: null };
}

export type TurnOutcome =
  /** The member replied: `text` is its final message, `replyId` the log id minted for it. */
  | { readonly kind: "replied"; readonly text: string; readonly replyId: string; readonly threadId?: string }
  /** It didn't answer within the reply timeout (the host interrupted it). */
  | { readonly kind: "timeout" }
  /** It couldn't be woken or stopped with an error: `reason` for the room. */
  | { readonly kind: "failed"; readonly reason: string }
  /** The host didn't wake it (its cap on automatic work, full notes, an isolation plan cut short): `reason`. */
  | { readonly kind: "skipped"; readonly reason: string };

/**
 * A turn ended. `turnId` must be the running turn's (anything else changes nothing). `runId` and
 * `tokens` count it against the budget once (`tokens` null: unreadable, so the estimate; no run:
 * nothing).
 */
export function onTurnFinished(
  router: RouterState,
  input: { readonly turnId: string; readonly outcome: TurnOutcome; readonly runId?: string | null; readonly tokens?: number | null; readonly partial?: boolean; readonly threadId?: string },
  ctx: RouterContext,
): RouterStep {
  const chain = router.chain;
  const turn = chain?.current ?? null;
  if (chain === null || turn === null || turn.id !== input.turnId) return { router, log: [], wake: null, interrupt: null };
  const log: Array<LogDraft> = [];
  let budget = budgetToday(router.budget, ctx.today);
  if (input.runId !== undefined && input.runId !== null) budget = addTurn(budget, input.runId, input.tokens ?? null, input.partial === true);
  const causation = { rootId: chain.rootId, round: turn.round };
  const name = nameOf(ctx, turn.slug);
  const outcome = input.outcome;
  const sourceThread = outcome.kind === "replied" && outcome.threadId !== undefined ? outcome.threadId : input.threadId;
  const source = sourceThread !== undefined ? { threadId: sourceThread, ...(input.runId ? { runId: input.runId } : {}) } : undefined;
  // Every turn that ran carries its run (a pass, a failure, a timeout too): a round-2 one is the Bot's automatic work (L2).
  const ran = (draft: LogDraft): LogDraft => (source?.runId !== undefined ? { ...draft, source } : draft);

  if (turn.stopped === true) {
    if (outcome.kind === "replied" && quietReply(outcome.text) === null && outcome.text.trim() !== "") {
      log.push({ id: outcome.replyId, kind: "reply", author: { kind: "bot", slug: turn.slug }, text: outcome.text, causation, ...(source ? { source } : {}) });
      log.push(ran(event("late", `${name}'s reply arrived after you stopped the group chat, so it went to no one.`, causation, turn.slug)));
    }
    // A message the owner wrote after the stop waited for this turn to end: it goes now.
    const step = advance({ ...router, budget, chain: null }, ctx, log);
    return { router: step.router, log, wake: step.wake, interrupt: null };
  }

  let next: RoomChain = { ...chain, current: null };
  if (outcome.kind === "replied") {
    const quiet = quietReply(outcome.text);
    if (quiet !== null || outcome.text.trim() === "") {
      log.push(ran(event("passed", `${name} had nothing to add.`, causation, turn.slug)));
    } else {
      log.push({ id: outcome.replyId, kind: "reply", author: { kind: "bot", slug: turn.slug }, text: outcome.text, causation: turn.parentId ? { ...causation, parentId: turn.parentId } : causation, ...(source ? { source } : {}) });
      next = { ...next, replies: [...next.replies, outcome.replyId as RoomChain["rootId"]].slice(-12) };
      const members = ctx.members.map((member) => ({ slug: member.slug, mentionName: member.mentionName, name: nameOf(ctx, member.slug) }));
      const block = roomReplyHandoff(outcome.text, { from: turn.slug, members });
      // In plain words (design review 7): what the Bot wanted, why it didn't happen, never the block's parse error.
      const refuse = (text: string, code: "refused" | "rounds" = "refused") => log.push(event(code, text, { ...causation, parentId: outcome.replyId }, turn.slug));
      const toName = block?.ok ? nameOf(ctx, block.to) : null;
      if (block !== null) {
        if (turn.round >= ROOM_ROUNDS) refuse(`${name} wanted to hand this on. Each message gets two rounds, so write again to keep going.`, "rounds");
        else if (!block.ok && block.code === "nested") refuse(`${name}'s reply quoted a handoff, so nobody else was asked.`);
        else if (!block.ok) refuse(`${name} wanted to hand this on, but ${block.code === "files" ? "files can't be handed over in a group chat yet" : block.code === "unknown-bot" ? "the Bot it named isn't in this group chat" : block.code === "self" ? "it named itself" : "OpenBots couldn't read who to ask"}, so nobody else was asked.`);
        else if (ctx.handoffsPaused === true) refuse(`${name} wanted to ask ${toName}, but handoffs are paused, so nobody else was asked.`);
        else if (next.handoffs >= ctx.maxHandoffs) refuse(`${name} wanted to ask ${toName} too, but this message already asked ${ctx.maxHandoffs === 1 ? "one Bot" : `${ctx.maxHandoffs === 2 ? "two" : ctx.maxHandoffs} Bots`}.`);
        else if (next.handedTo.includes(block.to as RoomTurn["slug"])) refuse(`${toName} was already asked about this message.`);
        else if (next.turnsUsed + next.pending.length >= maxTurns(ctx)) refuse(`${name} wanted to ask ${toName}, but this message used all its turns.`);
        else {
          const seq = next.seq + 1;
          const handed: RoomTurn = {
            id: `${chain.rootId}-${seq}`,
            slug: block.to as RoomTurn["slug"],
            round: turn.round + 1,
            cause: "handoff",
            parentId: outcome.replyId as RoomChain["rootId"],
            handoff: { from: turn.slug, task: block.task, context: block.context },
          };
          log.push({ kind: "handoff", author: { kind: "bot", slug: turn.slug }, text: block.task, causation: { ...causation, parentId: outcome.replyId }, handoff: { from: turn.slug, to: block.to, task: block.task } });
          next = { ...next, seq, handoffs: next.handoffs + 1, handedTo: [...next.handedTo, block.to as RoomTurn["slug"]], pending: [...next.pending, handed] };
        }
      }
    }
  } else if (outcome.kind === "timeout") {
    log.push(ran(event("timeout", `${name} didn't answer.`, causation, turn.slug)));
  } else if (outcome.kind === "failed") {
    log.push(ran(event("failed", outcome.reason, causation, turn.slug)));
  } else {
    log.push(event("skipped", outcome.reason, causation, turn.slug));
  }
  // Spend that can't be read is never zero, and never for long: two estimated turns in a row pause the room (R9, I12).
  if ((budget.estimatedInRow ?? 0) >= (ctx.maxEstimatedInRow ?? MAX_ESTIMATED_IN_ROW)) {
    log.push(event("usage", USAGE_PAUSE_TEXT, causation));
    return { router: { ...router, budget, chain: next, state: "paused", pausedReason: "usage" }, log, wake: null, interrupt: null };
  }
  const step = advance({ ...router, budget, chain: next }, ctx, log);
  return { router: step.router, log, wake: step.wake, interrupt: null };
}

/** Stop room: paused first; the running turn interrupted and kept as stopped; the rest dropped, each queued owner message logged. */
export function onStop(router: RouterState, ctx: RouterContext): RouterStep {
  if (router.state === "paused" && router.pausedReason === "stopped") return { router, log: [], wake: null, interrupt: null };
  const chain = router.chain;
  const rootId = chain?.rootId ?? router.queue[0]?.id ?? null;
  const log: Array<LogDraft> = [];
  // One line says it all (design review 4): who won't answer, what wasn't sent, how to go on.
  if (rootId !== null) {
    const line = event("stopped", stoppedText(ctx, [...(chain?.current ? [chain.current.slug] : []), ...(chain?.pending ?? []).map((turn) => turn.slug)], router.queue.length), { rootId, round: chain?.current?.round ?? 0 });
    // The messages it dropped, so the feed draws them as not sent (qa-2 c-06).
    log.push(router.queue.length === 0 ? line : { ...line, event: { ...line.event!, dropped: router.queue.map((queued) => queued.id) } });
  }
  const current = chain?.current ?? null;
  const stopped = current === null ? null : { ...current, stopped: true };
  return {
    router: { ...router, state: "paused", pausedReason: "stopped", queue: [], chain: stopped === null ? null : { ...chain!, pending: [], current: stopped } },
    log,
    wake: null,
    interrupt: stopped,
  };
}

/** "Stopped. Writer and Editor won't answer. Your next message wasn't sent. Write again to go on." */
function stoppedText(ctx: RouterContext, slugs: ReadonlyArray<string>, queued: number): string {
  const names = [...new Set(slugs)].map((slug) => nameOf(ctx, slug));
  const who = names.length === 0 ? "" : ` ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`} won't answer.`;
  const unsent = queued === 0 ? "" : queued === 1 ? " Your next message wasn't sent." : ` Your next ${queued} messages weren't sent.`;
  return `Stopped.${who}${unsent} Write again to go on.`;
}

/** Resume (the details' Resume, or after the budget was raised): refused while over budget or short of Bots. */
export function onResume(router: RouterState, ctx: RouterContext): RouterStep {
  if (router.state !== "paused") return { router, log: [], wake: null, interrupt: null };
  if (router.pausedReason === "members" && ctx.members.length < MIN_ROOM_BOTS) return { router, log: [], wake: null, interrupt: null, refused: "Add a Bot to keep this group chat going." };
  if (overBudget(router, ctx)) return { router, log: [], wake: null, interrupt: null, refused: budgetRefusal(ctx) };
  const { pausedReason: _reason, ...paused } = router;
  // A resume after a usage pause starts the count again.
  const rest = router.pausedReason === "usage" && paused.budget ? { ...paused, budget: { ...paused.budget, estimatedInRow: 0 } } : paused;
  const log: Array<LogDraft> = [];
  const rootId = router.chain?.rootId ?? null;
  if (rootId !== null) log.push(event("resumed", "The group chat is going again.", { rootId, round: 0 }));
  const step = advance({ ...rest, state: "active" }, ctx, log);
  return { router: step.router, log, wake: step.wake, interrupt: null };
}

/**
 * A new day in the owner's zone lifts a budget pause (the card's "It starts again tomorrow"): the
 * room is active with today's budget, ready for the next message. What the pause held (a turn still
 * to come, a queued message) is dropped and said once: nothing runs unattended on yesterday's ask.
 * Anything else, or the same day: unchanged.
 */
export function onNewDay(router: RouterState, ctx: RouterContext): RouterStep {
  const none = { router, log: [], wake: null, interrupt: null };
  if (router.state !== "paused" || router.pausedReason !== "budget" || router.budget === undefined || router.budget.day === ctx.today) return none;
  const { pausedReason: _reason, ...paused } = router;
  const rootId = router.chain?.rootId ?? router.queue[0]?.id ?? null;
  const held = (router.chain?.pending.length ?? 0) > 0 || router.queue.length > 0;
  const log: Array<LogDraft> =
    rootId === null ? [] : [event("resumed", held ? "A new day: this group chat's budget starts again. What waited didn't go, so write again to go on." : "A new day: this group chat's budget starts again.", { rootId, round: 0 })];
  return { router: { ...paused, state: "active", chain: null, queue: [], budget: budgetToday(router.budget, ctx.today) }, log, wake: null, interrupt: null };
}

/** Pauses for a reason that isn't the owner's (the store can't be read, a Bot left): nothing new wakes. */
export function onPause(router: RouterState, reason: "budget" | "members" | "store"): RouterState {
  return { ...router, state: "paused", pausedReason: reason };
}

/** Wakes what is due when nothing runs (the room host's tick: a queued message, a pending turn). */
export function onAdvance(router: RouterState, ctx: RouterContext): RouterStep {
  if (router.state !== "active" || router.chain?.current) return { router, log: [], wake: null, interrupt: null };
  if (router.chain === null && router.queue.length === 0) return { router, log: [], wake: null, interrupt: null };
  const log: Array<LogDraft> = [];
  const step = advance(router, ctx, log);
  return { router: step.router, log, wake: step.wake, interrupt: null };
}

/** A fresh router: active, nothing queued, today's budget empty. */
export function newRouter(today: string): RouterState {
  return { state: "active", cursor: null, queue: [], chain: null, budget: budgetToday(undefined, today) };
}

/** Who is working now (the feed's pending row), or null. */
export const workingTurn = (router: RouterState): RoomTurn | null => (router.chain?.current?.stopped === true ? null : (router.chain?.current ?? null));
