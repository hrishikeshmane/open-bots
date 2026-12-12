/**
 * A push opened this chat at one card (`/bots/<slug>?card=<request id>`, docs/hld/phone-loop.md
 * §8.1): once the chat is live, jump to the card and ring it if it is still open; if it isn't, say
 * why above the composer instead (answered, the run stopped, the server restarted), so a stale
 * notification never leads to something that looks answerable. The `card` parameter is dropped
 * from the address once handled, so a reload doesn't jump again.
 */
import type { ThreadChatView } from "@open-bots/t3-adapter/types";
import { CheckIcon, InfoIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { scrollToRequest } from "../../lib/cards";

/** Why a linked card isn't open any more, in words, from the request's outcome (null: still open). */
export function closedCardText(chat: Pick<ThreadChatView, "pending" | "requests">, requestId: string): string | null {
  if (chat.pending.approvals.some((entry) => entry.requestId === requestId) || chat.pending.questions.some((entry) => entry.requestId === requestId)) return null;
  const request = chat.requests.find((entry) => entry.id === requestId);
  if (request?.status === "pending" && !request.interruption) return null;
  switch (request?.interruption) {
    case "stop":
    case "run-ended":
      return "This request closed when the Bot stopped.";
    case "restart":
    case "shutdown":
      return "This request expired when OpenBots' server restarted.";
    case "session":
    case "session-closed":
    case "session-failed":
      return "This request closed when its session ended.";
    case "deleted":
      return "This request is gone.";
    default:
      return request?.decision ? "Answered already, here or on another device." : "This request isn't open any more.";
  }
}

const cardParam = () => {
  try {
    return new URLSearchParams(window.location.search).get("card");
  } catch {
    return null;
  }
};

function dropCardParam() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("card")) return;
  url.searchParams.delete("card");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/** How long after a jump a card closing still says why (the view catching up after the page opened). */
const WATCH_MS = 8_000;

/** The notice to show for this chat's card link, or null. Handles the jump itself. */
export function useCardLink(chat: ThreadChatView | null): { readonly text: string; readonly dismiss: () => void } | null {
  const [card, setCard] = useState<string | null>(cardParam);
  const [notice, setNotice] = useState<string | null>(null);
  // A notification click while the app is open navigates in place: read the parameter again.
  useEffect(() => {
    const read = () => setCard(cardParam());
    window.addEventListener("popstate", read);
    window.addEventListener("openbots:navigated", read);
    return () => {
      window.removeEventListener("popstate", read);
      window.removeEventListener("openbots:navigated", read);
    };
  }, []);
  const live = chat !== null && chat.sync.status === "live";
  // The card jumped to while it looked open, and until when to keep looking: the first live view
  // can still be the one this page kept from an earlier visit (a push for a card answered
  // elsewhere, opened from Settings), so a close that lands just after still gets its line.
  const [watched, setWatched] = useState<{ readonly card: string; readonly since: number; readonly until: number } | null>(null);
  useEffect(() => {
    if (card === null || !live || chat === null) return;
    const closed = closedCardText(chat, card);
    setCard(null);
    dropCardParam();
    if (closed !== null) setNotice(closed);
    else {
      setWatched({ card, since: Date.now(), until: Date.now() + WATCH_MS });
      void scrollToRequest(card);
    }
  }, [card, live, chat]);
  useEffect(() => {
    if (watched === null || chat === null) return;
    if (Date.now() > watched.until) return setWatched(null);
    const closed = closedCardText(chat, watched.card);
    if (closed === null) return;
    setWatched(null);
    // Only a close from before this page opened it: one the owner taps here needs no line.
    const resolvedAt = chat.requests.find((entry) => entry.id === watched.card)?.resolvedAt ?? null;
    if (resolvedAt !== null && Date.parse(resolvedAt) <= watched.since) setNotice(closed);
  }, [watched, chat]);
  return useMemo(() => (notice === null ? null : { text: notice, dismiss: () => setNotice(null) }), [notice]);
}

/** The quiet notice above the composer (a closed card's link; `kind="message"`: a message link that found nothing). */
export function CardLinkNotice(props: { readonly text: string; readonly onDismiss: () => void; readonly kind?: "card" | "message" }) {
  const Icon = props.kind === "message" ? InfoIcon : CheckIcon;
  return (
    <div
      className="mx-auto flex w-full items-center gap-2.5 rounded-2xl surface-edge bg-surface px-3.5 py-2.5 text-[13px] shadow-float enter-rise max-md:text-[15px]"
      data-testid={props.kind === "message" ? "message-link-missing" : "card-link-closed"}
      role="status"
    >
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 text-strong">{props.text}</span>
      <button aria-label="Dismiss" className="press -m-1.5 grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-row-hover hover:text-strong max-md:size-11" onClick={props.onDismiss} type="button">
        <XIcon className="size-4" />
      </button>
    </div>
  );
}
