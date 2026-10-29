/**
 * ⌘F in a chat: finds a query in the loaded messages and, when there are none or you step past
 * the oldest, loads older pages (keeping your place) until it finds one or the chat's start.
 * Counted newest first ("1 of 7" is the latest match); ↑ / Enter goes older, ↓ / Shift+Enter newer,
 * wrapping only once the whole history is loaded. A search result opens it on its message
 * (bot-kit `locateMatchRow`), paging back to it the same way. What happens after each scan, and
 * the cap on paging, is findDecision.ts.
 */
import { locateMatchRow } from "@open-bots/bot-kit/search";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import type { FeedHandle } from "../Feed";
import { clearMatches, findInFeed, paintMatches, revealMatch, type FeedMatch } from "./domFind";
import { decideFind, sameMatch as same, type MatchId, type Paging } from "./findDecision";
import { registerChatForFind, takeChatFind, useChatFindRequest } from "./intent";
import { useInBackground } from "../../../app/shell/BackgroundChat";

export { FIND_PAGE_BUDGET } from "./findDecision";
const SCAN_DEBOUNCE_MS = 120;

export interface ChatFind {
  readonly open: boolean;
  readonly query: string;
  readonly setQuery: (query: string) => void;
  /** Matches loaded (all of them once `complete`). */
  readonly total: number;
  /** The active match counted from the newest (1-based), or 0. */
  readonly position: number;
  readonly searching: boolean;
  /** More history may hold matches. */
  readonly more: boolean;
  /** A one-line note: "No older matches", "Couldn't load earlier messages". */
  readonly note: string | null;
  readonly older: () => void;
  readonly newer: () => void;
  readonly close: () => void;
  /** Bumped on every open request, so the bar focuses and selects its text again. */
  readonly focusKey: number;
}

const idOf = (match: FeedMatch): MatchId => ({ rowKey: match.rowKey, occurrence: match.occurrence });

/** The amber ring on a row (theme.css `[data-attention]`), where no text highlight can show it. */
function ring(scroller: HTMLElement, rowKey: string): void {
  const row = scroller.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(rowKey)}"]`);
  if (!row) return;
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
  const [scanQuery, setScanQuery] = useState("");
  const [matches, setMatches] = useState<ReadonlyArray<FeedMatch>>([]);
  const [active, setActive] = useState<MatchId | null>(null);
  const [paging, setPaging] = useState<Paging | null>(null);
  // The query whose search ran out of pages (findDecision.ts): no more paging for it.
  const [exhausted, setExhausted] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [scanTick, setScanTick] = useState(0);
  const loading = useRef(false);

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
    setExhausted(null);
    if (request.query !== "") {
      setQueryState(request.query);
      setScanQuery(request.query);
      setActive(null);
    }
    setPaging(request.target !== null ? { reason: "target", pages: 0, target: request.target } : null);
  }, [request]);

  const setQuery = useCallback((next: string) => {
    setQueryState(next);
    setNote(null);
    setActive(null);
    setPaging(null);
    setExhausted(null);
  }, []);
  useEffect(() => {
    if (query === scanQuery) return;
    const timer = window.setTimeout(() => setScanQuery(query), SCAN_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query, scanQuery]);

  // One older page (the feed keeps the view still), then a fresh scan.
  const loadOlder = useCallback(async () => {
    const handle = feed.current;
    if (handle === null || loading.current) return;
    loading.current = true;
    let outcome = "error";
    try {
      outcome = await handle.loadEarlier();
    } finally {
      loading.current = false;
    }
    if (outcome === "error") {
      setPaging(null);
      setNote("Couldn't load earlier messages");
    }
    // Another load is under way (the feed's own top sentinel): look again once it can have landed.
    if (outcome === "busy") window.setTimeout(() => setScanTick((tick) => tick + 1), 300);
    else setScanTick((tick) => tick + 1);
  }, [feed]);

  // Scan after every change of the rows, the query, a loaded page or the feed's own DOM (a reply
  // rendering, Show more), then decide what is active and whether to page further.
  const decide = useRef<(found: ReadonlyArray<FeedMatch>) => void>(() => undefined);
  // Set after each commit (never during render): the scan's frame always reads the newest state.
  useLayoutEffect(() => {
    decide.current = decideNow;
  });
  const decideNow = (found: ReadonlyArray<FeedMatch>) => {
    const next = decideFind(
      { active, paging, exhausted },
      { found: found.map(idOf), query: scanQuery, hasMore, locate: (target) => locateMatchRow(rows, target) },
    );
    if (!same(next.active, active) && !(next.active === null && active === null)) setActive(next.active);
    if (next.paging !== paging) setPaging(next.paging);
    if (next.exhausted !== exhausted) setExhausted(next.exhausted);
    if (next.note !== undefined) setNote(next.note);
    const scroller = feed.current?.scroller ?? null;
    if (next.ring !== null && scroller !== null) ring(scroller, next.ring);
    if (next.load) void loadOlder();
  };

  const scan = useCallback(() => {
    const scroller = feed.current?.scroller ?? null;
    const found = scroller === null || scanQuery.trim() === "" ? [] : findInFeed(scroller, scanQuery);
    setMatches(found);
    decide.current(found);
  }, [feed, scanQuery]);

  useLayoutEffect(() => {
    if (!open) return;
    if (loading.current) return;
    const frame = requestAnimationFrame(scan);
    return () => cancelAnimationFrame(frame);
    // rows: new or older rows; scanTick: a page finished loading.
  }, [open, scan, rows, scanTick]);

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

  // Paint, and bring a newly active match into view.
  const activeMatch = active === null ? null : (matches.find((match) => same(idOf(match), active)) ?? null);
  const shown = useRef<MatchId | null>(null);
  useEffect(() => {
    if (!open) {
      clearMatches();
      shown.current = null;
      return;
    }
    const painted = paintMatches(matches, activeMatch);
    const scroller = feed.current?.scroller ?? null;
    if (activeMatch !== null && scroller !== null && !same(shown.current, active)) {
      revealMatch(scroller, activeMatch);
      if (!painted) ring(scroller, activeMatch.rowKey);
    }
    shown.current = active;
  }, [open, matches, activeMatch, active, feed]);
  useEffect(() => () => clearMatches(), []);

  const index = activeMatch === null ? -1 : matches.indexOf(activeMatch);
  // ↑ is also the explicit "look further back" after a search ran out (findDecision.ts).
  const older = useCallback(() => {
    setNote(null);
    if (index > 0) setActive(idOf(matches[index - 1]!));
    else if (index === 0 && hasMore) setPaging({ reason: "older", pages: 0, anchor: idOf(matches[0]!) });
    else if (matches.length === 0 && hasMore && scanQuery.trim() !== "") {
      setExhausted(null);
      setPaging({ reason: "empty", pages: 0 });
      setScanTick((tick) => tick + 1);
    } else if (matches.length > 0) setActive(idOf(matches.at(-1)!));
  }, [index, matches, hasMore, scanQuery]);
  const newer = useCallback(() => {
    setNote(null);
    if (index >= 0 && index < matches.length - 1) setActive(idOf(matches[index + 1]!));
    else if (matches.length > 0 && !hasMore) setActive(idOf(matches[0]!));
    else if (matches.length > 0) setActive(idOf(matches.at(-1)!));
  }, [index, matches, hasMore]);
  // An "older" step past the oldest starts paging here (the scan continues it).
  useEffect(() => {
    if (paging?.reason === "older" && paging.pages === 0) {
      setPaging({ ...paging, pages: 1 });
      void loadOlder();
    }
  }, [paging, loadOlder]);

  const close = useCallback(() => {
    setOpen(false);
    setPaging(null);
    setNote(null);
  }, []);

  return {
    open,
    query,
    setQuery,
    total: matches.length,
    position: index === -1 ? 0 : matches.length - index,
    searching: paging !== null || query !== scanQuery,
    more: hasMore,
    note,
    older,
    newer,
    close,
    focusKey,
  };
}
