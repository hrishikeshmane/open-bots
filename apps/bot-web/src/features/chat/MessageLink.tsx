/**
 * A link to one message opened this chat (`/bots/<slug>#message=<id>`, lib/messageLink; research 25
 * §5 #12). Like a card link (CardLink.tsx): once the chat is live, find the message's row (your
 * message's id, a reply's T3 message id), loading older pages while it isn't loaded (at most
 * MESSAGE_LINK_MAX_PAGES), then jump to it and ring it (lib/cards `scrollToLinkedMessage`). The hash
 * is dropped from the address once handled, so a reload doesn't jump again. A message that isn't
 * there (deleted, another chat's) says so quietly above the composer instead.
 */
import { linkedMessageKey, messageJumpStep, type LinkableRow } from "@open-bots/bot-kit/chat";
import type { ThreadChatView } from "@open-bots/t3-adapter/types";
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";

import { useInBackground } from "../../app/shell/BackgroundChat";
import { scrollToLinkedMessage } from "../../lib/cards";
import { isChatPath, messageIdFromHash, withoutMessageHash } from "../../lib/messageLink";
import type { FeedHandle } from "./Feed";

export const MESSAGE_LINK_MISSING = "That message isn't in this chat any more.";
const MESSAGE_LINK_UNLOADED = "Couldn't load earlier messages to find that message.";

function dropMessageHash() {
  const hash = withoutMessageHash(window.location.hash);
  if (hash === window.location.hash) return;
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${hash}`);
}

/** The notice to show for this chat's message link, or null. Handles the jump (and the paging) itself. */
export function useMessageLink(input: {
  readonly chat: ThreadChatView | null;
  readonly rows: ReadonlyArray<LinkableRow>;
  readonly feed: RefObject<FeedHandle | null>;
  /** This chat's address (lib/messageLink `isChatPath`): a hash on another address is another chat's. Null: any. */
  readonly own?: { readonly slug: string; readonly threadId: string | null } | null;
}): { readonly text: string; readonly dismiss: () => void } | null {
  const { chat, rows, feed } = input;
  const ownSlug = input.own?.slug ?? null;
  const ownThread = input.own?.threadId ?? null;
  // Under the Settings modal the address is /settings#<section>: never this chat's link.
  const background = useInBackground();
  const ownHash = () => (background ? null : ownSlug === null || isChatPath(window.location.pathname, { slug: ownSlug, threadId: ownThread }) ? messageIdFromHash(window.location.hash) : null);
  // The router's hash: a link opened in place (the Library, a pasted address) changes it too.
  const routerHash = useRouterState({ select: (state) => state.location.hash });
  const [target, setTarget] = useState<string | null>(ownHash);
  const [notice, setNotice] = useState<string | null>(null);
  const pages = useRef(0);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const read = () => {
      const id = ownHash();
      if (id === null) return;
      pages.current = 0;
      setNotice(null);
      setTarget(id);
    };
    read();
    window.addEventListener("hashchange", read);
    window.addEventListener("popstate", read);
    window.addEventListener("openbots:navigated", read);
    return () => {
      window.removeEventListener("hashchange", read);
      window.removeEventListener("popstate", read);
      window.removeEventListener("openbots:navigated", read);
    };
    // ownHash reads only the slug and thread.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routerHash, ownSlug, ownThread, background]);
  const live = chat !== null && chat.sync.status === "live";
  const hasMore = chat?.history.hasMore === true;
  const loading = chat?.history.loading === true;
  useEffect(() => {
    if (target === null || !live) return;
    const step = messageJumpStep({ key: linkedMessageKey(rows, target), hasMore, loading, pages: pages.current });
    if (step.kind === "wait") return;
    if (step.kind === "load") {
      const handle = feed.current;
      if (handle === null) return;
      pages.current += 1;
      void handle.loadEarlier().then((outcome) => {
        if (outcome === "error") {
          setTarget(null);
          dropMessageHash();
          setNotice(MESSAGE_LINK_UNLOADED);
          return;
        }
        // "busy": the feed's own sentinel is loading; look again once it can have landed.
        if (outcome === "busy") pages.current -= 1;
        window.setTimeout(() => setTick((value) => value + 1), outcome === "busy" ? 300 : 0);
      });
      return;
    }
    setTarget(null);
    dropMessageHash();
    if (step.kind === "found") void scrollToLinkedMessage(step.key);
    else setNotice(MESSAGE_LINK_MISSING);
  }, [target, live, rows, hasMore, loading, feed, tick]);
  return useMemo(() => (notice === null ? null : { text: notice, dismiss: () => setNotice(null) }), [notice]);
}
