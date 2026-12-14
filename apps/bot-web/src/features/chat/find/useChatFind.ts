/**
 * ⌘F in a chat: the server (T3's `searchThread`, `~/lib/chatFind`) finds the query in the whole
 * chat and counts every match, loaded or not; the page marks the ones rendered (domFind.ts) and,
 * when the active match's message isn't loaded yet, loads older pages (keeping your place) until it
 * is. Counted newest first ("1 of 7" is the latest match); ↑ / Enter goes older, ↓ / Shift+Enter
 * newer, wrapping round. A search result opens it on its message (bot-kit `locateMatchRow`),
 * paging back to it the same way. What happens after each scan, and the cap on paging, is
 * findDecision.ts.
 */
import { locateMatchRow } from "@open-bots/bot-kit/search";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import type { ChatFindState } from "@open-bots/t3-adapter";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";

import { nextFindIndex, useChatFind as useServerFind } from "../../../lib/chatFind";
import { whenRow } from "../../../lib/feedRows";
import type { FeedHandle } from "../Feed";
import { clearMatches, findInFeed, matchIdsInFeed, paintMatches, revealMatch, type FeedMatch } from "./domFind";
import { decideFind, sameMatch as same, type MatchId, type Seek } from "./findDecision";
import { registerChatForFind, takeChatFind, useChatFindRequest } from "./intent";
import { useInBackground } from "../../../app/shell/BackgroundChat";

export { FIND_PAGE_BUDGET } from "./findDecision";
const SCAN_DEBOUNCE_MS = 120;
/** Asks the server for the newest match: it clamps an index past the last one to the last. */
const NEWEST = 2 ** 31 - 1;
export const FIND_ERROR_NOTE = "Couldn't search this chat";

export interface ChatFind {
  readonly open: boolean;
  readonly query: string;
  readonly setQuery: (query: string) => void;
  /** Every match in the chat, loaded or not. */
  readonly total: number;
  /** The active match counted from the newest (1-based), or 0. */
  readonly position: number;
  readonly searching: boolean;
  /** A one-line note: "That match is further back", "Couldn't search this chat". */
  readonly note: string | null;
  readonly older: () => void;
  readonly newer: () => void;
  readonly close: () => void;
  /** Bumped on every open request, so the bar focuses and selects its text again. */
  readonly focusKey: number;
  /** The rows the feed keeps rendered however far from the view: the active match's, an opened result's. */
  readonly keep: ReadonlyArray<string>;
}

const idOf = (match: FeedMatch): MatchId => ({ rowKey: match.rowKey, occurrence: match.occurrence });

/** The amber ring on a row (theme.css `[data-attention]`), where no text highlight can show it. */
function ring(scroller: HTMLElement, rowKey: string): void {
  // A row far up may sit in a spacer with no element: the window draws it first (lib/feedRows).
  whenRow(rowKey, (row) => ringRow(row), { scope: scroller });
}

function ringRow(row: HTMLElement): void {
  row.scrollIntoView({ block: "center" });
  delete row.dataset.attention;
  void row.offsetWidth;
  row.dataset.attention = "";
  window.setTimeout(() => {
    delete row.dataset.attention;
  }, 2_400);
}

export function useChatFind(options: {
  readonly threadId: string;
  readonly rows: ReadonlyArray<BotFeedRow>;
  readonly history: { readonly hasMore: boolean; readonly loading: boolean; readonly error: string | null } | null;
  readonly feed: RefObject<FeedHandle | null>;
}): ChatFind {
  const { threadId, rows, feed } = options;
  const hasMore = options.history?.hasMore === true;
  const [open, setOpen] = useState(false);
  const [query, setQueryState] = useState("");
  // The server's index of the active match (oldest first); null: the newest.
  const [selected, setSelected] = useState<number | null>(null);
  const [matches, setMatches] = useState<ReadonlyArray<FeedMatch>>([]);
  const [active, setActive] = useState<MatchId | null>(null);
  // The row of the server's active match, and which answer (`serverKey`) it was placed for.
  const [activeRow, setActiveRow] = useState<{ readonly key: string; readonly row: string } | null>(null);
  const [seek, setSeek] = useState<Seek | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [scanTick, setScanTick] = useState(0);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loading = useRef(false);

  const server = useServerFind(open ? threadId : null, query, selected ?? NEWEST);
  // Stepping asks for another index: the count stays while that answer is on its way.
  const lastReady = useRef<ChatFindState | null>(null);
  if (server.status === "ready") lastReady.current = server;
  const shown = server.status === "ready" ? server : server.status === "loading" && lastReady.current?.query === server.query ? lastReady.current : null;
  const total = shown?.total ?? 0;
  const activeIndex = shown?.match ? shown.activeIndex : null;
  const serverKey = shown === null ? null : `${shown.query}|${shown.activeIndex}`;
  const matchEntry = shown?.match?.entryId ?? null;
  const matchOccurrence = shown?.match?.occurrence ?? 0;
  const serverAnswer = useMemo(
    () => (serverKey === null ? null : { total, match: matchEntry === null ? null : { entryId: matchEntry, occurrence: matchOccurrence }, key: serverKey }),
    [serverKey, total, matchEntry, matchOccurrence],
  );

  // Under the Settings modal ⌘F is the browser's again (and the find command isn't offered).
  const background = useInBackground();
  useEffect(() => (background ? undefined : registerChatForFind()), [background]);

  // ⌘F, or a search result for this chat.
  const request = useChatFindRequest(threadId);
  useEffect(() => {
    if (request === null) return;
    takeChatFind(request);
    setOpen(true);
    setFocusKey((key) => key + 1);
    setNote(null);
    if (request.query !== "") {
      setQueryState(request.query);
      setSelected(null);
      setActive(null);
    }
    setSeek(request.target !== null ? { reason: "target", pages: 0, target: request.target } : null);
  }, [request]);

  const setQuery = useCallback((next: string) => {
    setQueryState(next);
    setNote(null);
    setSelected(null);
    setActive(null);
    setSeek(null);
  }, []);

  // One older page (the feed keeps the view still), then a fresh scan.
  const loadOlder = useCallback(async () => {
    const handle = feed.current;
    if (handle === null || loading.current) return;
    loading.current = true;
    setLoadingOlder(true);
    let outcome = "error";
    try {
      outcome = await handle.loadEarlier();
    } finally {
      loading.current = false;
      setLoadingOlder(false);
    }
    if (outcome === "error") {
      setSeek(null);
      setNote("Couldn't load earlier messages");
    }
    // Another load is under way (the feed's own top sentinel): look again once it can have landed.
    if (outcome === "busy") window.setTimeout(() => setScanTick((tick) => tick + 1), 300);
    else setScanTick((tick) => tick + 1);
  }, [feed]);

  // A row's text, for counting the matches in a row the feed emptied (see `scan`).
  const textOfRow = useRef(new Map<string, string>());
  textOfRow.current = useMemo(() => {
    const texts = new Map<string, string>();
    for (const row of rows) if ((row.kind === "user" || row.kind === "assistant") && typeof row.text === "string") texts.set(row.key, row.text);
    return texts;
  }, [rows]);

  const rowsOf = useCallback(
    (entryId: string) => rows.flatMap((row) => ((row as { readonly messageId?: string }).messageId === entryId ? [row.key] : [])),
    [rows],
  );

  // Scan after every change of the rows, the server's answer, a loaded page or the feed's own DOM
  // (a reply rendering, Show more), then decide what is active and whether to page further.
  const decide = useRef<(found: ReadonlyArray<MatchId>) => void>(() => undefined);
  // Set after each commit (never during render): the scan's frame always reads the newest state.
  useLayoutEffect(() => {
    decide.current = decideNow;
  });
  const decideNow = (found: ReadonlyArray<MatchId>) => {
    const next = decideFind(seek, { found, server: serverAnswer, rowsOf, hasMore, locate: (target) => locateMatchRow(rows, target) });
    if (!same(next.active, active) && !(next.active === null && active === null)) setActive(next.active);
    const placed = next.row === null || serverAnswer === null ? null : { key: serverAnswer.key, row: next.row };
    if (placed?.key !== activeRow?.key || placed?.row !== activeRow?.row) setActiveRow(placed);
    if (next.seek !== seek) setSeek(next.seek);
    if (next.note !== undefined) setNote(next.note);
    if (next.select !== undefined) setSelected(next.select);
    const scroller = feed.current?.scroller ?? null;
    if (next.ring !== null && scroller !== null) ring(scroller, next.ring);
    if (next.load) void loadOlder();
  };

  // The page marks what the server searched: its settled query.
  const markQuery = server.query;
  const scan = useCallback(() => {
    const scroller = feed.current?.scroller ?? null;
    const found = scroller === null || markQuery === "" ? [] : findInFeed(scroller, markQuery);
    setMatches(found);
    // Rows the feed emptied far from the view count by their text (domFind matchIdsInFeed).
    decide.current(scroller === null ? [] : matchIdsInFeed(feed.current?.rows() ?? [], found, markQuery, (key) => textOfRow.current.get(key) ?? null));
  }, [feed, markQuery]);

  useLayoutEffect(() => {
    if (!open) return;
    if (loading.current) return;
    const frame = requestAnimationFrame(scan);
    return () => cancelAnimationFrame(frame);
    // rows: new or older rows; scanTick: a page finished loading; serverAnswer: another match.
  }, [open, scan, rows, scanTick, serverAnswer, seek?.reason]);

  // The feed's DOM changes without new rows (a reply's markdown renders, Show more): scan again.
  useEffect(() => {
    const scroller = feed.current?.scroller ?? null;
    if (!open || scroller === null) return;
    let timer: number | null = null;
    const observer = new MutationObserver(() => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        if (!loading.current) scan();
      }, SCAN_DEBOUNCE_MS);
    });
    observer.observe(scroller, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [open, feed, scan]);

  // Paint, and bring a newly active match into view (once per step: streaming never scrolls you).
  const activeMatch = active === null ? null : (matches.find((match) => same(idOf(match), active)) ?? null);
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (!open) {
      clearMatches();
      revealed.current = null;
      return;
    }
    const painted = paintMatches(matches, activeMatch);
    const scroller = feed.current?.scroller ?? null;
    // Only once the scan placed this answer's match: until then the active row is the last step's.
    if (scroller === null || activeRow === null || activeRow.key !== serverKey || revealed.current === serverKey) return;
    revealed.current = serverKey;
    if (activeMatch !== null) {
      revealMatch(scroller, activeMatch);
      if (!painted) ring(scroller, activeMatch.rowKey);
    } else ring(scroller, activeRow.row);
  }, [open, matches, activeMatch, activeRow, serverKey, feed]);
  useEffect(() => () => clearMatches(), []);

  const step = useCallback(
    (by: 1 | -1) => {
      if (total === 0 || activeIndex === null) return;
      setNote(null);
      setSeek(null);
      setSelected(nextFindIndex(activeIndex, total, by));
    },
    [total, activeIndex],
  );
  const older = useCallback(() => step(-1), [step]);
  const newer = useCallback(() => step(1), [step]);

  const close = useCallback(() => {
    setOpen(false);
    setSeek(null);
    setNote(null);
  }, []);

  const keep = useMemo(() => {
    if (!open) return [];
    const keys = new Set<string>();
    if (matchEntry !== null) for (const key of rowsOf(matchEntry)) keys.add(key);
    if (activeRow !== null) keys.add(activeRow.row);
    const located = seek?.reason === "target" ? locateMatchRow(rows, seek.target) : null;
    if (located !== null) keys.add(located);
    return [...keys];
  }, [open, matchEntry, rowsOf, activeRow, seek, rows]);

  const trimmed = query.trim();
  const pending = trimmed !== "" && (trimmed !== server.query || server.status === "loading");
  return {
    open,
    query,
    setQuery,
    total,
    position: activeIndex === null ? 0 : total - activeIndex,
    searching: open && (pending || loadingOlder),
    note: note ?? (server.status === "error" ? FIND_ERROR_NOTE : null),
    older,
    newer,
    close,
    focusKey,
    keep,
  };
}
