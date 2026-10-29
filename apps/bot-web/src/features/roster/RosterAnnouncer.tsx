/**
 * One polite live region for the Bots off screen (T3's BackgroundThreadAnnouncer, #23839): "Ana
 * needs you", "Ana is done", "Ana failed", once each, silent on open (bot-kit
 * `nextRosterAnnouncement`). The open chat's Bot is its chat's to announce (ChatView). Mounted by
 * the roster's overlay, so it speaks whether the sidebar shows, is a rail or is behind a chat.
 */
import { nextRosterAnnouncement, type RosterAnnouncementMemory } from "@open-bots/bot-kit/roster";
import { useLiveRegion } from "@open-bots/bot-ui/hooks/useLiveRegion";
import { useEffect, useRef } from "react";

import { useShell } from "../../app/shell/ShellContext";
import type { Roster } from "./useRoster";

/** How long after the roster first shows its Bots their changes still count as what was there on open. */
const BASELINE_SETTLE_MS = 1500;

export function RosterAnnouncer(props: { readonly roster: Roster }) {
  const { selection } = useShell();
  const { regionRef, announce } = useLiveRegion();
  const memory = useRef<RosterAnnouncementMemory | null>(null);
  // The handoff ledger and the cards arrive a moment after the Bots: what they say then was true on open.
  const settledAt = useRef<number | null>(null);
  const open = selection.kind === "bot" ? selection.slug : null;
  const rows = props.roster.view.order;
  const ready = props.roster.status === "ready";
  useEffect(() => {
    if (!ready) {
      // A reconnect starts a new baseline: what changed meanwhile is never read out.
      memory.current = null;
      settledAt.current = null;
      return;
    }
    settledAt.current ??= Date.now() + BASELINE_SETTLE_MS;
    const next = nextRosterAnnouncement(Date.now() < settledAt.current ? null : memory.current, rows, open);
    memory.current = next.memory;
    if (next.announcement !== null) announce(next.announcement);
  }, [ready, rows, open, announce]);
  // No role="status": Orca maps it to a status bar in Chromium and drops its updates (T3).
  return <div aria-live="polite" className="sr-only" data-testid="roster-announcer" ref={regionRef} />;
}
