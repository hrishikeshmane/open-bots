/**
 * Older messages: a chat opens on its newest page (the adapter's live window), and reaching the
 * oldest row loads the page before it (`t3.thread.loadEarlier`, as bot-web's feed does when its top
 * sentinel shows). One request at a time; a failed one waits for a tap instead of retrying on every
 * scroll. The words are bot-web's (features/chat/Feed.tsx).
 */
export interface HistoryState {
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly error: string | null;
}

/** Whether reaching the oldest row should ask for the page before it. */
export function wantsEarlier(history: HistoryState | null, inFlight: boolean): boolean {
  return history !== null && history.hasMore && !history.loading && history.error === null && !inFlight;
}

/** What the top of the chat says about older messages, or null for nothing. */
export function historyLine(history: HistoryState | null): { readonly kind: "loading" | "failed"; readonly text: string } | null {
  if (history === null) return null;
  if (history.error !== null) return { kind: "failed", text: "Couldn't load earlier messages · Retry" };
  if (history.loading) return { kind: "loading", text: "Loading earlier messages" };
  return null;
}
