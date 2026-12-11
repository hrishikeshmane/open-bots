/**
 * A Bot's chats (docs/hld/side-chats.md), pure: its pinned home chat, its side chats (every other
 * thread of its project: ones the owner started, and routine runs in a fresh chat), and the
 * archived ones. Everything per Bot (persona, memory, grants, rules) applies to each: they share
 * the Bot folder.
 *
 *   botChats(input)                    home, side chats (newest activity first) and archived
 *   newestChatFirst(a, b)              that order: activity by the minute, then the newest made, then id
 *   routineRunCandidates(input)        threads worth asking which routine started them
 *   groupChats(chats, routines)        the owner's own chats, one group per routine's runs, one of handoffs
 *   handoffChatThreads(records, bot)   the chats the ledger says a handoff (or an answer) ran in
 *   chatTitleProblem(title)            why a name can't be a chat's, or null
 *   nextChatTitle(existing)            "New chat", "New chat 2", … (stored; shown as "Chat, 1:20 PM")
 *   isDefaultChatTitle(title)          one of those, or how it shows: OpenBots named it, not the owner
 *   chatTitleFromMessage(text)         a short title from a message's first line (no model call; never a /command or JSON)
 *   firstMessageTitle(input)           the title a new side chat takes from its first message, or null
 *   routineChatLinks(chats)            the home chat's chips for routine runs in a fresh chat
 *   chatPathSegment(id) / chatIdOfSegment(segment)   a chat's id in its URL, and back
 */
import type { ThreadSummary } from "@open-bots/t3-adapter/types";

import { formatClock } from "../chat/format.ts";
import { splitFileTrailers } from "../files/index.ts";
import { summarizeMessage } from "../roster/status.ts";
import { findHiddenChars, stripHiddenChars } from "./hidden.ts";

export const MAX_CHAT_TITLE = 80;

const SERVER_ID_PREFIX = "thread:";

/**
 * A chat's id as its URL segment (`/bots/<slug>/chats/<segment>`). The ids the server makes
 * (`thread:<uuid>`, a routine run's `thread:project:<uuid>:<uuid>`) lose their prefix and spell
 * `:` as `~` (`~project~<uuid>~<uuid>`), so the address reads clean instead of `thread%3A…`; the
 * ids bot-web makes (UUIDs) stay as they are. `~` is unreserved in a URL and in no id.
 */
export function chatPathSegment(threadId: string): string {
  return threadId.startsWith(SERVER_ID_PREFIX) && !threadId.includes("~") ? `~${threadId.slice(SERVER_ID_PREFIX.length).replaceAll(":", "~")}` : threadId;
}

/** The chat id a URL segment names (`chatPathSegment` reversed); an old link's `thread:…` reads as it is. */
export function chatIdOfSegment(segment: string): string {
  return segment.startsWith("~") ? `${SERVER_ID_PREFIX}${segment.slice(1).replaceAll("~", ":")}` : segment;
}

/** A routine as the chat list needs it (adapter RoutineView). */
export interface ChatRoutine {
  readonly id: string;
  readonly title: string;
  readonly projectId: string;
  /** null: it runs in a fresh chat each time. */
  readonly threadId: string | null;
  readonly createdAt: string;
}

export interface BotChat {
  readonly threadId: string;
  readonly title: string;
  readonly home: boolean;
  readonly archived: boolean;
  /** The routine this chat is a fresh-chat run of (its title and project, made after it), else null. */
  readonly routineId: string | null;
  /** The handoff record a delivery into this chat belongs to (the ledger's, never a title), else null. */
  readonly handoffId: string | null;
  /** A channel's chat (the ledger's `channel:<surface>` record: the Bot's "Slack" or "Telegram" chat), else null. Never a handoff's. */
  readonly channel?: "slack" | "telegram" | null;
  /** When something last happened there (ISO), for the order and the list's time. */
  readonly activityAt: string;
  readonly thread: ThreadSummary;
  /** An earlier home chat (Start fresh, BotState `previousThreadIds`): kept with the Bot, never deleted alone. */
  readonly earlier?: boolean;
}

const activityOf = (thread: ThreadSummary) => [thread.latestUserMessageAt, thread.latestRunStartedAt, thread.createdAt].filter((value): value is string => typeof value === "string" && value !== "").sort().at(-1) ?? thread.createdAt;

/** By title and time: a thread named like a fresh-chat routine of its project, made after it (the fallback). */
const routineByTitle = (thread: ThreadSummary, routines: ReadonlyArray<ChatRoutine>) =>
  routines.find((candidate) => candidate.threadId === null && candidate.projectId === thread.projectId && candidate.title === thread.title && thread.createdAt >= candidate.createdAt) ?? null;

/** The surface of a ledger `channel:<surface>` record (a bare `channel:` from an M1 launcher, or a surface we don't know, is Slack's). */
const channelOfRecord = (recordId: string): "slack" | "telegram" => (recordId.slice("channel:".length).split(/[:.]/u)[0] === "telegram" ? "telegram" : "slack");

function chatOf(thread: ThreadSummary, home: boolean, archived: boolean, routines: ReadonlyArray<ChatRoutine>, made: ReadonlySet<string>, runRoutines: ReadonlyMap<string, string | null>, handoffs: ReadonlyMap<string, string>): BotChat {
  // A chat the ledger names as a handoff's (or an answer's): never the owner's, never a routine's.
  // A channel's chat is in the ledger too (`channel:slack`, channel-class), but it is the owner's own conversation.
  const recorded = home ? null : (handoffs.get(thread.id) ?? null);
  const channel = recorded !== null && recorded.startsWith("channel:") ? channelOfRecord(recorded) : null;
  const handoffId = channel === null ? recorded : null;
  // Which routine started it: its first run's message says (`runRoutines`, read from the server);
  // until that is read, T3's naming of a fresh-chat run's thread after its routine (ScheduledTaskService:
  // threadLaunch with the task's title) and its time. A chat the owner made (BotState
  // `chatThreadIds`) is never one, whatever its name.
  const known = runRoutines.get(thread.id);
  const routineId = home || made.has(thread.id) || handoffId !== null || channel !== null ? null : known !== undefined ? known : (routineByTitle(thread, routines)?.id ?? null);
  return { threadId: thread.id, title: chatName(thread), home, archived, routineId, handoffId, ...(channel !== null ? { channel } : {}), activityAt: activityOf(thread), thread };
}

/** `chatOf`, marking an earlier home chat (it ran no routine of its own: never a run's chat). */
const withEarlier = (chat: BotChat, earlier: ReadonlySet<string>): BotChat => (earlier.has(chat.threadId) ? { ...chat, earlier: true, routineId: null } : chat);

/** An ISO time's minute (the list shows minutes), or the text itself when it doesn't parse. */
const minuteOf = (iso: string): number | string => {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 60_000) : iso;
};

/**
 * Newest activity first, by the minute the list shows; within one minute, the newest made first,
 * then by id (QA alpha.12 design note: chats made in the same minute listed in no visible order).
 */
export function newestChatFirst(a: BotChat, b: BotChat): number {
  const [left, right] = [minuteOf(a.activityAt), minuteOf(b.activityAt)];
  if (left !== right) return left < right ? 1 : -1;
  const [madeA, madeB] = [a.thread.createdAt, b.thread.createdAt];
  if (madeA !== madeB) return madeA < madeB ? 1 : -1;
  return a.threadId.localeCompare(b.threadId);
}

export function botChats(input: {
  readonly projectId: string | null;
  readonly homeThreadId: string | null;
  readonly threads: ReadonlyArray<ThreadSummary>;
  readonly archivedThreads?: ReadonlyArray<ThreadSummary>;
  readonly routines?: ReadonlyArray<ChatRoutine>;
  /** The side chats the owner made (BotState `chatThreadIds`). */
  readonly madeThreadIds?: ReadonlyArray<string>;
  /** Thread → the routine its first run's message names (null: none), as read from the server. */
  readonly runRoutines?: ReadonlyMap<string, string | null>;
  /** Thread → the handoff record that ran there (`handoffChatThreads`). */
  readonly handoffThreads?: ReadonlyMap<string, string>;
  /** Earlier home chats (BotState `previousThreadIds`, Start fresh). */
  readonly previousThreadIds?: ReadonlyArray<string>;
}): { readonly home: BotChat | null; readonly chats: ReadonlyArray<BotChat>; readonly archived: ReadonlyArray<BotChat> } {
  if (input.projectId === null) return { home: null, chats: [], archived: [] };
  const earlier = new Set(input.previousThreadIds ?? []);
  const routines = input.routines ?? [];
  const made = new Set(input.madeThreadIds ?? []);
  const runRoutines = input.runRoutines ?? new Map<string, string | null>();
  const handoffs = input.handoffThreads ?? new Map<string, string>();
  // A helper (a delegate_task child) lives inside its parent's chat, never in a list (design B2).
  const mine = input.threads.filter((thread) => thread.projectId === input.projectId && !thread.helperOf);
  const homeThread = mine.find((thread) => thread.id === input.homeThreadId) ?? null;
  const newest = newestChatFirst;
  const chats = mine.filter((thread) => thread.id !== input.homeThreadId).map((thread) => withEarlier(chatOf(thread, false, false, routines, made, runRoutines, handoffs), earlier)).toSorted(newest);
  const archived = (input.archivedThreads ?? [])
    .filter((thread) => thread.projectId === input.projectId && thread.id !== input.homeThreadId && !thread.helperOf)
    .map((thread) => withEarlier(chatOf(thread, false, true, routines, made, runRoutines, handoffs), earlier))
    .toSorted(newest);
  return { home: homeThread === null ? null : chatOf(homeThread, true, false, routines, made, runRoutines, handoffs), chats, archived };
}

/**
 * The threads worth asking which routine started them (adapter `threadRoutine`): a Bot's other
 * threads named like one of its project's routines, not ones the owner made, newest first, at most
 * `limit` (the rest go by title and time).
 */
export function routineRunCandidates(input: {
  readonly projectId: string | null;
  readonly homeThreadId: string | null;
  readonly threads: ReadonlyArray<ThreadSummary>;
  readonly routines: ReadonlyArray<ChatRoutine>;
  readonly madeThreadIds?: ReadonlyArray<string>;
  readonly limit?: number;
}): ReadonlyArray<string> {
  if (input.projectId === null) return [];
  const titles = new Set(input.routines.filter((routine) => routine.projectId === input.projectId).map((routine) => routine.title));
  const made = new Set(input.madeThreadIds ?? []);
  return input.threads
    .filter((thread) => thread.projectId === input.projectId && thread.id !== input.homeThreadId && !made.has(thread.id) && titles.has(thread.title))
    .toSorted((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    .slice(0, input.limit ?? 50)
    .map((thread) => thread.id as string);
}

/** One routine's runs in fresh chats, as one row of the Chats list. */
export interface RoutineChatGroup {
  readonly routineId: string;
  /** The routine's name now (its runs' chats keep the one it had). */
  readonly title: string;
  /** Its newest run, which the row opens. */
  readonly latest: BotChat;
  /** Every run, newest first. */
  readonly runs: ReadonlyArray<BotChat>;
}

/** The chats handoffs (and answers) ran in, as one row of the Chats list (Fable side chats change 2). */
export interface HandoffChatGroup {
  /** Its newest chat, which the row opens. */
  readonly latest: BotChat;
  /** Every one, newest first, archived ones too. */
  readonly runs: ReadonlyArray<BotChat>;
}

/**
 * The Chats list: the owner's own side chats first (newest first), then one group per routine
 * that ran in fresh chats (newest run first), so a daily routine doesn't push the owner's chats
 * down, and one group of the chats handoffs ran in (`handoffs`; `archived`: theirs are in it too,
 * not in the Archived fold).
 */
export function groupChats(
  chats: ReadonlyArray<BotChat>,
  routines: ReadonlyArray<Pick<ChatRoutine, "id" | "title">> = [],
  archived: ReadonlyArray<BotChat> = [],
): { readonly own: ReadonlyArray<BotChat>; readonly groups: ReadonlyArray<RoutineChatGroup>; readonly handoffs: HandoffChatGroup | null; readonly archived: ReadonlyArray<BotChat> } {
  const own: Array<BotChat> = [];
  const handed: Array<BotChat> = [];
  const byRoutine = new Map<string, Array<BotChat>>();
  for (const chat of [...chats, ...archived]) if (chat.handoffId !== null) handed.push(chat);
  for (const chat of chats) {
    if (chat.handoffId !== null) continue;
    if (chat.routineId === null) own.push(chat);
    else byRoutine.set(chat.routineId, [...(byRoutine.get(chat.routineId) ?? []), chat]);
  }
  const newest = newestChatFirst;
  const groups = [...byRoutine.entries()].map(([routineId, list]): RoutineChatGroup => {
    const runs = list.toSorted(newest);
    const named = routines.find((routine) => routine.id === routineId)?.title;
    const title = (named === undefined ? "" : stripHiddenChars(named).replace(/\s+/g, " ").trim()) || runs[0]!.title;
    return { routineId, title, latest: runs[0]!, runs };
  });
  const runs = handed.toSorted(newest);
  return { own: own.toSorted(newest), groups: groups.toSorted((a, b) => newest(a.latest, b.latest)), handoffs: runs.length === 0 ? null : { latest: runs[0]!, runs }, archived: archived.filter((chat) => chat.handoffId === null) };
}

/** Why `title` can't name a chat, or null. */
export function chatTitleProblem(title: string): string | null {
  const clean = title.trim();
  if (clean === "") return "Give the chat a name.";
  if (Array.from(clean).length > MAX_CHAT_TITLE) return `Keep it under ${MAX_CHAT_TITLE} characters.`;
  if (findHiddenChars(clean).length > 0 || /[\u0000-\u001f\u007f]/.test(clean)) return "It has characters that don't show.";
  return null;
}

/** A new chat's stored name, distinct from the Bot's other chats': "New chat", "New chat 2", … (it shows as "Chat, 1:20 PM": `chatName`). */
export function nextChatTitle(existing: ReadonlyArray<string>): string {
  const taken = new Set(existing.map((title) => title.trim().toLowerCase()));
  if (!taken.has("new chat")) return "New chat";
  for (let n = 2; n < 1000; n += 1) if (!taken.has(`new chat ${n}`)) return `New chat ${n}`;
  return "New chat";
}

/** `nextChatTitle`'s names. */
const NEW_CHAT = /^New chat(?: [1-9]\d{0,2})?$/u;
/** How such a chat shows until its first message names it (`chatName`): "Chat, 1:20 PM" in any clock style, or "Chat". */
const UNTITLED = /^Chat(?:, \D{0,4}\d{1,2}[:.h]\d{2}\D{0,6})?$/u;

/**
 * A name OpenBots gave, not one the owner chose: "New chat", "New chat 2", … (`nextChatTitle`), or
 * how one shows ("Chat, 1:20 PM": the chat list hands that title on).
 */
export function isDefaultChatTitle(title: string): boolean {
  const clean = title.trim();
  return NEW_CHAT.test(clean) || UNTITLED.test(clean);
}

/** About how long a title from a message is (it ends on a word, with "…" when cut). */
export const MESSAGE_TITLE_LENGTH = 40;

/** A line is cut to this before any reading (review of v0.3 polish: a 200k-character line froze the tab). */
const TITLE_LINE_SCAN = 500;
/** At most this many lines are looked at for one that reads as words. */
const TITLE_LINES_SCANNED = 40;

/** Escaped Markdown punctuation (`\#`) rides through as a private-use character, then back. */
const ESCAPE_BASE = 0xe000;
const PROTECTED = /[\uE000-\uE07F]/gu;
const protectEscapes = (line: string) => line.replace(PROTECTED, "").replace(/\\([!-/:-@[-`{-~])/g, (_, char: string) => String.fromCharCode(ESCAPE_BASE + char.charCodeAt(0)));
const restoreEscapes = (line: string) => line.replace(PROTECTED, (char) => String.fromCharCode(char.charCodeAt(0) - ESCAPE_BASE));

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** HTML entities as the characters they stand for (`&amp;`, `&#39;`, `&#x2014;`); an unknown one stays as written. */
function decodeEntities(line: string): string {
  return line.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/g, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = decimal !== undefined ? Number.parseInt(decimal, 10) : Number.parseInt(hex!, 16);
    return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : whole;
  });
}

/** A slash command at a line's start ("/script {…}", "/approve send it"); a path ("/Users/me/notes.md") is none. */
const COMMAND = /^\s*\/[A-Za-z][\w-]*(?:\s|$)/u;
/** A line that opens JSON: `{"`, `{}`, `["`, `[{`, `[]`, or a lone `{` or `[`. */
const JSON_OPEN = /^\s*(?:\{\s*(?:["}]|$)|\[\s*(?:["{\]]|$))/u;

/** Lines that are never a title: table rows, link and footnote definitions, quotes, code fences, JSON (its opener, a `"key":` line, closers). */
const NOT_A_TITLE = [/^\s*\|.*\|\s*$/, /^\s*\[\^?[^\]\n]{1,200}\]:/, /^\s*>/, /^\s*(?:```|~~~)/, JSON_OPEN, /^\s*"[^"\n]*"\s*:/, /^\s*[\]}][\]},\s]*$/];

/**
 * The name a chat shows: its title (any text the server took) without hidden characters, on one
 * line. A title nobody would call a name (OpenBots' "New chat" before the first message names it,
 * a /command or JSON an older build took from a first message, nothing) shows when the chat began
 * instead: "Chat, 1:20 PM" (FLOW-WALK-2 N8: never "New chat" over the New chat action).
 */
function chatName(thread: ThreadSummary): string {
  const title = stripHiddenChars(thread.title).replace(/\s+/gu, " ").trim();
  if (title !== "" && !NEW_CHAT.test(title) && !COMMAND.test(title) && !JSON_OPEN.test(title)) return title;
  const clock = formatClock(thread.createdAt);
  return clock === null ? "Chat" : `Chat, ${clock.replace(/\s+/gu, " ")}`;
}

/** One line as plain words (`summarizeMessage` plus what it leaves: reference links, footnote markers, entities, escapes). */
function plainLine(raw: string): string {
  const marked = protectEscapes(raw)
    .replace(/\[\^[^[\]\n]*\]/g, "")
    .replace(/!?\[([^[\]\n]*)\]\[[^[\]\n]*\]/g, "$1");
  return stripHiddenChars(restoreEscapes(decodeEntities(summarizeMessage(marked, Number.MAX_SAFE_INTEGER))))
    .replace(/[\u0000-\u001f\u007f]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/** User-perceived characters (an emoji with its joiners, a flag, a decomposed é are one each). */
function graphemes(text: string): ReadonlyArray<string> {
  if (typeof Intl.Segmenter === "function") return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (part) => part.segment);
  return Array.from(text);
}

/**
 * A chat's title from a message, deterministic (no model call): its first line that reads as words,
 * as plain text (each line cut to 500 characters first; Markdown, table rows, link definitions,
 * footnote markers, entities, escapes, hidden characters and file lines off; a message of files
 * only is named by its first file), cut to about `max` characters (graphemes, within the 80-code-point
 * name limit) on a word boundary with "…", without a trailing period or comma, its case as typed.
 * Null when nothing readable is left (an image only, JSON only) and for a command ("/script {…}"):
 * the chat keeps its name.
 */
export function chatTitleFromMessage(text: string, max = MESSAGE_TITLE_LENGTH): string | null {
  if (COMMAND.test(text)) return null;
  let line = "";
  let firstFile: string | null = null;
  let at = 0;
  for (let scanned = 0; scanned < TITLE_LINES_SCANNED && at <= text.length && line === ""; scanned += 1) {
    const end = text.indexOf("\n", at);
    const raw = text.slice(at, end === -1 ? Math.min(text.length, at + TITLE_LINE_SCAN) : Math.min(end, at + TITLE_LINE_SCAN)).replace(/\r$/u, "");
    at = end === -1 ? text.length + 1 : end + 1;
    if (raw.trim() === "") continue;
    const file = splitFileTrailers(raw);
    if (file.files.length > 0 && file.text.trim() === "") {
      firstFile ??= file.files[0]!.name;
      continue;
    }
    if (NOT_A_TITLE.some((pattern) => pattern.test(raw))) continue;
    line = plainLine(raw);
  }
  if (line === "" && firstFile !== null) line = plainLine(firstFile);
  if (line === "") return null;
  const parts = graphemes(line);
  // The name limit counts code points: a run of joined emoji stops early rather than overflow it.
  let fits = 0;
  for (let points = 0; fits < parts.length && fits < max; fits += 1) {
    points += Array.from(parts[fits]!).length;
    if (points > MAX_CHAT_TITLE - 1) break;
  }
  if (fits < parts.length) {
    const head = parts.slice(0, fits).join("");
    // The last whole word, unless that leaves too little; then the hard cut, a grapheme short for the "…".
    const space = head.lastIndexOf(" ");
    const cut = space >= Math.floor(head.length / 2) ? head.slice(0, space) : parts.slice(0, Math.max(1, fits - 1)).join("");
    return `${cut.replace(/[\s,;:.\-–—]+$/u, "")}…`;
  }
  return line.replace(/[,;:.]+$/u, "").trim() || line;
}

/**
 * The title a side chat takes from its first message (docs/hld/side-chats.md), or null to keep
 * its name: only a chat the owner started (not the home chat, not a routine's run), still named
 * by OpenBots ("New chat", …), never one the owner renamed (`renamed`), and only for the message
 * that is its first (`hadMessages`: one came before, or older history isn't loaded).
 */
export function firstMessageTitle(input: { readonly title: string; readonly home: boolean; readonly routine: boolean; readonly handoff?: boolean; readonly renamed: boolean; readonly hadMessages: boolean; readonly text: string }): string | null {
  if (input.home || input.routine || input.handoff === true || input.renamed || input.hadMessages || !isDefaultChatTitle(input.title)) return null;
  const title = chatTitleFromMessage(input.text);
  // A message that reads like the name it has ("new chat") changes nothing.
  return title !== null && title.toLowerCase() !== input.title.trim().toLowerCase() && chatTitleProblem(title) === null ? title : null;
}

/** One chip in the home chat for a routine run in a fresh chat. */
export interface ChatLink {
  readonly threadId: string;
  /** The routine that ran there: back-to-back chips of one routine are one in the feed. */
  readonly routineId: string;
  readonly title: string;
  /** When it ran (ISO). */
  readonly at: string;
  /** How its latest run ended: "running", "failed" or "done"; "waiting" while it waits for the owner (a card, a held answer). */
  readonly status: "running" | "waiting" | "failed" | "done";
}

/**
 * Whether a card in this chat still waits for the owner: one of a run still going (a request an
 * ended run left behind is dead: nobody can answer it). The guard roomHost's needs-you uses too.
 */
export const cardWaitsIn = (thread: { readonly pendingRuntimeRequest?: ThreadSummary["pendingRuntimeRequest"] | null; readonly activeRunId?: string | null }): boolean =>
  thread.pendingRuntimeRequest != null && thread.activeRunId != null;

/**
 * Whether a chat's run is at work: going, and not only waiting on the owner's answer (`cardWaitsIn`).
 * The one rule automatic work reads (qa-fresh Q-04): a handoff waits for a Bot at work, never for
 * one that waits on you (bot-kit handoffs `receiverBusy`), and the proactive worker holds a send for
 * a Bot at work (`BotDigest.working`). A new run in the chat itself is another matter: T3 queues it
 * behind any open run there, a card's too.
 */
export const chatWorks = (thread: { readonly pendingRuntimeRequest?: ThreadSummary["pendingRuntimeRequest"] | null; readonly activeRunId?: string | null }): boolean =>
  thread.activeRunId != null && !cardWaitsIn(thread);

/** How a chat's latest run ended: "failed", "waiting" (a card waits for the owner), "running" or "done". */
export function chatRunStatus(thread: Pick<ThreadSummary, "lastError" | "activityRunStatus" | "status"> & { readonly pendingRuntimeRequest?: ThreadSummary["pendingRuntimeRequest"]; readonly activeRunId?: string | null }): ChatLink["status"] {
  if (thread.lastError) return "failed";
  // A card of its run still going (a request left by an ended run is no wait).
  if (cardWaitsIn(thread)) return "waiting";
  return thread.activityRunStatus === "running" || thread.status === "running" ? "running" : "done";
}

/** When a routine's run started (ISO): its run, else the chat's creation. */
export const chatRunAt = (thread: Pick<ThreadSummary, "latestRunStartedAt" | "createdAt">): string => thread.latestRunStartedAt ?? thread.createdAt;

/** The home chat's chips: each routine run in a fresh chat (archived ones included), oldest first. */
export function routineChatLinks(chats: ReadonlyArray<BotChat>): ReadonlyArray<ChatLink> {
  return chats
    .filter((chat) => chat.routineId !== null)
    .map((chat): ChatLink => ({
      threadId: chat.threadId,
      routineId: chat.routineId!,
      title: chat.title,
      at: chatRunAt(chat.thread),
      status: chatRunStatus(chat.thread),
    }))
    .toSorted((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/**
 * The home chat's chips for handoffs that ran in a chat of their own (handoffs-rooms.md "Rooms phase 1
 * as built": every delivery goes into a new side chat): a handoff this Bot was handed, and an answer
 * that came back to it. "Handoff from Research Analyst ran in its own chat · Open". From the ledger's
 * records only (never a title); the chat must be one of this Bot's (`chats`, its project's).
 */
export function handoffChatLinks(
  records: ReadonlyArray<{ readonly id: string; readonly state?: string; readonly updatedAt: string; readonly source: { readonly botId: string }; readonly target: { readonly botId: string }; readonly delivery: { readonly threadId?: string; readonly startedAt: string | null; readonly reservedAt: string | null } | null; readonly answer: { readonly delivery: { readonly threadId?: string; readonly startedAt: string | null; readonly reservedAt: string | null } | null } | null }>,
  botId: string,
  chats: ReadonlyArray<BotChat>,
): ReadonlyArray<ChatLink> {
  const links: Array<ChatLink> = [];
  for (const record of records) {
    const ran = [
      record.target.botId === botId ? { kind: "handoff", delivery: record.delivery } : null,
      record.source.botId === botId ? { kind: "answer", delivery: record.answer?.delivery ?? null } : null,
    ];
    for (const entry of ran) {
      const threadId = entry?.delivery?.threadId;
      if (entry === null || typeof threadId !== "string") continue;
      const chat = chats.find((candidate) => candidate.threadId === threadId && !candidate.home);
      if (chat === undefined) continue;
      // Its answer waits for the owner there (design r2): it waits for you, not "is running".
      const status = entry.kind === "handoff" && record.state === "answer-awaiting-owner" ? "waiting" : chatRunStatus(chat.thread);
      links.push({ threadId, routineId: `handoff:${record.id}:${entry.kind}`, title: chat.title, at: entry.delivery?.startedAt ?? entry.delivery?.reservedAt ?? record.updatedAt, status });
    }
  }
  return links.toSorted((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/**
 * The chats of Bot `botId` the ledger says a delivery ran in (`delivery.threadId` of a handoff it
 * was handed, `answer.delivery.threadId` of an answer that came back to it): thread → record id.
 * Records an earlier build delivered into the home chat name none.
 */
export function handoffChatThreads(
  records: ReadonlyArray<{ readonly id: string; readonly source: { readonly botId: string; readonly threadId: string }; readonly target: { readonly botId: string }; readonly delivery: { readonly threadId?: string } | null; readonly answer: { readonly delivery: { readonly threadId?: string } | null } | null }>,
  botId: string,
): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const record of records) {
    if (record.target.botId === botId && typeof record.delivery?.threadId === "string") out.set(record.delivery.threadId, record.id);
    const answered = record.answer?.delivery?.threadId;
    if (record.source.botId === botId && typeof answered === "string" && answered !== record.source.threadId) out.set(answered, record.id);
  }
  return out;
}
