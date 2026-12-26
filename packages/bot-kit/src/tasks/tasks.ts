/**
 * The Tasks page (docs/design/tasks.md), from what the browser already holds: across every Bot,
 * what waits on you (oldest first), what is working (oldest first) and what finished today in the
 * person's zone (newest first), plus the soonest routine still due today. Pure: the page, the
 * sidebar's Tasks row and the tab's badge all read `waitingCount` from here, so they agree.
 *
 *   buildTasks(input)   { waiting, working, done, next, waitingCount }
 *
 * One decision is one row: an answer that waits for the owner's Send is shown once, on the Bot that
 * wrote it (where its push opens), naming the Bot it is for (handoffs `botsWaitingOnOwner` agrees).
 */
import type { AttentionInput, ChatQuestion, ThreadPendingPreview } from "@open-bots/t3-adapter/types";

import { dayKey, epochOf } from "../chat/format.ts";
import { CODEX_BOTS_INSTANCE_ID } from "../control/index.ts";
import type { HandoffRecord } from "../handoffs/record.ts";
import { replyMarker } from "../routines/outcome.ts";
import { deriveAttention } from "../roster/attention.ts";
import { waitingCards } from "../roster/cards.ts";
import { freshHandBack } from "../status/needsYou.ts";
import { pendingRequestLabel, rosterStatus, statusLine, summarizeMessage, threadFailureAction, type RosterThread } from "../roster/status.ts";
import { repliesAskYou } from "../roster/view.ts";

/** A chat as T3's shell lists it (an adapter `ThreadSummary` fits). */
export interface TaskChat extends AttentionInput {
  readonly id: string;
  readonly projectId: string;
  readonly title?: string;
  readonly activeRunId?: string | null;
  readonly latestRunStartedAt?: string | null;
  /** The newest user-role message (the person, a routine or a wake; ISO), when the shell says. */
  readonly latestUserMessageAt?: string | null;
  readonly helperOf?: string | null;
  /** The provider instance it runs on (a sign-in failure names who to sign in to). */
  readonly model?: { readonly instanceId: string } | null;
}

/** A chat's newest message (the adapter's `ThreadPreview`), when the browser has read it. */
export interface TaskPreview {
  readonly role: string;
  readonly text: string;
  readonly at: string | null;
  readonly fromUser: boolean;
  readonly streaming: boolean;
  readonly pending?: ThreadPendingPreview | null;
}

export interface TaskBot {
  readonly slug: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly homeThreadId: string | null;
}

/** A routine as the server lists it (the adapter's `RoutineView` fits). */
export interface TaskRoutine {
  readonly id: string;
  readonly title: string;
  readonly projectId: string;
  readonly threadId: string | null;
  readonly enabled: boolean;
  readonly nextRunAt: string | null;
  readonly lastRunAt: string | null;
  /** "never" | "running" | "succeeded" | "failed". */
  readonly lastRunStatus: string;
}

export interface TasksInput {
  readonly now: number;
  /** The person's zone (the routines' clock): "today" starts at its midnight. */
  readonly timeZone?: string;
  readonly bots: ReadonlyArray<TaskBot>;
  readonly chats: ReadonlyArray<TaskChat>;
  /** A chat's newest message: undefined while unknown, null when it has none. */
  readonly preview?: (threadId: string) => TaskPreview | null | undefined;
  /** The handoff ledger's open records, or null when it can't be read. */
  readonly handoffs?: ReadonlyArray<HandoffRecord> | null;
  /** Channel messages held for the owner, by Bot slug. */
  readonly held?: ReadonlyMap<string, number>;
  readonly routines?: ReadonlyArray<TaskRoutine>;
  /** The group chat a seat chat belongs to (rooms), by chat id. */
  readonly roomOf?: (threadId: string) => { readonly slug: string; readonly name: string } | null;
  /**
   * Cards held out of sight for now (by request id): a new card waits as long as the chat and the
   * sidebar keep it hidden (roster `holdRows`, `SELF_ANSWER_GRACE_MS`), since the Bot's level may
   * answer it first. Held cards are neither listed nor counted.
   */
  readonly heldCards?: ReadonlySet<string>;
  /** A Bot's name as its row shows it (bot-web `botName`); the slug when unknown. */
  readonly nameOf?: (slug: string) => string;
  /**
   * This page can't reach the computer (chat `computerUnreachable`): nothing is listed under
   * Working (the shell is the last one heard; the run may have ended), and a chat that was at work
   * is not listed as done either. Waiting and Done stand.
   */
  readonly unreachable?: boolean;
  /** Who each provider instance signs in with ("Claude", "Codex"; chat `signInName`), by instance id. */
  readonly signInNames?: Readonly<Record<string, string>>;
  /**
   * A turn of the Claude Bots that Claude refused for its sign-in, as the launcher read it by Claude
   * Code's own code (`BotsProviderInfo.signInRefused`): when (ISO) and the Bots' instance. Null or
   * absent while no refusal stands (it clears on a turn that works or a new sign-in).
   */
  readonly signInRefused?: { readonly at: string; readonly instanceId: string } | null;
}

/**
 * "signed-out": a run that failed because the provider refused the sign-in (its chat's card asks
 * to sign in again): it needs the person, whether or not they saw it, until a later run answers.
 */
export type WaitingKind = "question" | "approval" | "sign-in" | "signed-out" | "handoff" | "answer" | "held" | "hand-back" | "failed";

interface TaskBase {
  /** Stable across rebuilds: the row's React key and the list's focus memory. */
  readonly key: string;
  /** The Bot it is about. */
  readonly slug: string;
  /** The chat it opens, or null for the Bot's home chat. */
  readonly threadId: string | null;
  readonly room: { readonly slug: string; readonly name: string } | null;
  /** The row's one line. */
  readonly line: string;
  /** When it started waiting, working or finished (epoch ms), or null when unknown. */
  readonly at: number | null;
}

export interface WaitingTask extends TaskBase {
  readonly kind: WaitingKind;
  /** The card's request (questions, approvals, sign-ins): `?card=` and the in-place answers. */
  readonly requestId: string | null;
  /** The other Bot of a handoff or an answer. */
  readonly other: string | null;
  /** What the pending request is about, when read: a question's options, an approval's call. */
  readonly detail: ThreadPendingPreview | null;
  /** A "signed-out" row's Settings row, where its Sign in lands (the chat card's link). */
  readonly signInRow?: "claude" | "codex";
}

export interface WorkingTask extends TaskBase {
  /** The run a Stop interrupts, or null when there is none to stop. */
  readonly runId: string | null;
  /** A routine runs there now. */
  readonly routineId: string | null;
}

/** "stopped": cut short by a Stop (the chat's run ended `interrupted`), never a reply that finished. */
export type DoneOutcome = "ok" | "quiet" | "failed" | "stopped";

export interface DoneTask extends TaskBase {
  readonly routineId: string | null;
  readonly outcome: DoneOutcome;
  /** Finished since the person last looked at its chat. */
  readonly unread: boolean;
}

export interface NextTask {
  readonly slug: string;
  readonly routineId: string;
  readonly title: string;
  readonly at: number;
}

export interface Tasks {
  readonly waiting: ReadonlyArray<WaitingTask>;
  readonly working: ReadonlyArray<WorkingTask>;
  readonly done: ReadonlyArray<DoneTask>;
  readonly next: NextTask | null;
  /** Waiting's rows: the number the page and the sidebar's Tasks row show. */
  readonly waitingCount: number;
  /**
   * The Bots that need you, by status `needsYou`'s rule (a card, a handoff or answer, a held message,
   * a hand-back; a failure is not counted): the badge's number, the same one the launcher puts on a
   * push ("3 Bots need you") and on the app's icon. Derived from Waiting's own rows.
   */
  readonly botsWaiting: number;
}

const ACTIVE = new Set(["preparing", "starting", "queued", "running"]);
/** A chat whose latest run finished with a reply (not a failure, not cut short, not at work). */
const ANSWERED = new Set(["completed", "idle"]);
/** A run that ended before it finished: a Stop (`interrupted`) or a restart (`cancelled`, the server's recovery). */
const STOPPED = new Set(["interrupted", "cancelled"]);
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Oldest first; an unknown time last, so an arrival never lands above what you are reading. */
const oldestFirst = (a: { at: number | null; key: string }, b: { at: number | null; key: string }) =>
  (a.at ?? Infinity) - (b.at ?? Infinity) || a.key.localeCompare(b.key);
const newestFirst = (a: { at: number | null; key: string }, b: { at: number | null; key: string }) => (b.at ?? 0) - (a.at ?? 0) || a.key.localeCompare(b.key);

/** A card's kind as the page groups it. */
function cardKind(kind: string): "question" | "approval" | "sign-in" {
  return kind === "user_input" ? "question" : kind === "auth_refresh" ? "sign-in" : "approval";
}

/** The card's line: a question's own words when read, else the roster's words for it. */
function cardLine(request: NonNullable<AttentionInput["pendingRuntimeRequest"]>, detail: ThreadPendingPreview | null): string {
  const question = detail?.questions?.[0];
  if (cardKind(request.kind) === "question" && question) return summarizeMessage(question.question || question.header, 200) || "Has a question";
  return pendingRequestLabel(request.kind, detail);
}

/** A chat runs at work (not only waiting on your answer), by the roster's attention rule. */
function works(chat: TaskChat): boolean {
  if (chat.pendingRuntimeRequest !== null) return false;
  const state = deriveAttention(chat).state;
  return state === "working" || state === "thinking";
}

/** How far the launcher's refused frame may sit outside a run's start and end and still be that run's (its own reading's slack). */
const REFUSED_BEFORE_START_MS = 1_000;
const REFUSED_AFTER_END_MS = 60_000;

/**
 * The chat's failure is the provider refusing the sign-in: as its card says, by T3's class and code
 * (roster `threadFailureAction`, the sidebar's reading), or because the launcher read Claude's own
 * refusal code inside this run of the Claude Bots. Never for a failure T3 classed as the network's
 * unless its code is a sign-in's.
 */
function signedOut(thread: RosterThread & Pick<TaskChat, "latestRunStartedAt" | "latestRunCompletedAt">, refused: TasksInput["signInRefused"]): boolean {
  if (threadFailureAction(thread) === "sign-in") return true;
  if (!refused || thread.model?.instanceId !== refused.instanceId || thread.lastErrorClass === "transport_error") return false;
  const at = epochOf(refused.at);
  const started = epochOf(thread.latestRunStartedAt);
  const ended = epochOf(thread.latestRunCompletedAt);
  return at !== null && started !== null && ended !== null && at >= started - REFUSED_BEFORE_START_MS && at <= ended + REFUSED_AFTER_END_MS;
}

/**
 * A signed-out row's one line: the routine whose run it was (the row's name is the Bot's), and who
 * to sign in to. Not the chat card's "then try again": the row's own Try again is its chip that
 * opens the chat, where the card's Try again is (TasksPage).
 */
export function signedOutLine(routine: string | null, provider: string | null): string {
  const who = provider ?? "your provider";
  return routine === null ? `Sign in to ${who} again.` : `${routine} couldn't run: sign in to ${who} again.`;
}

export function buildTasks(input: TasksInput): Tasks {
  const { now } = input;
  const today = dayKey(now, input.timeZone);
  const isToday = (epoch: number | null) => epoch !== null && dayKey(epoch, input.timeZone) === today;
  const preview = input.preview ?? (() => undefined);
  const nameOf = (slug: string) => input.nameOf?.(slug)?.trim() || input.bots.find((bot) => bot.slug === slug)?.name || "another Bot";
  const room = (threadId: string) => input.roomOf?.(threadId) ?? null;
  const byProject = new Map<string, TaskBot>();
  for (const bot of input.bots) if (bot.projectId !== null) byProject.set(bot.projectId, bot);
  const known = new Set(input.bots.map((bot) => bot.slug));
  const homeOf = new Map(input.bots.map((bot) => [bot.slug, bot.homeThreadId] as const));
  const chatOf = (slug: string, threadId: string | null) => (threadId === null || threadId === homeOf.get(slug) ? null : threadId);
  const chats = input.chats.filter((chat) => !chat.helperOf && byProject.has(chat.projectId));
  // A later run of the same Bot, in any of its chats, that finished and answered: the sign-in works again.
  const answeredSince = (failed: TaskChat, bot: TaskBot) => {
    const at = epochOf(failed.latestRunCompletedAt) ?? -Infinity;
    return chats.some((other) => other !== failed && byProject.get(other.projectId) === bot && ANSWERED.has(other.status) && (epochOf(other.latestRunCompletedAt) ?? -Infinity) > at);
  };
  const routines = input.routines ?? [];
  // The routine whose run failed in a chat: one that failed after firing there when that run began.
  const failedRoutineIn = (chat: TaskChat) => {
    const started = epochOf(chat.latestRunStartedAt);
    if (started === null) return null;
    const home = byProject.get(chat.projectId)?.homeThreadId;
    return (
      routines.find((routine) => {
        const at = epochOf(routine.lastRunAt);
        return routine.lastRunStatus === "failed" && (routine.threadId === chat.id || (routine.threadId === null && chat.id === home)) && at !== null && at >= started - 60_000;
      }) ?? null
    );
  };

  const waiting: Array<WaitingTask> = [];
  const busy = new Set<string>();
  // The cards: the same rule the sidebar's marks read (roster `waitingCards`).
  for (const card of waitingCards({ bots: input.bots, chats, roomOf: input.roomOf, heldCards: input.heldCards })) {
    busy.add(card.chat.id);
    if (card.held) continue;
    const { request, chat } = card;
    const read = preview(chat.id)?.pending ?? null;
    const detail = read?.requestId === request.id ? read : null;
    waiting.push({ key: `card:${request.id}`, kind: cardKind(request.kind), slug: card.slug, threadId: chatOf(card.slug, chat.id), room: card.room, line: cardLine(request, detail), at: epochOf(request.createdAt), requestId: request.id, other: null, detail });
  }
  for (const chat of chats) {
    if (busy.has(chat.id)) continue;
    const bot = byProject.get(chat.projectId)!;
    const attention = deriveAttention(chat);
    const message = preview(chat.id);
    const thread: RosterThread = { ...chat, updatedAt: chat.latestRunCompletedAt ?? "", lastMessage: message === undefined ? undefined : message && { role: message.role, text: message.text, fromUser: message.fromUser } };
    // A run that failed on the sign-in needs the person until a later run of that Bot answers, seen
    // or not: its line is the chat card's own words, and it lands where the card's Sign in does.
    if (chat.status === "failed" && signedOut(thread, input.signInRefused) && !answeredSince(chat, bot)) {
      const instanceId = chat.model?.instanceId ?? "";
      // The sign-in is read by T3's class and code or by the launcher's reading (signedOut); the row says it in its own words.
      const line = signedOutLine(failedRoutineIn(chat)?.title ?? null, input.signInNames?.[instanceId] ?? null);
      waiting.push({ key: `signed-out:${chat.id}`, kind: "signed-out", slug: bot.slug, threadId: chatOf(bot.slug, chat.id), room: room(chat.id), line, at: epochOf(chat.latestRunCompletedAt), requestId: null, other: null, detail: null, signInRow: instanceId === CODEX_BOTS_INSTANCE_ID ? "codex" : "claude" });
      busy.add(chat.id);
      continue;
    }
    // A failure nobody has looked at yet (the sidebar's red mark): it needs a Try again.
    if (attention.state === "failed" && rosterStatus(attention) === "error") {
      waiting.push({ key: `failed:${chat.id}`, kind: "failed", slug: bot.slug, threadId: chatOf(bot.slug, chat.id), room: room(chat.id), line: statusLine(thread, attention), at: epochOf(chat.latestRunCompletedAt), requestId: null, other: null, detail: null });
      busy.add(chat.id);
    }
  }

  // The ledger: one row per decision. A handoff waits in its sender's chat; an answer on the Bot that wrote it.
  for (const record of input.handoffs ?? []) {
    if (record.state === "awaiting-owner" && known.has(record.source.botId)) {
      waiting.push({ key: `handoff:${record.id}`, kind: "handoff", slug: record.source.botId, threadId: chatOf(record.source.botId, record.source.threadId), room: null, line: `Wants to hand off to ${nameOf(record.target.botId)}`, at: epochOf(record.updatedAt) ?? epochOf(record.createdAt), requestId: null, other: record.target.botId, detail: null });
    } else if (record.state === "answer-awaiting-owner" && known.has(record.target.botId)) {
      const where = record.delivery?.threadId ?? record.target.threadId;
      waiting.push({ key: `answer:${record.id}`, kind: "answer", slug: record.target.botId, threadId: chatOf(record.target.botId, where), room: null, line: `Wrote an answer for ${nameOf(record.source.botId)}. Send it back?`, at: epochOf(record.updatedAt) ?? epochOf(record.createdAt), requestId: null, other: record.source.botId, detail: null });
    }
  }

  for (const bot of input.bots) {
    const held = input.held?.get(bot.slug) ?? 0;
    if (held > 0) waiting.push({ key: `held:${bot.slug}`, kind: "held", slug: bot.slug, threadId: null, room: null, line: `${plural(held, "message")} held for you`, at: null, requestId: null, other: null, detail: null });
    // A reply in its home chat that hands the next step back (a day at most): the badge's old rule.
    const home = bot.homeThreadId === null ? null : (chats.find((chat) => chat.id === bot.homeThreadId) ?? null);
    const message = home ? preview(home.id) : null;
    if (home && message && !message.streaming && !busy.has(home.id) && !works(home)) {
      const at = epochOf(message.at);
      if (freshHandBack(at, now) && repliesAskYou({ ...home, updatedAt: home.latestRunCompletedAt ?? "", lastMessage: { role: message.role, text: message.text, fromUser: message.fromUser } })) {
        waiting.push({ key: `hand-back:${home.id}`, kind: "hand-back", slug: bot.slug, threadId: null, room: null, line: summarizeMessage(message.text, 200), at, requestId: null, other: null, detail: null });
        busy.add(home.id);
      }
    }
  }

  // The routine at work in a chat: one T3 says is running there, or one that fired there when this run began.
  const routineIn = (chat: TaskChat) => {
    const started = epochOf(chat.latestRunStartedAt);
    const here = routines.filter((routine) => routine.threadId === chat.id || (routine.threadId === null && chat.id === byProject.get(chat.projectId)?.homeThreadId));
    return here.find((routine) => routine.lastRunStatus === "running") ?? here.find((routine) => started !== null && (epochOf(routine.lastRunAt) ?? -Infinity) >= started - 60_000) ?? null;
  };
  const working: Array<WorkingTask> = [];
  for (const chat of chats) {
    if (busy.has(chat.id) || !works(chat)) continue;
    // Not said to be at work, nor finished: its routine's row waits too.
    busy.add(chat.id);
    if (input.unreachable === true) continue;
    const bot = byProject.get(chat.projectId)!;
    const routine = routineIn(chat);
    const message = preview(chat.id);
    const words = message && !message.fromUser && message.role !== "user" && message.streaming ? summarizeMessage(message.text, 200) : "";
    const line = routine ? routine.title : words || deriveAttention(chat).label || "Working…";
    working.push({ key: `working:${chat.id}`, slug: bot.slug, threadId: chatOf(bot.slug, chat.id), room: room(chat.id), line, at: epochOf(chat.latestRunStartedAt) ?? epochOf(routine?.lastRunAt), runId: chat.activeRunId ?? null, routineId: routine?.id ?? null });
  }

  const done: Array<DoneTask> = [];
  const explained = new Set<string>();
  const firedIn = (routine: TaskRoutine) => routine.threadId ?? byProject.get(routine.projectId)?.homeThreadId ?? null;
  for (const routine of routines) {
    const at = epochOf(routine.lastRunAt);
    if (!isToday(at) || (routine.lastRunStatus !== "succeeded" && routine.lastRunStatus !== "failed")) continue;
    const bot = byProject.get(routine.projectId);
    if (!bot) continue;
    const threadId = routine.threadId ?? bot.homeThreadId;
    const chat = threadId === null ? null : (chats.find((candidate) => candidate.id === threadId) ?? null);
    // The chat's latest run (and so its newest reply) is this routine's only when it started at or
    // after the routine fired, no other routine fired there since, and nobody wrote there since: an
    // earlier routine's own outcome is not in the shell, so its row claims none.
    const nothingSince = chat !== null && (epochOf(chat.latestUserMessageAt) ?? -Infinity) <= at! + 60_000;
    const latest = nothingSince && (epochOf(chat!.latestRunStartedAt) ?? 0) >= at! - 60_000 && !routines.some((other) => other !== routine && firedIn(other) === threadId && (epochOf(other.lastRunAt) ?? -Infinity) > at!);
    if (chat !== null && latest) explained.add(chat.id);
    // Its chat waits on you or is at work, and nobody wrote there since it fired: that run is this
    // routine's, or this routine's waits behind it (T3 says "succeeded" once it is queued). Not done
    // yet either way; the chat's own row says why.
    if (chat !== null && busy.has(chat.id) && nothingSince) continue;
    const message = latest && chat ? preview(chat.id) : undefined;
    const marker = message && !message.fromUser ? replyMarker(message.text) : null;
    const outcome: DoneOutcome = routine.lastRunStatus === "failed" || marker?.kind === "failure" || (latest && chat?.status === "failed") ? "failed" : latest && chat !== null && STOPPED.has(chat.status) ? "stopped" : marker?.kind === "quiet" ? "quiet" : "ok";
    const unread = latest && chat !== null && deriveAttention(chat).unread;
    done.push({ key: `routine:${routine.id}`, slug: bot.slug, threadId: chatOf(bot.slug, threadId), room: null, line: routine.title, at, routineId: routine.id, outcome, unread });
  }
  for (const chat of chats) {
    const at = epochOf(chat.latestRunCompletedAt);
    if (busy.has(chat.id) || explained.has(chat.id) || !isToday(at) || ACTIVE.has(chat.status)) continue;
    const bot = byProject.get(chat.projectId)!;
    const message = preview(chat.id);
    const attention = deriveAttention(chat);
    const failed = chat.status === "failed";
    const marker = message && !message.fromUser && message.role !== "user" ? replyMarker(message.text) : null;
    const line = failed ? statusLine({ ...chat, updatedAt: chat.latestRunCompletedAt ?? "", lastMessage: message === undefined ? undefined : message && { role: message.role, text: message.text, fromUser: message.fromUser } }, attention) : message && !message.fromUser && message.role !== "user" && marker === null ? summarizeMessage(message.text, 200) : "";
    // A Stop (or a restart) ends the run before it finished: it reads as stopped, as the chat's own fold does.
    const outcome: DoneOutcome = failed || marker?.kind === "failure" ? "failed" : STOPPED.has(chat.status) ? "stopped" : marker?.kind === "quiet" ? "quiet" : "ok";
    done.push({ key: `done:${chat.id}`, slug: bot.slug, threadId: chatOf(bot.slug, chat.id), room: room(chat.id), line, at, routineId: null, outcome, unread: attention.unread });
  }

  const next =
    routines
      .flatMap((routine): Array<NextTask> => {
        const at = epochOf(routine.nextRunAt);
        const bot = byProject.get(routine.projectId);
        return routine.enabled && bot && at !== null && at >= now && isToday(at) ? [{ slug: bot.slug, routineId: routine.id, title: routine.title, at }] : [];
      })
      .toSorted((a, b) => a.at - b.at || a.routineId.localeCompare(b.routineId))[0] ?? null;

  const sortedWaiting = waiting.toSorted(oldestFirst);
  const botsWaiting = new Set(sortedWaiting.filter((task) => task.kind !== "failed").map((task) => task.slug)).size;
  return { waiting: sortedWaiting, working: working.toSorted(oldestFirst), done: done.toSorted(newestFirst), next, waitingCount: sortedWaiting.length, botsWaiting };
}

// ---- what may be answered on the row itself ---------------------------------------------------------

/**
 * The longest command or path Allow once may show on a row: it must fit the narrowest row (390 wide)
 * whole, in the mono font, with no ellipsis. Measured: that box is 282px wide at 390 (page 12px in,
 * row 12px in, the 36px face and its 12px gap, the code's 6px padding each side); JetBrains Mono at
 * 12px is 7.2px a character, so 39 fit; 36 leaves room for a wider fallback font. scripts/qa/tasks-e2e.ts
 * checks a command of exactly this length is not clipped at 390.
 */
export const ALLOW_IN_PLACE_MAX = 36;
/** At most this many files for an in-place Allow of a file edit, one per line. */
export const ALLOW_IN_PLACE_FILES = 3;

/** Plain printable ASCII and nothing else: no newline, tab, escape, bidi or zero-width character can hide part of it. */
const SHOWN_WHOLE = /^[\x20-\x7e]+$/;
const shownWhole = (text: string, max: number) => text.length > 0 && text.length <= max && text === text.trim() && SHOWN_WHOLE.test(text);

/**
 * The lines an in-place Allow once says yes to, each shown whole on the row, or null when the row
 * cannot show all of it (then it offers Open only: the chat's card shows everything). A command
 * of one line of plain characters up to `ALLOW_IN_PLACE_MAX`; a file edit of up to
 * `ALLOW_IN_PLACE_FILES` such paths. Never an app call, a web call, an MCP form or a batch.
 * Characters are refused, never stripped: what is shown is exactly what is allowed.
 */
export function allowInPlaceLines(detail: ThreadPendingPreview | null | undefined): ReadonlyArray<string> | null {
  const tool = detail?.tool;
  if (!detail || detail.requestKind === "mcp-elicitation" || detail.web || (detail.alike ?? 1) > 1 || !tool) return null;
  if (tool.kind === "command") return !tool.workspacePreparation && shownWhole(tool.command, ALLOW_IN_PLACE_MAX) ? [tool.command] : null;
  if (tool.kind === "file_change") {
    const paths = tool.paths.length > 0 ? tool.paths : [tool.fileName];
    return paths.length <= ALLOW_IN_PLACE_FILES && paths.every((path) => shownWhole(path, ALLOW_IN_PLACE_MAX)) ? paths : null;
  }
  return null;
}

/** A question, an option's label and its description, as long as the row shows them whole (they wrap). */
export const ANSWER_IN_PLACE_LIMITS = { question: 300, label: 120, description: 200 } as const;
/** No control, format (bidi, zero-width) or line-separator character: what wraps on the row is all there is. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const readable = (text: string, max: number) => text.length <= max && !HIDDEN.test(text);

/**
 * The question a row may answer with one tap, or null (then Open only): one question, one choice,
 * one to four options, and every word of the question, each label and each description short and
 * plain enough to show whole on the row (it wraps; nothing is cut).
 */
export function answerInPlace(detail: ThreadPendingPreview | null | undefined): ChatQuestion | null {
  const questions = detail?.questions ?? [];
  const question = questions.length === 1 ? questions[0]! : null;
  if (question === null || question.multiSelect || question.kind !== undefined || question.options.length < 1 || question.options.length > 4) return null;
  if (!readable(question.question || question.header, ANSWER_IN_PLACE_LIMITS.question)) return null;
  const ok = question.options.every((option) => option.label.trim() !== "" && readable(option.label, ANSWER_IN_PLACE_LIMITS.label) && readable(option.description ?? "", ANSWER_IN_PLACE_LIMITS.description));
  return ok ? question : null;
}
