/**
 * F1: the roster and power-user navigation (PLAN "F1 Roster and power-user navigation").
 *
 *   sidebar main 100   the Bots: desktop/tablet sections with status dots and lines; on phones the
 *                      home screen (pinned big avatars, then a recency list)
 *   overlay            keeps the roster current for shortcuts; the `?` sheet, Stop all, New section
 *   commands           ⌥↑/⌥↓, ⌘1…9, ?, G H, Stop all running Bots, Mark all read, Settings jumps
 *   palette            jump to any Bot (top), this Bot's row actions
 *   /bots/pinned       every pin in pin order (the phone grid's "+N" tile opens it)
 *
 * Owned elsewhere: Bot create/edit/hide/delete and their commands (bots, F2), the footer's Hidden
 * Bots (F2), Connect apps and the account row (account, F4), the details pane (F3).
 */
import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { rosterCommands, rosterPaletteSources } from "./commands";
import { PinnedPage } from "./PinnedPage";
import { RosterOverlay } from "./RosterOverlay";
import { RosterSection } from "./RosterSection";

export default defineFeature({
  id: "roster",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/bots/pinned", component: PinnedPage })],
  sidebar: [{ id: "roster.bots", order: 100, slot: "main", component: RosterSection }],
  overlays: [{ id: "roster.overlay", component: RosterOverlay }],
  commands: rosterCommands,
  paletteSources: rosterPaletteSources,
});
