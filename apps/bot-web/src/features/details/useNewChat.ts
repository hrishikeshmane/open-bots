/**
 * "New chat" (docs/hld/side-chats.md): the chat header's title menu and Bot settings › Chats both
 * start one. The new chat's id goes into BotState first (`startBotChat`); it opens ready to type in
 * once the server lists it (its page shows only the Bot's own chats), or after 4 s regardless.
 */
import { chatPathSegment } from "@open-bots/bot-kit/bots";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { startBotChat, type BotChats } from "../../lib/bots";
import { draftKey, requestComposerFocus } from "../chat/composerDraft";

export function useNewChat(slug: string | null, chats: BotChats, options: { readonly onOpen?: () => void; readonly onError?: (error: string) => void } = {}) {
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const listed = chats.chats.some((chat) => chat.threadId === opening);
  const { onOpen } = options;
  useEffect(() => {
    if (opening === null || slug === null) return;
    const go = () => {
      setOpening(null);
      onOpen?.();
      void navigate({ to: "/bots/$slug/chats/$threadId", params: { slug, threadId: chatPathSegment(opening) } });
    };
    if (listed) {
      go();
      return;
    }
    const timer = window.setTimeout(go, 4000);
    return () => window.clearTimeout(timer);
  }, [opening, listed, slug, onOpen, navigate]);
  const start = async () => {
    if (slug === null || chats.home === null) return;
    setStarting(true);
    const made = await startBotChat(slug, [chats.home, ...chats.chats, ...chats.archived].map((chat) => chat.title));
    setStarting(false);
    if (made.ok) {
      // The new chat opens ready to type in (QA pass 2, shot 52).
      if (chats.environmentId !== null) requestComposerFocus(draftKey(chats.environmentId, made.value.threadId));
      setOpening(made.value.threadId);
    } else options.onError?.(made.error);
  };
  return { start, starting, opening, busy: starting || opening !== null };
}
