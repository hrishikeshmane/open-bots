/**
 * The roster as every surface shows it (docs/hld/mockup.html), from plain per-Bot facts:
 *
 *   sections  desktop/tablet sidebar: the user's sections (their order, then alphabetical),
 *             then the default "Bots"; inside each, pinned Bots first (pin order), then by the
 *             sidebar order: "recent" (working Bots first, then latest activity, then name) or
 *             "yours" (the owner's own list, then name: a row never moves for news)
 *   pinned    every pinned Bot in pin order (⌘1…9 index it, never capped)
 *   pinnedShown / pinnedMore
 *             the phone home's grid with `phonePinLimit` cells: past the limit the last cell is
 *             a "+N" More tile standing for the rest (Fable's pins decision), and the pins
 *             that need you take the other cells first (still shown in pin order)
 *   order     keyboard order (⌥↑ / ⌥↓): the sections flattened
 *
 * One order on every device: the phone home lists the same sections (`phoneSections`), the rail
 * and the phone's keys put the pins first (`railRows`, `phoneOrder`).
 *
 * Hidden Bots are left out (the lifecycle feature lists them). Input is plain data so the Bot
 * directory, scripts and tests can all feed it.
 */
import type { RunBlocker } from "../readiness/runFailure.ts";
import { replyMarker } from "../routines/outcome.ts";
import { epochOf } from "../chat/format.ts";
import { asksYou } from "./asksYou.ts";
import { deriveAttention } from "./attention.ts";
import type { RosterSideCard } from "./cards.ts";
import {
  activityAt,
  isStoppable,
  pendingRequestLabel,
  ROSTER_STATUS_PRIORITY,
  rosterStatus,
  statusLine,
  statusWord,
  type RosterStatus,
  type RosterThread,
} from "./status.ts";

export interface RosterAvatar {
  readonly shape: string | null;
  readonly color: string | null;
  readonly glyph?: string | null;
}

export interface RosterPlacementInput {
  readonly section: string | null;
  readonly pinned: boolean;
  readonly hidden: boolean;
}

/**
 * What the handoff ledger says about a Bot (bot-kit handoffs `rosterHandoffs`), as lines:
 * `waiting` a tap the owner owes in its chat (the row needs you, like a pending approval),
 * `awaiting` an answer it waits for from another Bot (said instead of idle).
 */
export interface RosterHandoffs {
  readonly waiting: string | null;
  readonly awaiting: string | null;
  /** When what `waiting` says came (epoch ms; its record's last change): the row's time while it waits (qa-2 c-10). */
  readonly waitingAt?: number | null;
}

export interface RosterBotInput {
  readonly slug: string;
  readonly name: string;
  /** The roster chip beside the name ("Kyoto, Nov"): BotState placement.label. */
  readonly label: string | null;
  readonly avatar: RosterAvatar | null;
  readonly placement: RosterPlacementInput;
  /** The Bot's home thread summary, or null before it has one. */
  readonly thread: RosterThread | null;
  /** Its handoffs, from the launcher's ledger; absent or null: nothing to say (or no launcher). */
  readonly handoffs?: RosterHandoffs | null;
  /** The owner's primary Bot (BotState.primary, one at a time: bots/primary.ts `primaryBotSlug`). */
  readonly primary?: boolean;
  /** Its bot.json is still being read (or failed) and no name for it is known yet: `name` is only its slug. */
  readonly nameLoading?: boolean;
  /**
   * A card waiting in another of its chats (`sideCards`, the Tasks page's own rule): the row needs
   * you, says what the card is, and opens that chat, while its home chat has no card of its own.
   */
  readonly sideCard?: RosterSideCard | null;
}

export interface RosterRow {
  readonly slug: string;
  readonly name: string;
  readonly label: string | null;
  readonly avatar: RosterAvatar | null;
  readonly pinned: boolean;
  /** The named section, or null for the default one. */
  readonly section: string | null;
  readonly status: RosterStatus;
  /** Phone status word ("Approval", "Working", "Failed"), or null. */
  readonly statusWord: string | null;
  readonly statusLine: string;
  /** Something new since the last visit (a pending request counts). */
  readonly unread: boolean;
  readonly activityAt: number | null;
  readonly threadId: string | null;
  /** The epoch of the run a "mark read" should cover (latest completion), or null. */
  readonly latestRunCompletedAt: number | null;
  /** T3 can mark it unread only once a run has completed. */
  readonly canMarkUnread: boolean;
  /** A run Stop all would interrupt. */
  readonly stoppable: boolean;
  /**
   * The last shell heard says the Bot is at work, but this page can't reach the computer, so the
   * row says what it says at rest (attention `unreachable`). Its avatar stays still: a run seen to
   * end (working, then idle) would play its finish, and nobody knows that it did.
   */
  readonly workUnknown?: boolean;
  /** The run to interrupt (so a Stop never hits a newer run), or null. */
  readonly activeRunId: string | null;
  /** The request it waits on (the shell's), or null: its status line reads better once fetched. */
  readonly pendingRequestId: string | null;
  /** A handoff or an answer waits for the owner's tap in its chat (the ledger's): the row needs you. */
  readonly handoffWaiting: boolean;
  /** The primary Bot: the star by its name, and Remove primary in its menu. */
  readonly primary: boolean;
  /** No name to show yet (its bot.json unread, never seen named): rows draw a placeholder, never `name` (the slug). */
  readonly nameLoading: boolean;
  /**
   * Its last reply hands the next step back to you (`asksYou`: a closing question, "your call",
   * "shall I"…) while no card, failure or work says more: a quiet mark on the row.
   */
  readonly waitingOnYou: boolean;
  /**
   * The chat a tap opens when it isn't the home chat: the side chat whose card the row stands for
   * (the push and the Tasks page open it too). Null: the home chat.
   */
  readonly opensThreadId: string | null;
}

export interface RosterSectionView {
  /** "section:<name>" for the user's sections, "bots" for the default one. */
  readonly id: string;
  readonly title: string;
  /** Null for the default section. */
  readonly name: string | null;
  readonly rows: ReadonlyArray<RosterRow>;
}

/** The phone grid's More tile: the pins it doesn't show. */
export interface RosterPinsMore {
  /** The pins behind the tile (the ones no cell went to), in pin order (its 2×2 cluster shows the first four). */
  readonly rows: ReadonlyArray<RosterRow>;
  /** N in "+N". */
  readonly count: number;
  /** The badge the tile carries when one of them waits on the user or failed, else null. */
  readonly status: "needs-you" | "error" | null;
}

export interface RosterView {
  readonly sections: ReadonlyArray<RosterSectionView>;
  readonly pinned: ReadonlyArray<RosterRow>;
  /** The pins the phone grid shows as tiles, in pin order: all of them within `phonePinLimit`, else the ones that need you first. */
  readonly pinnedShown: ReadonlyArray<RosterRow>;
  /** The More tile when there are more pins than `phonePinLimit` cells, else null. */
  readonly pinnedMore: RosterPinsMore | null;
  readonly order: ReadonlyArray<RosterRow>;
  /** Named sections in display order (the "Move to section" list). */
  readonly sectionNames: ReadonlyArray<string>;
  readonly hiddenCount: number;
  readonly counts: Readonly<Record<RosterStatus, number>>;
}

export interface RosterViewOptions {
  /**
   * What stops Bot sessions now (bot-kit readiness `botRunBlocker`) and the bots instance: a
   * failed Bot's line names that cause, not T3's start error (QA-045).
   */
  readonly runBlocker?: { readonly blocker: RunBlocker | null; readonly botsInstanceId: string } | null;
  /** What stops Codex Bots (readiness `codexRunBlocker`) and their instance: used for Bots whose thread runs there. */
  readonly codexRunBlocker?: { readonly blocker: RunBlocker | null; readonly botsInstanceId: string } | null;
  /** Who each provider instance signs in with (chat `signInName`), by instance id: a signed-out Bot's line names it. */
  readonly signInNames?: Readonly<Record<string, string>>;
  /** This page can't reach the computer (chat `computerUnreachable`): no row says its Bot is at work (attention `unreachable`). */
  readonly unreachable?: boolean;
  /** The user's section order (names); others follow alphabetically. */
  readonly sectionOrder?: ReadonlyArray<string>;
  /** The user's pin order (slugs); other pinned Bots follow by name. */
  readonly pinOrder?: ReadonlyArray<string>;
  /** Title of the section for Bots without one (default "Bots"). */
  readonly defaultSectionTitle?: string;
  /** Cells of the phone pin grid (6: two rows of three); past it the last cell is the More tile. No cap without it. */
  readonly phonePinLimit?: number;
  /** How unpinned rows sort inside a section (Settings › Advanced › Sidebar, per device): "recent" by default. */
  readonly sidebarOrder?: SidebarOrder;
  /** The owner's own order (slugs) for "yours"; Bots not in it follow by name. */
  readonly ownOrder?: ReadonlyArray<string>;
}

/** Sidebar order: news moves a Bot up ("recent"), or the owner's order holds ("yours"). Pins come first in both. */
export type SidebarOrder = "recent" | "yours";
export const SIDEBAR_ORDERS: ReadonlyArray<SidebarOrder> = ["recent", "yours"];

/** The phone home's pin grid: two rows of three. */
export const PHONE_PIN_LIMIT = 6;

export const DEFAULT_SECTION_ID = "bots";

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
const byName = (a: RosterRow, b: RosterRow) => collator.compare(a.name, b.name) || a.slug.localeCompare(b.slug);
/** A Bot that is working right now is the most recent activity there is (a chat list's live row). */
const live = (row: RosterRow) => (row.status === "working" ? 1 : 0);
const newest = (times: ReadonlyArray<number | null>): number | null => times.reduce<number | null>((max, time) => (time !== null && (max === null || time > max) ? time : max), null);
const byActivity = (a: RosterRow, b: RosterRow) => live(b) - live(a) || (b.activityAt ?? 0) - (a.activityAt ?? 0) || byName(a, b);

/** A section name as stored: trimmed, inner whitespace collapsed; blank means none. */
export function normalizeSectionName(name: string | null | undefined): string | null {
  const value = (name ?? "").replace(/\s+/g, " ").trim();
  return value === "" ? null : value;
}

/**
 * C0/C1 controls, line and paragraph separators, bidi embeddings, overrides and isolates, and the
 * Unicode tag block: what `isSafeLine` (domain primitives) refuses in sections and tags.
 */
const UNSHOWN = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}\u{E0000}-\u{E007F}]/gu;

/**
 * A name as the roster shows it: without control and bidi characters (they draw as boxes, or
 * reorder what follows), whitespace collapsed. Display only; the stored name is unchanged.
 */
export function displayName(name: string): string {
  return name.replace(UNSHOWN, "").replace(/\s+/g, " ").trim();
}

export function toRosterRow(bot: RosterBotInput, options: Pick<RosterViewOptions, "runBlocker" | "codexRunBlocker" | "signInNames" | "unreachable"> = {}): RosterRow {
  const codex = options.codexRunBlocker ?? null;
  const blocked = codex !== null && bot.thread?.model?.instanceId === codex.botsInstanceId ? codex : (options.runBlocker ?? null);
  const attention = deriveAttention(bot.thread, { unreachable: options.unreachable === true });
  const live = options.unreachable === true ? deriveAttention(bot.thread) : attention;
  const workUnknown = live.state !== attention.state;
  // A tap the owner owes on a handoff needs them like a pending request does; a request, when there
  // is one, keeps the line (it is the newest thing in the chat).
  const handoffs = bot.handoffs ?? null;
  const homeCard = bot.thread?.pendingRuntimeRequest ?? null;
  const waiting = homeCard ? null : (handoffs?.waiting ?? null);
  // A card in another of its chats needs you as one at home does; a home card, when there is one, is the row's.
  const side = homeCard ? null : (bot.sideCard ?? null);
  const status = waiting !== null || side !== null ? "needs-you" : rosterStatus(attention);
  const completed = bot.thread?.latestRunCompletedAt ? Date.parse(bot.thread.latestRunCompletedAt) : Number.NaN;
  // An answer it waits for is said instead of idle, never over news, a failure or work.
  const awaiting = attention.state === "idle" ? (handoffs?.awaiting ?? null) : null;
  const sideLine = side === null ? null : pendingRequestLabel(side.request.kind, side.detail?.requestId === side.request.id ? side.detail : null);
  const sideAt = side === null ? null : epochOf(side.request.createdAt);
  const homeAt = activityAt(bot.thread);
  return {
    slug: bot.slug,
    name: displayName(bot.name) || bot.slug,
    label: bot.label?.trim() ? bot.label.trim() : null,
    avatar: bot.avatar,
    pinned: bot.placement.pinned,
    section: normalizeSectionName(bot.placement.section),
    status,
    statusWord: waiting !== null ? "Handoff" : statusWord(status, homeCard?.kind ?? side?.request.kind),
    // A chat at work has messages, so a preview read before it began that found none is not known
    // now (statusLine's empty line), never "No messages yet" (measured: away-roster-e2e).
    statusLine: waiting ?? sideLine ?? awaiting ?? statusLine(workUnknown && bot.thread?.lastMessage === null ? { ...bot.thread, lastMessage: undefined } : bot.thread, attention, blocked, options.signInNames?.[bot.thread?.model?.instanceId ?? ""] ?? null),
    unread: attention.unread || waiting !== null || side !== null,
    // The newest of its home chat, a card in another chat and a handoff that waits on you (qa-2 c-10: never the row's creation time while an answer waits).
    activityAt: newest([homeAt, sideAt, waiting !== null ? (handoffs?.waitingAt ?? null) : null]),
    threadId: bot.thread?.id ?? null,
    latestRunCompletedAt: Number.isFinite(completed) ? completed : null,
    canMarkUnread: Number.isFinite(completed) && !attention.unread,
    stoppable: isStoppable(bot.thread, attention),
    ...(workUnknown ? { workUnknown: true } : {}),
    activeRunId: bot.thread?.activeRunId ?? null,
    // The card's: a new one waits out its hold in the sidebar (grace `holdRows`) wherever it is.
    pendingRequestId: homeCard?.id ?? side?.request.id ?? null,
    handoffWaiting: waiting !== null,
    primary: bot.primary === true,
    nameLoading: bot.nameLoading === true,
    waitingOnYou: (status === "idle" || status === "unread") && repliesAskYou(bot.thread),
    opensThreadId: waiting === null && side !== null ? side.threadId : null,
  };
}

/** The home thread's last message is the Bot's own reply (not a marker reply) and it asks you. */
export function repliesAskYou(thread: RosterThread | null): boolean {
  const message = thread?.lastMessage;
  if (!message || message.scripted === true || thread?.status === "failed" || (message.fromUser ?? message.role === "user") || message.role === "user") return false;
  return replyMarker(message.text) === null && asksYou(message.text);
}

/** Orders rows by a list of keys first (its order), then the rest by `rest`. */
function byList<T>(items: ReadonlyArray<T>, list: ReadonlyArray<string>, key: (item: T) => string, rest: (a: T, b: T) => number): Array<T> {
  const index = new Map(list.map((value, position) => [value, position] as const));
  return items.toSorted((a, b) => {
    const ia = index.get(key(a));
    const ib = index.get(key(b));
    if (ia !== undefined && ib !== undefined) return ia - ib;
    if (ia !== undefined) return -1;
    if (ib !== undefined) return 1;
    return rest(a, b);
  });
}

/**
 * Section headings show once the sidebar holds more than one group (shell design §2, as T3 shows its
 * labels only when they sort something): a section of the user's (or an import's), or Rooms below
 * the Bots. One default "Bots" list alone needs no title.
 */
export const showsSectionHeadings = (view: Pick<RosterView, "sectionNames">, others: { readonly rooms?: boolean } = {}): boolean =>
  view.sectionNames.length > 0 || others.rooms === true;

/** How much a pin's tile is owed a cell when the grid is full: waits on you, asks you, failed, the rest. */
const gridRank = (row: RosterRow): number => (row.status === "needs-you" ? 0 : row.waitingOnYou ? 1 : row.status === "error" ? 2 : 3);

/**
 * The pins that get the phone grid's `cells` when there are more pins than cells (QA Q-28): the
 * ones that need you first, then the rest in pin order. The grid shows them in pin order, so a
 * tile only moves when it comes in or goes out, never to the front.
 */
function gridPins(pinned: ReadonlyArray<RosterRow>, cells: number): ReadonlySet<string> {
  const ranked = pinned.map((row, position) => ({ row, position })).toSorted((a, b) => gridRank(a.row) - gridRank(b.row) || a.position - b.position);
  return new Set(ranked.slice(0, cells).map((entry) => entry.row.slug));
}

export function buildRosterView(bots: ReadonlyArray<RosterBotInput>, options: RosterViewOptions = {}): RosterView {
  const visible = bots.filter((bot) => !bot.placement.hidden).map((bot) => toRosterRow(bot, options));
  const pinOrder = options.pinOrder ?? [];
  const pinned = byList(
    visible.filter((row) => row.pinned),
    pinOrder,
    (row) => row.slug,
    byName,
  );
  const pinRank = new Map(pinned.map((row, position) => [row.slug, position] as const));
  const ownRank = new Map((options.ownOrder ?? []).map((slug, position) => [slug, position] as const));
  const byOwn = (a: RosterRow, b: RosterRow) => (ownRank.get(a.slug) ?? Number.MAX_SAFE_INTEGER) - (ownRank.get(b.slug) ?? Number.MAX_SAFE_INTEGER) || byName(a, b);
  const unpinned = options.sidebarOrder === "yours" ? byOwn : byActivity;
  const inSection = (a: RosterRow, b: RosterRow) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.pinned && b.pinned) return (pinRank.get(a.slug) ?? 0) - (pinRank.get(b.slug) ?? 0);
    return unpinned(a, b);
  };

  const named = new Map<string, Array<RosterRow>>();
  const unsectioned: Array<RosterRow> = [];
  for (const row of visible) {
    if (row.section === null) unsectioned.push(row);
    else named.set(row.section, [...(named.get(row.section) ?? []), row]);
  }
  const sectionNames = byList(
    [...named.keys()],
    (options.sectionOrder ?? []).map((name) => normalizeSectionName(name) ?? ""),
    (name) => name,
    (a, b) => collator.compare(a, b),
  );
  const sections: Array<RosterSectionView> = sectionNames.map((name) => ({
    id: `section:${name}`,
    title: name,
    name,
    rows: (named.get(name) ?? []).toSorted(inSection),
  }));
  if (unsectioned.length > 0) {
    sections.push({ id: DEFAULT_SECTION_ID, title: options.defaultSectionTitle ?? "Bots", name: null, rows: unsectioned.toSorted(inSection) });
  }

  const counts: Record<RosterStatus, number> = { "needs-you": 0, error: 0, unread: 0, working: 0, idle: 0 };
  for (const row of visible) counts[row.status] += 1;

  const limit = options.phonePinLimit;
  const capped = limit !== undefined && limit >= 1 && pinned.length > limit;
  const inGrid = capped ? gridPins(pinned, limit - 1) : null;
  const shown = inGrid === null ? pinned : pinned.filter((row) => inGrid.has(row.slug));
  const behind = inGrid === null ? [] : pinned.filter((row) => !inGrid.has(row.slug));
  const pinnedMore: RosterPinsMore | null = capped
    ? {
        rows: behind,
        count: behind.length,
        status: behind.some((row) => row.status === "needs-you") ? "needs-you" : behind.some((row) => row.status === "error") ? "error" : null,
      }
    : null;

  return {
    sections,
    pinned,
    pinnedShown: shown,
    pinnedMore,
    order: sections.flatMap((section) => section.rows),
    sectionNames,
    hiddenCount: bots.length - visible.length,
    counts,
  };
}

/**
 * The rail's avatars, top to bottom (shell design §4): the pins in pin order, then every other Bot
 * in the roster's order (its sections, each by activity).
 */
export function railRows(view: Pick<RosterView, "pinned" | "order">): ReadonlyArray<RosterRow> {
  return [...view.pinned, ...view.order.filter((row) => !row.pinned)];
}

/**
 * The phone home's list under its pin grid: the sidebar's sections in its order, without the pins
 * the grid shows (from two pins on; a lone pin stays a row), so a Bot sits in the same place on both.
 */
export function phoneSections(view: Pick<RosterView, "sections" | "pinnedShown">): ReadonlyArray<RosterSectionView> {
  if (view.pinnedShown.length < 2) return view.sections;
  return view.sections.map((section) => ({ ...section, rows: section.rows.filter((row) => !row.pinned) })).filter((section) => section.rows.length > 0);
}

/** ⌥↑ / ⌥↓ and ⌘1…9 on a phone, top to bottom as its home shows them: the grid's pins, then the list. */
export function phoneOrder(view: Pick<RosterView, "order" | "pinned" | "pinnedShown">): ReadonlyArray<RosterRow> {
  return view.pinnedShown.length < 2 ? view.order : railRows(view);
}

/**
 * The Bot ⌥↑ / ⌥↓ moves to: the next or previous one in `order`, staying put at either end.
 * From outside the roster (no Bot open, or a hidden one), ↓ starts at the top and ↑ at the bottom.
 */
export function stepRoster(order: ReadonlyArray<{ readonly slug: string }>, current: string | null, delta: 1 | -1): string | null {
  if (order.length === 0) return null;
  const index = current === null ? -1 : order.findIndex((row) => row.slug === current);
  if (index === -1) return (delta > 0 ? order[0] : order[order.length - 1])!.slug;
  return order[Math.min(order.length - 1, Math.max(0, index + delta))]!.slug;
}

/** Rows that need the user first, then the rest, each in roster order (palette "jump to"). */
export function triageOrder(order: ReadonlyArray<RosterRow>): ReadonlyArray<RosterRow> {
  // Working and idle Bots keep their roster order; only what waits on the user moves up.
  const rank = (row: RosterRow) => Math.min(ROSTER_STATUS_PRIORITY[row.status], ROSTER_STATUS_PRIORITY.working);
  return order.toSorted((a, b) => rank(a) - rank(b));
}

/** Moves `name` one step in a section order (adds the current display order first, so it sticks). */
export function moveSection(displayOrder: ReadonlyArray<string>, name: string, delta: 1 | -1): ReadonlyArray<string> {
  const order = [...displayOrder];
  const index = order.indexOf(name);
  const target = index + delta;
  if (index === -1 || target < 0 || target >= order.length) return order;
  [order[index], order[target]] = [order[target]!, order[index]!];
  return order;
}

/** A pin order after pinning or unpinning `slug` (pinning appends; unpinning removes). */
export function updatePinOrder(pinOrder: ReadonlyArray<string>, slug: string, pinned: boolean): ReadonlyArray<string> {
  const rest = pinOrder.filter((value) => value !== slug);
  return pinned ? [...rest, slug] : rest;
}
