import { useAtomValue } from "@effect/atom-react";
import { botRoutines, routineTitle, scheduleText } from "@open-bots/bot-kit/routines";
import { toast } from "~/lib/toast";
import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { BellIcon, BrainIcon, MessagesSquareIcon, MonitorIcon, Repeat2Icon, ShieldIcon } from "lucide-react";
import { useMemo } from "react";

import { defineFeature, type Command, type CommandContext } from "../../app/registry/types";
import type { ShellSelection } from "../../app/shell/selection";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { runRoutineNowChecked } from "../../lib/codexBots";
import { runCommand } from "../../lib/commands";
import { useHostModels } from "../connection/launcher";
import { ChatsSection } from "./ChatsSection";
import { requestRoutineDialog } from "./intents";
import { MemorySection } from "./MemorySection";
import { NeedsYouSection, SafetyFootSection } from "./panelParts";
import { RoutinesSection } from "./RoutinesSection";
import { ScreenSection } from "./ScreenPreview";
import { BotComputerPage, BotRulesPage, BotUsagePage } from "./settingsPages";
import { useDetailsBot } from "./useDetailsBot";

/**
 * F3, the Bot panel and its settings (shell design §5). The panel (the shell places it: desktop
 * column, tablet sheet, phone sheet) shows what the Bot is doing now and next: Routines. What the
 * Bot *is* goes behind the gear, in "{Name} settings" (features/bots/BotSettingsPage.tsx): Rules
 * (headed by the safety line), Computer, Routines, Memory, Chats (docs/hld/side-chats.md) and
 * Notifications and usage, each today's section. Plus two pages under the Bot: `/bots/:slug/memory`
 * (every memory file: search, view, edit) and `/bots/:slug/computer` (the Bot's browser, live).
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
  // The panel (shell design §5): what needs you, the screen, Routines, and the safety foot.
  details: [
    { id: "details.needs-you", order: 10, title: "Needs you", bare: true, when: isBot, component: NeedsYouSection },
    { id: "details.screen", order: 20, title: "Screen", bare: true, when: isBot, component: ScreenSection },
    { id: "details.routines", order: 40, title: "Routines", bare: true, when: isBot, component: RoutinesSection },
    { id: "details.safety", order: 900, title: "Safety", bare: true, when: isBot, component: SafetyFootSection },
  ],
  // Profile 10 (bots), Apps 30 (connectors) and Files 70 (files) are their features' own.
  botSettings: [
    { id: "rules", order: 20, title: "Rules", icon: ShieldIcon, component: BotRulesPage },
    { id: "computer", order: 40, title: "Computer", icon: MonitorIcon, component: BotComputerPage },
    { id: "routines", order: 50, title: "Routines", icon: Repeat2Icon, component: RoutinesSection },
    { id: "memory", order: 60, title: "Memory", icon: BrainIcon, component: MemorySection },
    { id: "chats", order: 80, title: "Chats", icon: MessagesSquareIcon, component: ChatsSection },
    { id: "usage", order: 90, title: "Notifications and usage", icon: BellIcon, component: BotUsagePage },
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
    // No "Open this Bot's computer": Bots get no browser in the MVP, and its page only says "Not
    // available yet" (simplify-v04 change 2: nothing unbuilt on offer; QA v0.4 B10).
  ],
  // Three entries per routine: with nothing typed, only the first few show (F1's emptyLimit).
  paletteSources: [{ id: "details.routines", group: "Routines", placement: "bottom", emptyLimit: 3, useCommands: useRoutineCommands }],
});
