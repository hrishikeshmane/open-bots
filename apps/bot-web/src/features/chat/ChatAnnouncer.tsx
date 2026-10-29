/**
 * The open chat's polite live region (T3's ThreadActivityAnnouncer, #23752): "Ana is working",
 * "Ana needs you: Change files (1 of 2)", "Ana is done", once per change and silent on open or on
 * a switch (bot-kit `nextChatAnnouncement`). Until the chat has loaded nothing counts, and for
 * BASELINE_SETTLE_MS after that every change is still the baseline (the cards and the handoff
 * ledger arrive a moment after the chat), so what was already true on open is never read out. Written straight to the DOM (bot-ui
 * useLiveRegion), with no role="status": Orca drops a status region's updates in Chromium.
 */
import { nextChatAnnouncement, type ChatAnnouncementSnapshot } from "@open-bots/bot-kit/roster";
import { useLiveRegion } from "@open-bots/bot-ui/hooks/useLiveRegion";
import { useEffect, useRef } from "react";

/** How long after the chat loads its state still counts as what was there on open. */
const BASELINE_SETTLE_MS = 1500;

export function ChatAnnouncer(props: Omit<ChatAnnouncementSnapshot, "key"> & { readonly chatKey: string; readonly ready: boolean }) {
  const { regionRef, announce, clear } = useLiveRegion();
  const memory = useRef<ChatAnnouncementSnapshot | null>(null);
  const settledAt = useRef(0);
  const { chatKey: key, name, state, waitingOn, ready } = props;
  useEffect(() => {
    if (!ready) {
      memory.current = null;
      clear();
      return;
    }
    const snapshot = { key, name, state, waitingOn };
    if (memory.current === null || memory.current.key !== key) {
      clear();
      memory.current = snapshot;
      settledAt.current = Date.now() + BASELINE_SETTLE_MS;
      return;
    }
    if (Date.now() < settledAt.current) {
      memory.current = snapshot;
      return;
    }
    const next = nextChatAnnouncement(memory.current, snapshot);
    memory.current = next.memory;
    if (next.announcement !== null) announce(next.announcement);
  }, [key, name, state, waitingOn, ready, announce, clear]);
  return <div aria-live="polite" className="sr-only" data-testid="chat-announcer" ref={regionRef} />;
}
