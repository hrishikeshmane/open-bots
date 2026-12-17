import { useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";

import { appModalOf } from "../../app/shell/appModal";
import { useShell } from "../../app/shell/ShellContext";
import { selectionFromPath } from "../../app/shell/selection";
import { preloadBotPanelWhenIdle } from "./lazyPanel";
import { clearPanelOpening, usePanelOpening } from "./panelNav";

/**
 * How long after the shell's first draw the panel's code is fetched, at the next idle moment, when no
 * Bot's chat has asked for it sooner (features/chat/ChatHeader asks once its rows are in): a first
 * page that is not a chat (Settings, Tasks, home), or a chat that never loads. Later than a chat's
 * first load even with 300 Bots on a busy computer (its last message showed at 2.1 to 3 s), so the
 * fetch never competes with it.
 */
export const PRELOAD_AFTER_MS = 5000;

/**
 * Opens the panel for a pending request once its Bot's chat is on screen (no modal over it): the
 * panel then shows the place. Mounted with the shell, so it also fetches the panel's code (./lazyPanel)
 * on a page no Bot's chat asked from, for the first open to draw at once.
 */
export function PanelOpener() {
  const opening = usePanelOpening();
  const { selection, setDetailsOpen } = useShell();
  // A route modal (Settings, New Bot) over the chat: the panel waits until it closes (app/shell/appModal).
  const modalOpen = useRouterState({ select: (state) => state.matches.some((match) => appModalOf(match) !== null) });
  const settled = opening !== null && !modalOpen;
  const onScreen = settled && selection.kind === "bot" && selection.slug === opening;
  // Where the router is going: the shell swaps a chat in once it is drawn (AppShell's deferred
  // page), so leaving a route modal for that Bot's chat shows the old selection for a moment.
  const targetBot = useRouterState({
    select: (state) => {
      const target = selectionFromPath(state.location.pathname);
      return target.kind === "bot" ? target.slug : null;
    },
  });
  const goingThere = settled && targetBot === opening;
  useEffect(() => {
    if (!settled) return;
    if (onScreen) setDetailsOpen(true);
    // Its chat is still being drawn: wait for it.
    else if (goingThere) return;
    // Opened, or another page took over before the panel could open (the ask is stale).
    clearPanelOpening();
  }, [settled, onScreen, goingThere, setDetailsOpen]);
  useEffect(() => {
    const timer = window.setTimeout(preloadBotPanelWhenIdle, PRELOAD_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return null;
}
