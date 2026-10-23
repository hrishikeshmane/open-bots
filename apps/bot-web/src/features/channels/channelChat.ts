/**
 * A Bot's channel chat (docs/hld/channels.md §5.2): the feed's `channel` option. The chat is the
 * channel's when the launcher says so (`GET /v1/channels` `chat`, or the handoff ledger names it
 * with a `channel:` record); then the owner's own words come from `GET /v1/channels/slack/messages`
 * (every 5 s while the chat is on screen, and on focus), so their bubbles read "via Slack" instead
 * of the delivered envelope. Never decided from a message's text.
 */
import type { ChannelMessages, HandoffList } from "@open-bots/bot-kit/control";
import type { FeedOptions } from "@open-bots/bot-kit/chat";
import { useEffect, useMemo, useState } from "react";

import { launcherControlClient, useLauncherControl } from "../../connection/control";
import { slackOf, useChannels } from "./store";

const MESSAGES_EVERY_MS = 5_000;
const NO_MESSAGES: ChannelMessages["messages"] = [];

export function useChannelFeed(slug: string | null, threadId: string, ledgerChats: HandoffList["chats"]): FeedOptions["channel"] | null {
  const channels = useChannels(slug === null ? null : 30_000);
  const slack = slackOf(channels);
  const named = slack?.chat !== null && slack?.chat !== undefined && slack.chat.threadId === threadId && slack.chat.botId === slug;
  const inLedger = slug !== null && ledgerChats.some((chat) => chat.threadId === threadId && chat.botId === slug && chat.recordId.startsWith("channel:"));
  const isChannelChat = slug !== null && (named || inLedger);
  const control = useLauncherControl();
  const [messages, setMessages] = useState<{ readonly key: string; readonly list: ChannelMessages["messages"] }>({ key: "", list: NO_MESSAGES });

  useEffect(() => {
    if (!isChannelChat || slug === null) return;
    const client = launcherControlClient(control);
    if (client === null) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = async () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (document.visibilityState === "visible") {
        const result = await client.channels.messages("slack", slug);
        if (!live) return;
        // Only this chat's: an answer about another chat (the Bot's Slack chat moved) is not ours.
        if (result.ok && (result.value.threadId === null || result.value.threadId === threadId)) {
          const list = result.value.messages;
          const key = list.map((message) => `${message.messageId}\u0000${message.text}`).join("\u0001");
          setMessages((current) => (current.key === key ? current : { key, list }));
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
  }, [isChannelChat, slug, threadId, control]);

  const list = messages.list;
  return useMemo(() => (isChannelChat ? { surface: "slack" as const, messages: new Map(list.map((message) => [message.messageId, { text: message.text, at: message.at }] as const)) } : null), [isChannelChat, list]);
}
