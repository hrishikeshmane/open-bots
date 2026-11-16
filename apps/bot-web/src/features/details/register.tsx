import { useAtomValue } from "@effect/atom-react";
import { botRoutines, routineTitle, scheduleText } from "@open-bots/bot-kit/routines";
import { toast } from "~/lib/toast";
import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { BellIcon, LayoutDashboardIcon, MonitorIcon, PuzzleIcon, Repeat2Icon, ShieldIcon, UsersIcon } from "lucide-react";
import { useMemo } from "react";

import { defineFeature, type Command, type CommandContext } from "../../app/registry/types";
import type { ShellSelection } from "../../app/shell/selection";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { runRoutineNowChecked } from "../../lib/codexBots";
import { runCommand } from "../../lib/commands";
import { useHostModels } from "../connection/launcher";
import { BotHelpersPage, BotPagesPage, BotRoutinesPage, BotSkillsPage } from "./abilityPages";
import { BotPanelSection, PanelTabOpener } from "./BotPanel";
import { requestRoutineDialog } from "./intents";
import { BotComputerPage, BotRulesPage, BotUsagePage } from "./settingsPages";
import { useDetailsBot } from "./useDetailsBot";

/**
 * F3, the Bot panel and its settings (shell design §5). The panel (the shell places it: desktop
 * column, tablet sheet, phone sheet) is Grok's: the Bot's face and name, then Activity (what it
 * does and what comes next) and Library (what it keeps: Memory, Files and Chats, one door each),
 * ./BotPanel. What the Bot *is* goes in "{Name} settings" (features/bots/BotSettingsPage.tsx), the
 * panel's last row: Permissions (the safety line and its level, then the saved rules), Computer,
 * Routines, Helpers, Pages, Skills (./abilityPages: what it was given and made) and Notifications
 * (with the Bot's usage). Plus two pages under the Bot: `/bots/:slug/memory` (every memory entry: search, view, edit
 * as text) and `/bots/:slug/computer` (the Bot's browser, live).
 * Routines are in the palette for the selected Bot.
 */
const isBot = (selection: ShellSelection) => selection.kind === "bot";
const slugOf = (context: CommandContext) => (context.selection.kind === "bot" ? context.selection.slug : "");

/** "Run Morning scan now", "Edit Morning scan…", "Pause …" for the selected Bot's routines. */
function useRoutineCommands(): ReadonlyArray<Command> {
  const { selection } = useShell();
  const slug = selection.kind === "bot" ? selection.slug : "";
  const state = useDetailsBot(slug);
  const bot = state.status === "ready" ? state.bot : null;
  const list = useAtomValue(t3.routines.listAtom(bot?.environmentId ?? null));
  const hostModels = useHostModels();
  return useMemo(() => {
    if (bot === null) return [];
    return botRoutines(list.routines, bot.projectId).flatMap((routine): Array<Command> => [
      {
        id: `${routine.id}:run`,
        title: `Run ${routineTitle(routine.title)} now`,
        detail: scheduleText(routine.schedule).line,
        keywords: ["routine", "schedule", "run"],
        run: async () => {
          const result = await runRoutineNowChecked({ environmentId: bot.environmentId, id: routine.id, model: routine.model, slug: bot.slug, models: hostModels });
          if (!result.ok) toast({ type: "error", title: result.error });
        },
      },
      {
        id: `${routine.id}:edit`,
        title: `Edit ${routineTitle(routine.title)}…`,
        keywords: ["routine", "schedule"],
        run: (context) => {
          context.shell.setDetailsOpen(true);
          requestRoutineDialog({ slug: bot.slug, routineId: routine.id });
        },
      },
      {
        id: `${routine.id}:toggle`,
        title: `${routine.enabled ? "Pause" : "Resume"} ${routineTitle(routine.title)}`,
        keywords: ["routine", "schedule", routine.enabled ? "stop" : "start"],
        run: async () => {
          await runCommand(t3.routines.setEnabled, { environmentId: bot.environmentId, id: routine.id, enabled: !routine.enabled });
        },
      },
    ]);
  }, [bot, list.routines, hostModels]);
}

export default defineFeature({
  id: "details",
  routes: ({ shell }) => [
    createRoute({ getParentRoute: () => shell, path: "/bots/$slug/memory", component: lazyRouteComponent(() => import("./MemoryPage"), "MemoryPage") }),
    // A full-screen overlay (fixed, above the frame) inside the shell, so it can jump back to cards.
    createRoute({ getParentRoute: () => shell, path: "/bots/$slug/computer", component: lazyRouteComponent(() => import("./ComputerPage"), "ComputerPage") }),
  ],
  // The panel (grok-visual-gap §7): the Bot's face and name, then Activity and Library (./BotPanel).
  details: [{ id: "details.bot", order: 10, title: "Bot", bare: true, when: isBot, component: BotPanelSection }],
  // Profile 10 (bots), Apps 30 (connectors) and Files 70 (files) are their features' own.
  botSettings: [
    { id: "rules", order: 20, title: "Permissions", icon: ShieldIcon, component: BotRulesPage },
    { id: "computer", order: 40, title: "Computer", icon: MonitorIcon, component: BotComputerPage, requires: "computer" },
    { id: "routines", order: 50, title: "Routines", icon: Repeat2Icon, component: BotRoutinesPage },
    { id: "helpers", order: 55, title: "Helpers", icon: UsersIcon, component: BotHelpersPage },
    { id: "pages", order: 60, title: "Pages", icon: LayoutDashboardIcon, component: BotPagesPage },
    { id: "skills", order: 65, title: "Skills", icon: PuzzleIcon, component: BotSkillsPage },
    { id: "usage", order: 90, title: "Notifications", icon: BellIcon, component: BotUsagePage },
  ],
  commands: [
    {
      id: "details.new-routine",
      title: "New routine…",
      group: "Routines",
      keywords: ["schedule", "recurring", "every"],
      when: (context) => isBot(context.selection),
      run: (context) => {
        context.shell.setDetailsOpen(true);
        requestRoutineDialog({ slug: slugOf(context), routineId: "new" });
      },
    },
    {
      id: "details.memory",
      title: "Open this Bot's memory",
      group: "Bots",
      keywords: ["memory", "notes", "MEMORY.md", "search"],
      when: (context) => isBot(context.selection),
      run: (context) => context.navigate(`/bots/${slugOf(context)}/memory`),
    },
    // No "Open this Bot's computer" command: Computer is a Bot settings page, listed only where
    // Bots have one (`requires: "computer"`).
  ],
  // "All chats…" (the chat's title menu) opens the panel on its Library (./intents requestPanelTab).
  overlays: [{ id: "details.panel-tab", component: PanelTabOpener }],
  // Three entries per routine: with nothing typed, only the first few show (F1's emptyLimit).
  paletteSources: [{ id: "details.routines", group: "Routines", placement: "bottom", emptyLimit: 3, useCommands: useRoutineCommands }],
});
