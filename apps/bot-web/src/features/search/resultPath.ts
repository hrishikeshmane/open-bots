import { chatPathSegment } from "@open-bots/bot-kit/bots";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { botPath } from "../../app/shell/selection";

/**
 * Where a result opens: the Bot's home chat, a Bot's other chat on its side-chat page (which also
 * finds the older settled chats the live shell leaves out, research 29 R6), else the thread.
 */
export function messageResultPath(environmentId: EnvironmentId | null, result: { readonly bot: { readonly slug: string } | null; readonly home: boolean; readonly threadId: string }): string | null {
  if (result.bot !== null && result.home) return botPath(result.bot.slug);
  if (result.bot !== null) return botPath(result.bot.slug, `chats/${encodeURIComponent(chatPathSegment(result.threadId))}`);
  return environmentId === null ? null : `/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(result.threadId)}`;
}
