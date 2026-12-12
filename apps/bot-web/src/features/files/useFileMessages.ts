/**
 * Which reply made each file in a Bot's out/ (the Library's and the Bot panel's "Open in chat"): the
 * NEWEST finished reply that links the file, across the Bot's home chat and its side chats (the ones
 * the Chats list shows: the owner's, handoffs', routine runs', earlier home chats, archived ones), by
 * bot-kit files `newestFileMessages` (the parser the chat's file cards use). The id is the reply's T3
 * message id (`messageId`, the feed row's too: the chat's MessageLink jumps to it and rings it).
 *
 * Cost, on purpose:
 *   - the home chat is the live outline (already open for the Bot; a streaming reply doesn't
 *     re-render per token);
 *   - a side chat is ONE read of the server's bounded newest window (`t3.bots.threadReplies`, about
 *     a chat's first page), never a subscription and never older pages. Only the newest
 *     MAX_SIDE_CHAT_READS chats that ever ran are read, one at a time, and only while something asks
 *     (out/ has files). Each read is cached for the page's life, keyed by the chat's run stamp
 *     (latest run, active run, newest message time): a chat is read again only after it ran again,
 *     and never while a reply is still streaming. So a Library with 30 quiet side chats costs at most
 *     12 one-shot reads on its first open and none on the next.
 * A file linked only from an older page, or from a chat past the cap, shows no link: never a wrong one.
 */
import { useAtomValue } from "@effect/atom-react";
import { chatPathSegment, type BotChat } from "@open-bots/bot-kit/bots";
import { newestFileMessages, type ChatReplies, type TimedReplyText } from "@open-bots/bot-kit/files";
import type { EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { t3 } from "../../connection/client";
import { isPhoneCredential } from "../../connection/control";
import { useConnectionState } from "../../connection/hooks";
import { useBotChats } from "../../lib/bots";
import { runCommand } from "../../lib/commands";
import { messagePath } from "../../lib/messageLink";
import type { DetailsBot } from "../details/useDetailsBot";
import type { FileMessageLink } from "./FileRows";

/** The most side chats read for links (newest activity first). */
export const MAX_SIDE_CHAT_READS = 12;

const NONE: ReadonlyMap<string, FileMessageLink> = new Map();

type Cached = { readonly stamp: string; readonly replies: ReadonlyArray<TimedReplyText> | null };
const cache = new Map<string, Cached>();
const reading = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
let queue: Promise<void> = Promise.resolve();
const keyOf = (environmentId: string, threadId: string) => `${environmentId}\u0000${threadId}`;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const changed = () => {
  version += 1;
  for (const listener of listeners) listener();
};

/** What changes when a chat runs again (and only then): a new stamp means a new read. */
export const runStamp = (chat: Pick<BotChat, "thread">): string => `${chat.thread.latestRunId ?? ""}|${chat.thread.activeRunId ?? ""}|${chat.thread.latestUserMessageAt ?? ""}`;

/** The side chats worth reading: ones that ran, not running now, newest activity first, at most the cap. */
export function sideChatsToRead(chats: ReadonlyArray<BotChat>): ReadonlyArray<BotChat> {
  return chats
    .filter((chat) => !chat.home && (chat.thread.latestRunId != null || chat.thread.lastMessage != null))
    .toSorted((a, b) => (a.activityAt < b.activityAt ? 1 : a.activityAt > b.activityAt ? -1 : a.threadId.localeCompare(b.threadId)))
    .slice(0, MAX_SIDE_CHAT_READS);
}

function useSideChatReplies(environmentId: EnvironmentId | null, chats: ReadonlyArray<BotChat>, enabled: boolean): ReadonlyArray<ChatReplies> {
  const seen = useSyncExternalStore(subscribe, () => version);
  const wanted = useMemo(() => sideChatsToRead(chats), [chats]);
  const wantedKey = wanted.map((chat) => `${chat.threadId}\u0000${runStamp(chat)}`).join("\u0001");
  // A page load lists the chats from the shell this browser kept before the server's connection is
  // up: a read then fails at once and would be remembered for the chat's stamp. Read once it is up.
  const connected = useConnectionState(environmentId)?.ready === true || isPhoneCredential();
  useEffect(() => {
    if (!enabled || environmentId === null || !connected) return;
    for (const chat of wanted) {
      // A reply still streaming: read once the run ends (its stamp changes then).
      if (chat.thread.activeRunId) continue;
      const key = keyOf(environmentId, chat.threadId);
      const stamp = runStamp(chat);
      if (cache.get(key)?.stamp === stamp || reading.has(key)) continue;
      reading.add(key);
      queue = queue.then(async () => {
        const result = await runCommand(t3.bots.threadReplies, { environmentId, threadId: chat.threadId });
        reading.delete(key);
        // A failed read is remembered for this stamp too (no retry loop); the chat's next run reads again.
        cache.set(key, { stamp, replies: result.ok ? result.value : (cache.get(key)?.replies ?? null) });
        changed();
      });
    }
    // wanted is compared by its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, environmentId, wantedKey, connected]);
  return useMemo(() => {
    if (!enabled || environmentId === null) return [];
    return wanted.flatMap((chat) => {
      const replies = cache.get(keyOf(environmentId, chat.threadId))?.replies;
      return replies ? [{ threadId: chat.threadId, replies }] : [];
    });
    // seen: the cache changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, environmentId, wantedKey, seen]);
}

/** Path → the reply that made it, for a Bot's out/ files; `enabled` false reads no side chat (nothing to link). */
export function useFileMessages(bot: DetailsBot | null, options: { readonly enabled?: boolean } = {}): ReadonlyMap<string, FileMessageLink> {
  const enabled = options.enabled !== false && bot !== null;
  // The outline: a reply streaming in doesn't re-render the page per token (its links count once it ends).
  const chat = useAtomValue(t3.thread.chatOutlineAtom(bot?.environmentId ?? null, bot?.homeThread?.id ?? null));
  const listed = useBotChats(enabled ? bot.slug : null, { archived: true });
  const sideChats = useMemo(() => [...listed.chats, ...listed.archived], [listed.chats, listed.archived]);
  const side = useSideChatReplies(bot?.environmentId ?? null, sideChats, enabled);
  const slug = bot?.slug ?? null;
  const items = chat?.items;
  return useMemo(() => {
    if (slug === null) return NONE;
    const home: ReadonlyArray<TimedReplyText> = (items ?? [])
      .flatMap((item) => (item.kind === "assistant" ? [{ id: item.messageId as string, text: item.text, streaming: item.streaming, position: item.position, at: item.completedAt ?? item.updatedAt ?? item.startedAt }] : []))
      .toSorted((a, b) => a.position - b.position);
    const links = new Map<string, FileMessageLink>();
    for (const [path, ref] of newestFileMessages([{ threadId: null, replies: home }, ...side])) {
      links.set(path, { messageId: ref.messageId, threadId: ref.threadId, href: messagePath({ slug, messageId: ref.messageId, threadId: ref.threadId === null ? null : chatPathSegment(ref.threadId) }) });
    }
    return links;
  }, [slug, items, side]);
}
