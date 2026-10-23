/**
 * A Bot's channel chat (docs/hld/channels.md §5.2): the feed's `channel` option. The chat is a
 * channel's when the launcher says so (a surface's `chats`/`chat` in `GET /v1/channels`, or the
 * handoff ledger names it with a `channel:<surface>` record); then the owner's own words come from
 * `GET /v1/channels/<that surface>/messages` (every 5 s while the chat is on screen, and on focus),
 * so their bubbles read "via Slack" or "via Telegram" instead of the delivered envelope. Never
 * decided from a message's text. Until it is known (the list hasn't answered, or this chat's words
 * haven't been read once) the feed is told `pending`: a frame-shaped server message renders
 * nothing, so neither the frame nor a placeholder flashes.
 */
import { CHANNEL_SURFACES, type ChannelMessages, type ChannelSurface, type HandoffList } from "@open-bots/bot-kit/control";
import type { FeedOptions } from "@open-bots/bot-kit/chat";
import { useEffect, useMemo, useState } from "react";

import { launcherControlClient, useLauncherControl } from "../../connection/control";
import { useChannels, type ChannelsState } from "./store";

const MESSAGES_EVERY_MS = 5_000;
const NO_MESSAGES: ChannelMessages["messages"] = [];

/**
 * Which surface's chat this is, or null: a surface's view names it (any of its `chats`, or `chat`),
 * else the ledger's `channel:<surface>` record (a bare `channel:` from an M1 launcher is Slack's).
 */
export function channelSurfaceOf(list: ChannelsState["list"], slug: string | null, threadId: string, ledgerChats: HandoffList["chats"]): ChannelSurface | null {
  if (slug === null) return null;
  const names = (chat: { readonly botId: string; readonly threadId: string } | null) => chat !== null && chat.botId === slug && chat.threadId === threadId;
  const named = list?.surfaces.find((view) => names(view.chat) || view.chats.some(names));
  if (named !== undefined) return named.surface;
  const record = ledgerChats.find((chat) => chat.threadId === threadId && chat.botId === slug && chat.recordId.startsWith("channel:"));
  if (record === undefined) return null;
  const surface = record.recordId.slice("channel:".length).split(/[:.]/u)[0] ?? "";
  return CHANNEL_SURFACES.includes(surface as ChannelSurface) ? (surface as ChannelSurface) : "slack";
}

export function useChannelFeed(slug: string | null, threadId: string, ledgerChats: HandoffList["chats"]): FeedOptions["channel"] | null {
  const channels = useChannels(slug === null ? null : 30_000);
  const surface = channelSurfaceOf(channels.list, slug, threadId, ledgerChats);
  // Not known yet whether this chat is a channel's: the list is still loading.
  const listPending = slug !== null && surface === null && channels.status === "loading";
  const control = useLauncherControl();
  const [messages, setMessages] = useState<{ readonly key: string; readonly list: ChannelMessages["messages"]; readonly threadId: string | null }>({ key: "", list: NO_MESSAGES, threadId: null });

  useEffect(() => {
    if (surface === null || slug === null) return;
    const client = launcherControlClient(control);
    if (client === null) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = async () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (document.visibilityState === "visible") {
        const result = await client.channels.messages(surface, slug);
        if (!live) return;
        // Only this chat's: an answer about another chat (the Bot's channel chat moved) is not ours.
        if (result.ok && (result.value.threadId === null || result.value.threadId === threadId)) {
          const list = result.value.messages;
          const key = list.map((message) => `${message.messageId}\u0000${message.text}`).join("\u0001");
          setMessages((current) => (current.key === key && current.threadId === threadId ? current : { key, list, threadId }));
        } else if (!result.ok) {
          // A failed read still ends the wait: the placeholder shows, never nothing for good.
          setMessages((current) => (current.threadId === threadId ? current : { key: "", list: NO_MESSAGES, threadId }));
        }
      }
      if (live) timer = setTimeout(() => void read(), MESSAGES_EVERY_MS);
    };
    const onFocus = () => {
      if (document.visibilityState === "visible") void read();
    };
    void read();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      live = false;
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [surface, slug, threadId, control]);

  const list = messages.list;
  // This chat's words have been read once (a read for another chat doesn't count).
  const read = messages.threadId === threadId;
  return useMemo(
    () =>
      surface !== null
        ? { surface, messages: new Map(list.map((message) => [message.messageId, { text: message.text, at: message.at }] as const)), ...(read ? {} : { pending: true }) }
        : listPending
          ? // Which surface isn't known yet either: nothing renders while `unconfirmed`, so the name never shows.
            { surface: "slack" as const, messages: new Map(), pending: true, unconfirmed: true }
          : null,
    [surface, list, read, listPending],
  );
}
