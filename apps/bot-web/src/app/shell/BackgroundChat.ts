import { createContext, use } from "react";

/**
 * True for a chat kept mounted under the Settings modal (T3's `chat/backgroundThread.ts`): its
 * window shortcuts (⌘. Stop, ⌘F), message links and redirects stand down until the modal closes.
 */
export const BackgroundChatContext = createContext(false);

export function useInBackground(): boolean {
  return use(BackgroundChatContext);
}
