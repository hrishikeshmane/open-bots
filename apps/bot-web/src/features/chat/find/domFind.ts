/**
 * Find in the chat's DOM: the text a person reads in the loaded messages (user bubbles and replies,
 * the elements marked `data-find-text`), matched with bot-kit `findOccurrences` across the text
 * nodes of one message (a match may span **bold** and plain parts), never inside buttons ("Copy",
 * "Show more"). Matches come oldest first, as Ranges, painted with the CSS Custom Highlight API
 * (`::highlight(chat-find)` and `chat-find-active` in styles/index.css) where the browser has it.
 */
import { findOccurrences } from "@open-bots/bot-kit/search";
import { EXPAND_EVENT } from "@open-bots/bot-ui/chat/events";

export interface FeedMatch {
  readonly range: Range;
  /** The feed row it is in (`data-row-key`). */
  readonly rowKey: string;
  /** Its place among the row's matches, for keeping the selection when the rows change. */
  readonly occurrence: number;
}

const SKIP = "button, [data-find-skip], style, script, svg";
const BLOCK = "p, li, h1, h2, h3, h4, h5, h6, pre, td, th, blockquote, div, [data-find-text]";

/** Every match of `query` in the loaded messages under `root`, oldest first. */
export function findInFeed(root: HTMLElement, query: string): ReadonlyArray<FeedMatch> {
  if (query.trim() === "") return [];
  const found: Array<FeedMatch> = [];
  for (const host of root.querySelectorAll<HTMLElement>("[data-find-text]")) {
    const rowKey = host.closest<HTMLElement>("[data-row-key]")?.dataset.rowKey;
    if (!rowKey) continue;
    // The message's text, node by node; text in different blocks is kept apart by a newline a
    // query can't hold (a find field is one line), so "end of one paragraph" + "start of the next" never matches.
    const nodes: Array<{ readonly node: Text; readonly start: number }> = [];
    let text = "";
    let block: Element | null = null;
    const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => (node.parentElement?.closest(SKIP) && host.contains(node.parentElement.closest(SKIP)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
      if (node.data === "") continue;
      const nodeBlock = node.parentElement?.closest(BLOCK) ?? null;
      if (block !== null && nodeBlock !== block) text += "\n";
      block = nodeBlock;
      nodes.push({ node, start: text.length });
      text += node.data;
    }
    // A position in `text` as (node, offset): the node it falls in; an end offset may sit at a node's end.
    const at = (position: number, end: boolean): [Text, number] | null => {
      for (let index = nodes.length - 1; index >= 0; index -= 1) {
        const entry = nodes[index]!;
        if (end ? position > entry.start : position >= entry.start) return [entry.node, Math.min(position - entry.start, entry.node.data.length)];
      }
      return null;
    };
    let occurrence = 0;
    for (const [start, end] of findOccurrences(text, query)) {
      const from = at(start, false);
      const to = at(end, true);
      if (from === null || to === null) continue;
      const range = document.createRange();
      range.setStart(from[0], from[1]);
      range.setEnd(to[0], to[1]);
      found.push({ range, rowKey, occurrence });
      occurrence += 1;
    }
  }
  return found;
}

/**
 * Every match as the find's decisions count them (findDecision.ts), oldest first: the rendered ones,
 * and, for a row the feed draws without its content because it is far from the view (Feed's window:
 * an empty wrapper, or a row inside a spacer with no element at all), the matches in its text, as the
 * server counts them. They are counted, never painted: the feed renders the active match's row (Feed
 * `keep`), and a far row's matches are off screen. `rows`: the feed's rows in order, from the window's
 * model (FeedHandle `rows`), never read from the DOM.
 */
export function matchIdsInFeed(rows: ReadonlyArray<{ readonly key: string; readonly filled: boolean }>, found: ReadonlyArray<FeedMatch>, query: string, textOf: (rowKey: string) => string | null): ReadonlyArray<{ readonly rowKey: string; readonly occurrence: number }> {
  if (query.trim() === "" || rows.every((row) => row.filled)) return found.map(({ rowKey, occurrence }) => ({ rowKey, occurrence }));
  const byRow = new Map<string, Array<FeedMatch>>();
  for (const match of found) {
    const list = byRow.get(match.rowKey);
    if (list) list.push(match);
    else byRow.set(match.rowKey, [match]);
  }
  const ids: Array<{ readonly rowKey: string; readonly occurrence: number }> = [];
  for (const { key: rowKey, filled } of rows) {
    if (filled) {
      for (const match of byRow.get(rowKey) ?? []) ids.push({ rowKey, occurrence: match.occurrence });
      continue;
    }
    const text = textOf(rowKey);
    if (text === null) continue;
    const count = findOccurrences(text, query).length;
    for (let occurrence = 0; occurrence < count; occurrence += 1) ids.push({ rowKey, occurrence });
  }
  return ids;
}

type HighlightRegistry = { set(name: string, value: unknown): void; delete(name: string): void };
const registry = (): HighlightRegistry | null => {
  const css = globalThis.CSS as unknown as { highlights?: HighlightRegistry } | undefined;
  return typeof Highlight === "function" && css?.highlights ? css.highlights : null;
};

/** Paints every match and the active one (no-op without the Highlight API: the active row is ringed instead). */
export function paintMatches(matches: ReadonlyArray<FeedMatch>, active: FeedMatch | null): boolean {
  const highlights = registry();
  if (highlights === null) return false;
  highlights.set("chat-find", new Highlight(...matches.filter((match) => match !== active).map((match) => match.range)));
  if (active === null) highlights.delete("chat-find-active");
  else highlights.set("chat-find-active", new Highlight(active.range));
  return true;
}

export function clearMatches(): void {
  const highlights = registry();
  highlights?.delete("chat-find");
  highlights?.delete("chat-find-active");
}

/** The find bar, which floats over the feed's top. */
const FIND_BAR = "[data-testid=chat-find]";

/**
 * The part of the feed a person sees (viewport px): below the floating header (the scroller's top
 * padding) and the find bar over it, above the composer and whatever is docked on it (the
 * scroller's bottom padding: ChatView's `bottomInset`). On a phone with a card docked that is a
 * strip a fraction of the scroller's height (qa-2 b-14: 148 to 268 of 844).
 */
export function visibleBand(scroller: HTMLElement): { readonly top: number; readonly bottom: number } {
  const box = scroller.getBoundingClientRect();
  const style = getComputedStyle(scroller);
  let top = box.top + (Number.parseFloat(style.paddingTop) || 0);
  const bottom = box.bottom - (Number.parseFloat(style.paddingBottom) || 0);
  const bar = scroller.ownerDocument.querySelector<HTMLElement>(FIND_BAR)?.getBoundingClientRect();
  if (bar && bar.height > 0 && bar.bottom > top && bar.top < bottom) top = bar.bottom;
  // A band too thin to read anything in (a tall dock on a short screen) is the scroller's own.
  return bottom - top >= 24 ? { top, bottom } : { top: box.top, bottom: box.bottom };
}

/** Scrolls the feed so the match sits a third of the way down the part a person sees (clear of the header, find bar and dock). */
export function revealMatch(scroller: HTMLElement, match: FeedMatch): void {
  // A folded long reply opens first, so the match is on screen (bot-ui AssistantBody).
  const start = match.range.startContainer;
  (start instanceof Element ? start : start.parentElement)?.closest("[data-folded]")?.dispatchEvent(new CustomEvent(EXPAND_EVENT));
  const rect = match.range.getBoundingClientRect();
  if (rect.height === 0 && rect.width === 0) {
    scroller.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(match.rowKey)}"]`)?.scrollIntoView({ block: "center" });
    return;
  }
  const band = visibleBand(scroller);
  const height = band.bottom - band.top;
  const margin = Math.min(8, height * 0.1);
  const visible = rect.top >= band.top + margin && rect.bottom <= band.bottom - margin;
  // A third of the way down the band (a tall match: as far down as still shows it whole).
  if (!visible) scroller.scrollTop += rect.top - band.top - Math.min(height / 3, Math.max(0, height - rect.height));
}
