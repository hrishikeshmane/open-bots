/**
 * The desktop app's side of the web app (registry `overlays`, only inside apps/desktop's main
 * window): reports the Bots' states for the menu bar and the Dock, sends the roster's changes as
 * native notices, opens what a link, the tray or a notice asks for, and sends a quick ask or a
 * notice's reply into the Bot's chat. Renders nothing.
 */
import type { RosterAnnouncementMemory } from "@open-bots/bot-kit/roster";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { useShell } from "../../app/shell/ShellContext";
import { useBotDirectory } from "../../lib/bots";
import { desktop, desktopNotices, sendFromDesktop, type DesktopBridge } from "../../lib/desktop";
import { useRoster } from "../roster/useRoster";

/** How long after the Bots first show their changes still count as what was there on open (the roster announcer's). */
const BASELINE_SETTLE_MS = 1500;

function subscribeWatching(listener: () => void): () => void {
  window.addEventListener("focus", listener);
  window.addEventListener("blur", listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    window.removeEventListener("focus", listener);
    window.removeEventListener("blur", listener);
    document.removeEventListener("visibilitychange", listener);
  };
}

/** The window is in front and on screen: what it shows is being looked at. */
const readWatching = () => document.visibilityState === "visible" && document.hasFocus();

export function DesktopOverlay() {
  return desktop === null ? null : <Bridge bridge={desktop} />;
}

function Bridge(props: { readonly bridge: DesktopBridge }) {
  const { bridge } = props;
  const router = useRouter();
  const roster = useRoster();
  const directory = useBotDirectory();
  const { selection } = useShell();
  const watching = useSyncExternalStore(subscribeWatching, readWatching, () => false);
  const openSlug = selection.kind === "bot" ? selection.slug : null;
  const rows = roster.view.order;

  useEffect(() => {
    bridge.report({
      connection: directory.status,
      openSlug,
      watching,
      bots: rows.map((row) => ({ slug: row.slug, name: row.name, status: row.status, unread: row.unread, primary: row.primary })),
    });
  }, [bridge, directory.status, openSlug, watching, rows]);

  const memory = useRef<RosterAnnouncementMemory | null>(null);
  const settledAt = useRef<number | null>(null);
  const ready = roster.status === "ready";
  useEffect(() => {
    if (!ready) {
      // A reconnect starts a new baseline: what changed meanwhile is not announced.
      memory.current = null;
      settledAt.current = null;
      return;
    }
    settledAt.current ??= Date.now() + BASELINE_SETTLE_MS;
    const next = desktopNotices(Date.now() < settledAt.current ? null : memory.current, rows, watching ? openSlug : null);
    memory.current = next.memory;
    for (const notice of next.notices) bridge.notify(notice);
  }, [bridge, ready, rows, openSlug, watching]);

  useEffect(
    () =>
      bridge.onNavigate((path) => {
        void router.history.push(path);
        // After the address changes: TanStack's history writes it in a microtask, so a listener
        // reading `location.search` at once (a card link's `?card=`) would still see the old one.
        window.setTimeout(() => window.dispatchEvent(new Event("openbots:navigated")), 0);
      }),
    [bridge, router],
  );

  useEffect(() => bridge.onSend(({ slug, text }) => sendFromDesktop(slug, text)), [bridge]);

  return null;
}
