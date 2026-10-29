import { useShell } from "../../app/shell/ShellContext";
import { botChatOfPath } from "../../lib/presence";

/**
 * The Bot chat on screen (its home chat or a side chat; not its memory or edit pages): what the
 * launcher counts as watching, so a push for it is held back. The page the shell shows, so a chat
 * under the Settings modal is still the one you're looking at (review r1: it read the router's
 * `/settings` and a push fired for the chat in view).
 */
export function useWatchedChat(): { readonly slug: string; readonly threadId: string | null } | null {
  const { selection, pathname } = useShell();
  return selection.kind === "bot" ? botChatOfPath(pathname, selection.slug) : null;
}
