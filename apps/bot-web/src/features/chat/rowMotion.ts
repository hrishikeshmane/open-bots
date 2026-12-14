/**
 * Entrances for chat rows that arrive while you watch (docs/design/motion/PLANS/003-chat-feed-arrivals.md).
 * WAAPI rather than CSS: whether a row is live is only known after React commits. Transform and
 * opacity only (composited, and `scrollHeight` never changes, so bottom anchoring holds); nothing
 * loops, nothing re-renders.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";

import { readCssDuration } from "~/lib/cssTime";
import { prefersReducedMotion } from "@open-bots/bot-ui/lib/reducedMotion";

import { firstChange } from "./feedTail";

/** More new rows than this in one commit is a sync burst, not a live arrival. */
export const MAX_ENTERING_ROWS = 4;

const CARDS: ReadonlySet<BotFeedRow["kind"]> = new Set(["draft", "approval", "question", "secret", "error", "plan"]);
/** Status lines and decoration fade in place: the working line, a folded turn, a time or day caption. */
const FADE_ONLY: ReadonlySet<BotFeedRow["kind"]> = new Set(["pending", "worked", "caption"]);
/**
 * Rows that hold a place at the end of the feed until something replaces them (the pending row,
 * a card waiting for you). They never anchor "what you already had": a reply, a chip or an
 * outcome that lands above or instead of them is still a live arrival.
 */
const LIVE_SLOTS: ReadonlySet<BotFeedRow["kind"]> = new Set(["pending", "draft", "approval", "question", "secret"]);
/** Cards waiting for you: resolving one swaps a tall card for a one-line outcome (or nothing). */
const WAITING_CARDS: ReadonlySet<BotFeedRow["kind"]> = new Set(["draft", "approval", "question", "secret"]);
const POSITIVE: ReadonlySet<string> = new Set(["sent", "allowed", "secret-saved"]);

/** The rows of one live commit, for the next one to compare against. */
export interface RowSnapshot {
  readonly keys: ReadonlySet<string>;
  /** A list whose every key is in `keys` (the one read): a later list is read only from where it changed from this one. */
  readonly rows: ReadonlyArray<BotFeedRow>;
  /** The first row that is not a day caption: history paging moves it down. */
  readonly first: string | null;
  /** Keys of the waiting cards among them. */
  readonly cards: ReadonlySet<string>;
  /** Keys of the rows a disclosure shows and hides: step lists, and what a quiet chip reveals (its reply, its fold). */
  readonly revealed: ReadonlySet<string>;
}

const keysOf = (rows: ReadonlyArray<BotFeedRow>, kinds: ReadonlySet<BotFeedRow["kind"]>) => new Set(rows.filter((row) => kinds.has(row.kind)).map((row) => row.key));
const REVEALED: ReadonlySet<BotFeedRow["kind"]> = new Set(["steps", "assistant", "worked"]);

const firstKey = (rows: ReadonlyArray<BotFeedRow>) => rows.find((row) => row.kind !== "caption")?.key ?? null;

/** `previous` comes back as is when only the rows' contents changed (every streamed frame). */
export function snapshotRows(rows: ReadonlyArray<BotFeedRow>, previous: RowSnapshot | null = null): RowSnapshot {
  const first = firstKey(rows);
  if (previous !== null && previous.first === first && previous.keys.size === rows.length && knownFrom(rows, previous, firstChange(previous.rows, rows))) return previous;
  return { keys: new Set(rows.map((row) => row.key)), rows, first, cards: keysOf(rows, WAITING_CARDS), revealed: keysOf(rows, REVEALED) };
}

/** Every row from `from` on has a key in `snapshot` (the rows before it are the snapshot's own). */
function knownFrom(rows: ReadonlyArray<BotFeedRow>, snapshot: RowSnapshot, from: number): boolean {
  for (let index = from; index < rows.length; index += 1) if (!snapshot.keys.has(rows[index]!.key)) return false;
  return true;
}

export interface Departures {
  readonly any: boolean;
  /** A waiting card left: it just resolved. */
  readonly card: boolean;
  /** Only what a disclosure reveals left (step lists, a quiet run's reply and fold): it closed, and closing is instant. */
  readonly disclosure: boolean;
}

/** Which rows left since `previous`. */
export function departures(previous: RowSnapshot, next: RowSnapshot): Departures {
  if (next === previous) return { any: false, card: false, disclosure: false };
  let any = false;
  let card = false;
  let disclosure = true;
  for (const key of previous.keys) {
    if (next.keys.has(key)) continue;
    any = true;
    if (previous.cards.has(key)) card = true;
    if (!previous.revealed.has(key)) disclosure = false;
  }
  return { any, card, disclosure: any && disclosure };
}

/**
 * The rows of this commit that animate in, given the previous live commit's snapshot:
 * - new rows after the last one you already had (live slots aside), only while you are at the
 *   bottom (otherwise the pill says "New messages");
 * - a step list that opened ("Worked for Xs ›", the pending row's toggle), wherever it is;
 * - nothing when older rows were prepended (history paging) or in a burst of more than
 *   MAX_ENTERING_ROWS new rows (a sync, a reconnect).
 */
export function enteringRows(rows: ReadonlyArray<BotFeedRow>, previous: RowSnapshot, atBottom: boolean): ReadonlyArray<BotFeedRow> {
  if (previous.first !== null && firstKey(rows) !== previous.first && rows.some((row) => row.key === previous.first)) return [];
  // Step lists a fold just opened don't count toward the burst cap: opening is your click, and
  // a run that interleaves text and tools opens five or more of them at once.
  // The rows before where the list changed are the snapshot's own: known, none of them new.
  const from = firstChange(previous.rows, rows);
  let fresh = 0;
  let opened = 0;
  let anchor = -1;
  for (let index = from; index < rows.length; index += 1) {
    const row = rows[index]!;
    if (!previous.keys.has(row.key)) {
      if (row.kind === "steps") opened += 1;
      else fresh += 1;
    } else if (!LIVE_SLOTS.has(row.kind)) anchor = index;
  }
  for (let index = from - 1; anchor === -1 && index >= 0; index -= 1) if (!LIVE_SLOTS.has(rows[index]!.kind)) anchor = index;
  if ((fresh === 0 && opened === 0) || fresh > MAX_ENTERING_ROWS) return [];
  const entering: Array<BotFeedRow> = [];
  for (let index = from; index < rows.length; index += 1) {
    const row = rows[index]!;
    if (!previous.keys.has(row.key) && (row.kind === "steps" || (atBottom && index > anchor))) entering.push(row);
  }
  return entering;
}

/** Motion tokens (packages/bot-ui/src/styles/theme.css), read once per commit that animates. */
export interface RowMotion {
  readonly reduced: boolean;
  readonly rtl: boolean;
  readonly enterMs: number;
  /** The step list's drop under its toggle (--duration-reveal). */
  readonly revealMs: number;
  readonly easeOut: string;
  /** px: `--motion-rise` (chips, lines, the step list) and `--motion-rise-lg` (bubbles, cards). */
  readonly rise: number;
  readonly riseLg: number;
  readonly springMs: number;
  readonly spring: string;
  readonly popFrom: number;
  /** Your sent bubble and a reply's first bubble (--duration-arrive). */
  readonly arriveMs: number;
  /** px and scale your sent bubble rises from (--motion-send-rise, --motion-send-from). */
  readonly sendRise: number;
  readonly sendFrom: number;
  /** The scale a reply's first bubble grows from (--motion-reply-from). */
  readonly replyFrom: number;
}

/**
 * The tokens, read once per document (theme.css never changes them at runtime): reading :root's
 * computed style on every glide cost a style pass each time (perf review).
 */
const tokensOf = new WeakMap<object, Omit<RowMotion, "reduced" | "rtl">>();

export function readRowMotion(root: HTMLElement): RowMotion {
  let tokens = tokensOf.get(document.documentElement);
  if (tokens === undefined) {
    tokens = readTokens();
    tokensOf.set(document.documentElement, tokens);
  }
  return { reduced: prefersReducedMotion(), rtl: getComputedStyle(root).direction === "rtl", ...tokens };
}

function readTokens(): Omit<RowMotion, "reduced" | "rtl"> {
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  // Lengths and plain numbers only (`4px`, `0.8`): a duration goes through readCssDuration, since
  // the minified CSS spells `200ms` as `.2s` (B1).
  const number = (name: string, fallback: number) => {
    const value = Number.parseFloat(token(name, ""));
    return Number.isFinite(value) ? value : fallback;
  };
  const easeOut = token("--ease-out", "cubic-bezier(0.23, 1, 0.32, 1)");
  return {
    enterMs: readCssDuration("--duration-enter", 200, styles),
    revealMs: readCssDuration("--duration-reveal", 150, styles),
    easeOut,
    rise: number("--motion-rise", 4),
    riseLg: number("--motion-rise-lg", 8),
    springMs: readCssDuration("--duration-spring", 440, styles),
    // linear() springs need a recent browser; elsewhere the pop just eases out.
    spring: CSS.supports("transition-timing-function", "linear(0, 1)") ? token("--ease-spring", easeOut) : easeOut,
    popFrom: number("--motion-pop-from", 0.8),
    arriveMs: readCssDuration("--duration-arrive", 280, styles),
    sendRise: number("--motion-send-rise", 16),
    sendFrom: number("--motion-send-from", 0.9),
    replyFrom: number("--motion-reply-from", 0.94),
  };
}

/**
 * The step list's toggle was last pressed from the keyboard (bot-ui FeedRows marks
 * `data-input`): the run's "Worked for" fold or quiet chip, or the pending row's toggle while it runs.
 */
function openedFromKeyboard(node: HTMLElement, runId: string | null): boolean {
  const feed = node.parentElement;
  if (feed === null || runId === null) return false;
  // "Worked for Xs ›" and a quiet run's chip both control `steps-<runId>` (opening the chip
  // reveals the fold too); a live run's is the pending row's toggle. The one pressed last decides.
  const toggles = [...feed.querySelectorAll<HTMLElement>(`[aria-controls="${CSS.escape(`steps-${runId}`)}"][data-input], [data-row-key="pending"] button[data-input]`)];
  const last = toggles.reduce<HTMLElement | null>((latest, toggle) => (latest === null || Number(toggle.dataset.inputAt) > Number(latest.dataset.inputAt) ? toggle : latest), null);
  return last?.dataset.input === "keyboard";
}

/** One row's entrance (see the table in PLANS/003). `node` is the row's `data-row-key` wrapper. */
export function animateRowEntrance(node: HTMLElement, row: BotFeedRow, motion: RowMotion): void {
  if (typeof node.animate !== "function") return; // jsdom (tests) has no WAAPI
  // The first run's rows move only while it plays; shown at once (a reload), they just are.
  if (row.kind === "first-run" && !row.entrance) return;
  const timing = { duration: motion.enterMs, easing: motion.easeOut };
  if (row.kind === "steps") {
    if (openedFromKeyboard(node, row.runId)) return; // keyboard actions never animate
    // The log drops into place under its toggle (enter-drop: 150 ms, 4 px from above). The list
    // only, not the row: when it is the turn's first row it carries the avatar header, which
    // was already on screen one row lower.
    const list = node.querySelector<HTMLElement>("[data-testid='step-list']") ?? node;
    const drop = { duration: motion.revealMs, easing: motion.easeOut };
    list.animate(motion.reduced ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: `translateY(${-motion.rise}px)` }, { opacity: 1, transform: "translateY(0)" }], drop);
    return;
  }
  if (motion.reduced || FADE_ONLY.has(row.kind)) {
    node.animate([{ opacity: 0 }, { opacity: 1 }], timing);
    return;
  }
  const arrive = { duration: motion.arriveMs, easing: motion.easeOut };
  // Your message, sent from this window: it leaves the composer as an object, rising and growing
  // from its bottom-end corner (the composer's side). From elsewhere it rises like any row.
  if (row.kind === "user" && row.local === "sending") {
    node.style.transformOrigin = motion.rtl ? "bottom left" : "bottom right";
    node.animate([{ opacity: 0, transform: `translateY(${motion.sendRise}px) scale(${motion.sendFrom})` }, { opacity: 1, transform: "translateY(0) scale(1)" }], arrive);
    return;
  }
  // A reply's first bubble grows from its top-start corner (the Bot's side), streaming or not;
  // its words then type in (pacedReply). A bubble that continues the turn just fades in.
  if (row.kind === "assistant") {
    if (row.header === null) {
      node.animate([{ opacity: 0 }, { opacity: 1 }], timing);
      return;
    }
    node.style.transformOrigin = motion.rtl ? "top right" : "top left";
    node.animate([{ opacity: 0, transform: `scale(${motion.replyFrom})` }, { opacity: 1, transform: "scale(1)" }], arrive);
    return;
  }
  const card = CARDS.has(row.kind) || (row.kind === "first-run" && row.bubble.id === "jobs");
  const rise = row.kind === "user" || card ? motion.riseLg : motion.rise;
  // Cards grow from their top-start corner (the avatar side); only they scale.
  if (card) node.style.transformOrigin = motion.rtl ? "top right" : "top left";
  const scale = card ? 0.98 : 1;
  node.animate([{ opacity: 0, transform: `translateY(${rise}px) scale(${scale})` }, { opacity: 1, transform: "translateY(0) scale(1)" }], timing);
  if (row.kind === "outcome" && POSITIVE.has(row.icon)) {
    // "It worked": the check pops on the spring while the line fades in (opacity comes from the row).
    node.querySelector<SVGElement>("[data-outcome-icon]")?.animate([{ transform: `scale(${motion.popFrom})` }, { transform: "scale(1)" }], { duration: motion.springMs, easing: motion.spring });
  }
}
