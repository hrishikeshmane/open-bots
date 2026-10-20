import { useAtomValue } from "@effect/atom-react";
import { botRoutines, routineTitle, scheduleText } from "@open-bots/bot-kit/routines";
import { showToast } from "@open-bots/bot-ui/components/toast";
import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { useMemo } from "react";

import { defineFeature, type Command, type CommandContext } from "../../app/registry/types";
import type { ShellSelection } from "../../app/shell/selection";
import { useShell } from "../../app/shell/ShellContext";
import { t3 } from "../../connection/client";
import { runRoutineNowChecked } from "../../lib/codexBots";
import { runCommand } from "../../lib/commands";
import { useHostModels } from "../connection/launcher";
import { ChatsSection } from "./ChatsSection";
import { IdentitySection } from "./IdentitySection";
import { requestRoutineDialog } from "./intents";
import { MemorySection } from "./MemorySection";
import { OverviewSection } from "./OverviewSection";
import { RoutinesSection } from "./RoutinesSection";
import { RulesSection } from "./RulesSection";
import { useDetailsBot } from "./useDetailsBot";

/**
 * F3, the Bot details pane (PLAN "F3 Details / profile pane"): identity, Chats (its home chat and
 * side chats, docs/hld/side-chats.md), Computer, Usage this week, Notifications, Routines and Memory, as details sections for a Bot selection (the shell
 * places them: desktop column, tablet drawer, phone sheet with Done; Profile and Chats open, the rest under "More"). Plus two pages under the
 * Bot: `/bots/:slug/memory` (every memory file: search, view, edit) and `/bots/:slug/computer`
 * (the Bot's browser, live). Routines are in the palette for the selected Bot.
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
          if (!result.ok) showToast(result.error, "error");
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
  details: [
    { id: "details.identity", order: 20, title: "Profile", bare: true, when: isBot, component: IdentitySection },
    { id: "details.chats", order: 25, title: "Chats", bare: true, when: isBot, component: ChatsSection },
    { id: "details.overview", order: 30, title: "Usage and notifications", bare: true, when: isBot, component: OverviewSection },
    { id: "details.routines", order: 40, title: "Routines", bare: true, when: isBot, component: RoutinesSection },
    { id: "details.memory", order: 50, title: "Memory", bare: true, when: isBot, component: MemorySection },
    // Rules lead the panel's "More" fold (calm-ui §1.8); "Asks first" in Profile counts them and a tap
    // opens the fold at them (revealDetailsSection); a paused rule opens it by itself (fold.tsx).
    { id: "details.rules", order: 22, title: "Rules", bare: true, when: isBot, component: RulesSection },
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
