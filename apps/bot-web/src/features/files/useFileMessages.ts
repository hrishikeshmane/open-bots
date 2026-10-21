/**
 * Which reply made each file in a Bot's out/ (the Library's "Open in chat"): the home chat's newest
 * finished reply that links the file, by bot-kit files `outFileMessages` (the parser the chat's file
 * cards use). The id is the reply's T3 message id (`messageId`, the feed row's too: the chat's
 * MessageLink jumps to it). Side chats are not read: each would hold a subscription of its own open
 * on this page.
 */
import { useAtomValue } from "@effect/atom-react";
import { outFileMessages } from "@open-bots/bot-kit/files";
import { useMemo } from "react";

import { t3 } from "../../connection/client";
import { messagePath } from "../../lib/messageLink";
import type { DetailsBot } from "../details/useDetailsBot";
import type { FileMessageLink } from "./FileRows";

const NONE: ReadonlyMap<string, FileMessageLink> = new Map();

export function useFileMessages(bot: DetailsBot | null): ReadonlyMap<string, FileMessageLink> {
  // The outline: a reply streaming in doesn't re-render the page per token (its links count once it ends).
  const chat = useAtomValue(t3.thread.chatOutlineAtom(bot?.environmentId ?? null, bot?.homeThread?.id ?? null));
  const slug = bot?.slug ?? null;
  const items = chat?.items;
  return useMemo(() => {
    if (slug === null || items === undefined) return NONE;
    // Oldest first by the timeline's order, so the newest reply that links a file wins.
    const replies = items
      .flatMap((item) => (item.kind === "assistant" ? [{ id: item.messageId, text: item.text, streaming: item.streaming, position: item.position }] : []))
      .toSorted((a, b) => a.position - b.position);
    const links = new Map<string, FileMessageLink>();
    for (const [path, messageId] of outFileMessages(replies)) links.set(path, { messageId, href: messagePath({ slug, messageId }) });
    return links;
  }, [slug, items]);
}
