/**
 * A link to one group chat message opened this room (`/rooms/<slug>#message=<rm_id>`: a search hit,
 * features/search/useRoomSearch `roomMessagePath`). Once the room's log has been read, the chat is
 * at that message and rings it (lib/cards `scrollToLinkedMessage`, as a Bot chat's message link);
 * a message the page hasn't loaded (older than the lines it reads) leaves the room at its bottom, as
 * any open does. The hash is dropped from the address once handled, so a reload doesn't jump again.
 */
import { useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { scrollToLinkedMessage } from "../../lib/cards";
import { messageIdFromHash, withoutMessageHash } from "../../lib/messageLink";

/** What the room does with a linked message: wait for its log, go to the message, or stay at the bottom. */
export function roomLinkStep(input: { readonly target: string | null; readonly ready: boolean; readonly ids: ReadonlySet<string> }): "none" | "wait" | "jump" | "bottom" {
  if (input.target === null) return "none";
  if (!input.ready) return "wait";
  return input.ids.has(input.target) ? "jump" : "bottom";
}

/** Whether an address is this room's own page (`/rooms/<slug>`, not its settings). */
export const isRoomPath = (pathname: string, slug: string): boolean => {
  const parts = pathname.replace(/\/+$/, "").split("/");
  if (parts.length !== 3 || parts[1] !== "rooms") return false;
  try {
    return decodeURIComponent(parts[2]!) === slug;
  } catch {
    return false;
  }
};

function dropMessageHash() {
  const hash = withoutMessageHash(window.location.hash);
  if (hash !== window.location.hash) window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${hash}`);
}

/**
 * Handles this room's message link. `ids`: the lines the feed shows; `onJump` runs before the
 * jump (the room lets go of the bottom, so its newest-line pin doesn't pull the view back).
 */
export function useRoomMessageLink(input: { readonly slug: string; readonly ready: boolean; readonly ids: ReadonlySet<string>; readonly onJump: () => void }): void {
  const { slug, ready, ids, onJump } = input;
  const routerHash = useRouterState({ select: (state) => state.location.hash });
  const own = () => (isRoomPath(window.location.pathname, slug) ? messageIdFromHash(window.location.hash) : null);
  const [target, setTarget] = useState<string | null>(own);
  useEffect(() => {
    const read = () => {
      const id = own();
      if (id !== null) setTarget(id);
    };
    read();
    window.addEventListener("hashchange", read);
    window.addEventListener("popstate", read);
    return () => {
      window.removeEventListener("hashchange", read);
      window.removeEventListener("popstate", read);
    };
    // own reads only the slug.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routerHash, slug]);
  const step = roomLinkStep({ target, ready, ids });
  useEffect(() => {
    if (step === "none" || step === "wait" || target === null) return;
    setTarget(null);
    dropMessageHash();
    if (step === "bottom") return;
    onJump();
    void scrollToLinkedMessage(target);
  }, [step, target, onJump]);
}
