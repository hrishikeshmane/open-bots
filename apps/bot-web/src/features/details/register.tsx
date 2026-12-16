import { useAtomValue } from "@effect/atom-react";
import { botRoutines, routineTitle, scheduleText } from "@open-bots/bot-kit/routines";
import { toast } from "~/lib/toast";
import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { useMemo } from "react";

import { defineFeature, type Command, type CommandContext } from "../../app/registry/types";
import { BOT_PARAMS, botPath, type ShellSelection } from "../../app/shell/selection";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { runRoutineNowChecked } from "../../lib/codexBots";
import { runCommand } from "../../lib/commands";
import { useHostModels } from "../connection/launcher";
import { BotPanelSlot } from "./lazyPanel";
import { PanelOpener } from "./panelOpener";
import { requestRoutineDialog } from "./intents";
import { useDetailsBot } from "./useDetailsBot";

/**
 * F3, the Bot panel (shell design §4). The shell places it (desktop column, tablet sheet, phone
 * sheet); it holds everything about one Bot: Details (what needs you, routines, what it works
 * with, what it keeps), Computer, and Advanced (every setting, each row opening its editor as a
 * sub-page: ./BotPanel, ./panelPages). The old "{Name} settings" links open the same editors there
 * (features/bots/BotSettingsPage.tsx, ./panelNav). Plus two pages under the Bot: `/bots/:slug/memory`
 * (every memory entry: search, view, edit as text) and `/bots/:slug/computer` (the Bot's browser, live).
 * The panel's code loads on its own (./lazyPanel), after a chat's first load.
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
    createRoute({ getParentRoute: () => shell, path: "/bots/$slug/memory", params: BOT_PARAMS, component: lazyRouteComponent(() => import("./MemoryPage"), "MemoryPage") }),
    // A full-screen overlay (fixed, above the frame) inside the shell, so it can jump back to cards.
    createRoute({ getParentRoute: () => shell, path: "/bots/$slug/computer", params: BOT_PARAMS, component: lazyRouteComponent(() => import("./ComputerPage"), "ComputerPage") }),
  ],
  // The panel (shell design §4): the Bot's face, name and role, then Details, Computer and Advanced (./BotPanel).
  details: [{ id: "details.bot", order: 10, title: "Bot", bare: true, when: isBot, component: BotPanelSlot }],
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
      run: (context) => context.navigate(botPath(slugOf(context), "memory")),
    },
    // No "Open this Bot's computer" command: Computer is the panel's own tab.
  ],
  // A link into a Bot's settings, or "All chats…", opens the panel at that place (./panelNav).
  overlays: [{ id: "details.panel-tab", component: PanelOpener }],
  // Three entries per routine: with nothing typed, only the first few show (F1's emptyLimit).
  paletteSources: [{ id: "details.routines", group: "Routines", placement: "bottom", emptyLimit: 3, useCommands: useRoutineCommands }],
});
