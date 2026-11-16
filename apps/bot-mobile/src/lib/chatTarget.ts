/**
 * Where a Bot's chat opens. On a phone the list pushes the Chat route; on a wide window the list
 * column shows it in the pane beside it and keeps the row selected. The list asks this context so
 * it doesn't know which.
 */
import { createContext, use } from "react";

export interface ChatTarget {
  readonly environmentId: string;
  readonly slug: string;
  readonly threadId: string;
}

export interface ChatTargetContextValue {
  /** The chat the pane shows (wide windows), for the list's selected row; null on a phone. */
  readonly selected: ChatTarget | null;
  readonly open: (target: ChatTarget) => void;
}

export const ChatTargetContext = createContext<ChatTargetContextValue>({ selected: null, open: () => {} });

export function useChatTarget(): ChatTargetContextValue {
  return use(ChatTargetContext);
}

// The chat a phone had pushed when the window turned wide (the Duo unfolding): the split opens on
// it instead of the newest Bot, as Messages keeps the conversation you were in.
let handedOver: ChatTarget | null = null;

export function handOverChat(target: ChatTarget): void {
  handedOver = target;
}

export function takeHandedOverChat(): ChatTarget | null {
  const target = handedOver;
  handedOver = null;
  return target;
}
