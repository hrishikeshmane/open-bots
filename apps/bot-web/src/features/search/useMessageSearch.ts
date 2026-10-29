/**
 * Message search across every Bot's chats (the adapter's `t3.search.messagesAtom`, T3's own
 * cross-chat search), debounced, with each match's Bot from the directory (bot-kit
 * `messageResults`). Chats that are no Bot's show only with Settings › Advanced "Show other chats".
 * While a query that refines (or widens) the last one is out, the last results stay (bot-kit
 * `visibleResults`, T3 #24343): rows don't blink out and back on every keystroke.
 */
import { useAtomValue } from "@effect/atom-react";
import { messageResults, visibleResults, type MessageResult, type SearchBot, type SettledResults } from "@open-bots/bot-kit/search";
import { messageSearchQuery, type EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useState } from "react";

import { t3 } from "../../connection/client";
import { useActiveEnvironment, useShellState } from "../../connection/hooks";
import { useBotDirectory, type BotRecord } from "../../lib/bots";
import { usePrefs } from "../../lib/prefs";

export const MESSAGE_SEARCH_DEBOUNCE_MS = 200;

export interface SearchBotEntry extends SearchBot {
  readonly record: BotRecord;
}

export interface MessageSearch {
  readonly environmentId: EnvironmentId | null;
  /** "idle": nothing to send yet (under 2 characters); "loading" includes the debounce. */
  readonly status: "idle" | "loading" | "ready" | "error";
  /** The query the results are for (the last one while a refining query is out). */
  readonly query: string;
  readonly results: ReadonlyArray<MessageResult<SearchBotEntry>>;
  readonly error: string | null;
}

export function useSearchBots(): ReadonlyArray<SearchBotEntry> {
  const { records } = useBotDirectory();
  return useMemo(
    () =>
      records.map((record) => ({
        slug: record.slug,
        name: record.spec?.name ?? record.slug,
        projectId: record.project?.id ?? null,
        homeThreadId: record.homeThread?.id ?? null,
        record,
      })),
    [records],
  );
}

export function useMessageSearch(text: string): MessageSearch {
  const environmentId = useActiveEnvironment()?.environmentId ?? null;
  const trimmed = text.trim();
  const [settled, setSettled] = useState(trimmed);
  useEffect(() => {
    if (settled === trimmed) return;
    const timer = window.setTimeout(() => setSettled(trimmed), MESSAGE_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [trimmed, settled]);
  const state = useAtomValue(t3.search.messagesAtom(environmentId, settled));
  const bots = useSearchBots();
  const projects = useShellState(environmentId)?.projects;
  const otherChats = usePrefs().roster.showRawT3Projects;
  const results = useMemo(() => messageResults(state.matches, bots, projects ?? [], { otherChats, query: settled }), [state.matches, bots, projects, otherChats, settled]);
  const sendable = environmentId !== null && messageSearchQuery(trimmed) !== null;
  const ready = sendable && settled === trimmed && state.status === "ready" ? { query: state.query, results } : null;
  // Kept from earlier renders (React's pattern for information from previous renders).
  const [previous, setPrevious] = useState<SettledResults<MessageResult<SearchBotEntry>> | null>(null);
  if (ready !== null && (previous?.query !== ready.query || previous.results !== ready.results)) setPrevious(ready);
  const visible = sendable && state.status !== "error" ? visibleResults(trimmed, ready, previous) : null;
  return {
    environmentId,
    status: !sendable ? "idle" : settled !== trimmed ? "loading" : state.status,
    query: visible?.query ?? state.query,
    results: visible === null || visible.results.length === 0 ? EMPTY : visible.results,
    error: state.error,
  };
}

const EMPTY: ReadonlyArray<never> = [];
