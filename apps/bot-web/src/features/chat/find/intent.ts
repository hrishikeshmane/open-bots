/**
 * Opening the chat's find bar from outside the chat: ⌘F (the chat feature's command) and a message
 * search result (features/search), which names the thread, the query and the match to scroll to.
 * Kept out of the chat's lazy chunk: the command and the search feature import it eagerly.
 *
 *   requestChatFind({ threadId?, query?, target? })   the open chat (or that thread's, once it mounts) opens find
 *   useChatFindRequest(threadId)                     the request for this chat, or null; `takeChatFind` clears it
 *   chatFindAvailable()                              a chat is on screen (⌘F only overrides the browser's find then)
 */
import { useSyncExternalStore } from "react";

export interface ChatFindTarget {
  /** Who wrote the message: "user" | "assistant". */
  readonly source: string;
  /** T3's snippet of it (bot-kit `locateMatchRow`). */
  readonly snippet: string;
  /** The message itself, when the server names it (T3 #24343): the chat opens on that row. */
  readonly messageId?: string | null;
}

export interface ChatFindRequest {
  /** The chat it is for; null: whichever chat is open. */
  readonly threadId: string | null;
  readonly query: string;
  readonly target: ChatFindTarget | null;
  /** Distinguishes two requests with the same fields (⌘F pressed twice selects the text again). */
  readonly seq: number;
}

let request: ChatFindRequest | null = null;
let seq = 0;
let mounted = 0;
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function requestChatFind(next: { readonly threadId?: string | null; readonly query?: string; readonly target?: ChatFindTarget | null } = {}): void {
  seq += 1;
  request = { threadId: next.threadId ?? null, query: next.query ?? "", target: next.target ?? null, seq };
  notify();
}

export function useChatFindRequest(threadId: string): ChatFindRequest | null {
  const current = useSyncExternalStore(subscribe, () => request, () => request);
  return current !== null && (current.threadId === null || current.threadId === threadId) ? current : null;
}

/** The chat took the request: it is not replayed when the chat mounts again. */
export function takeChatFind(taken: ChatFindRequest): void {
  if (request?.seq !== taken.seq) return;
  request = null;
  notify();
}

/** A chat registers while it is mounted (the ⌘F command applies only then). */
export function registerChatForFind(): () => void {
  mounted += 1;
  return () => {
    mounted -= 1;
  };
}

export const chatFindAvailable = (): boolean => mounted > 0;
