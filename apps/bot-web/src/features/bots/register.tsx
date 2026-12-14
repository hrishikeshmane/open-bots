/**
 * F2: Bot lifecycle and sharing. Create (templates or blank), edit, hide, duplicate, delete,
 * export and import `.openbot.json`. BotState lives in the launcher (control API), never in the
 * Bot folder.
 *
 *   /bots/new                  New Bot, a route modal over the page that opened it: the template gallery,
 *   /bots/new/<template|blank> the form, /bots/new/describe Describe (one frame, the steps under it)
 *   /bots/new?preview=<t>      the gallery with a template's preview open, a step Back closes (./previewStep)
 *   /bots/import               Import, a route modal over the page that opened it (opened cold: over Home)
 *   /bots/hidden               Hidden Bots
 *   /bots/$slug/edit?section=  opens the Bot panel at that editor (shell design §4: the panel is the settings)
 *   /bots/$slug/duplicate      the panel's Advanced, Duplicate open   /bots/$slug/delete   the same, Delete open
 *   /bots/$slug/export         Export, a route modal over the Bot's chat
 *
 * `/bots/$slug` itself is the chat core's; these are flat routes beside it (AGENTS.md). A new
 * Bot's chat opens on its hello (bot-kit `bots/intro.ts` introHello, chat FirstRun.tsx): nothing is sent.
 */
import { createRoute, lazyRouteComponent, Link } from "@tanstack/react-router";
import { Button } from "@open-bots/bot-ui/components/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { PlusIcon } from "lucide-react";
import { useMemo } from "react";

import { defineFeature, type Command, type CommandContext } from "../../app/registry/types";
import { BOT_PARAMS, botPath } from "../../app/shell/selection";
import { useShell } from "../../app/shell/ShellContext";
import { formatChord } from "../../app/shell/shortcuts";
import { ToolbarButton } from "../../app/shell/Toolbar";
import { isPhoneCredential, launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { SessionRestarter, setHiddenBySlug, useBotDirectory } from "../../lib/bots";
import { validateBotSettingsSearch } from "./botSettings";
import { CutCreateFinisher } from "./CutCreateFinisher";
import { hiddenBots, HiddenBotsFooter } from "./HiddenBots";
import { OpenBotStarter } from "./OpenBotStarter";

const isBot = ({ selection }: CommandContext) => selection.kind === "bot";
/** Creating, importing, editing, duplicating, exporting and deleting Bots stay on the computer (a phone's token can't). */
const onComputer = () => !isPhoneCredential();
const botOnComputer = (context: CommandContext) => isBot(context) && onComputer();
const slugOf = ({ selection }: CommandContext) => (selection.kind === "bot" ? selection.slug : "");

/** "Show <Bot>" for every hidden Bot. */
function useUnhideCommands(): ReadonlyArray<Command> {
  const directory = useBotDirectory();
  const hidden = hiddenBots(directory.records);
  return useMemo(
    () =>
      hidden.map((record) => ({
        id: record.slug,
        title: `Show ${record.spec?.name ?? record.slug}`,
        keywords: ["unhide", "hidden", record.slug],
        run: async () => {
          const control = launcherControlClient();
          if (control) await setHiddenBySlug(control, record.slug, false);
        },
      })),
    [hidden],
  );
}

/**
 * The phone home bar's New Bot button; none with a phone's token (Bots are made on the computer).
 * Desktop and tablet have the "+" right of the sidebar's Search field (features/search).
 */
function NewBotButton(props: { readonly mode: Parameters<typeof ToolbarButton>[0]["mode"] }) {
  const phone = useIsPhoneCredential();
  if (phone || props.mode !== "phone") return null;
  return (
    <ToolbarButton label="New Bot" mode={props.mode} render={<Link data-testid="toolbar-new-bot" to="/bots/new" />}>
      <PlusIcon />
    </ToolbarButton>
  );
}

/** The rail's "+" (shell design §4: at the bottom, above your avatar); the open sidebar's is right of its Search field. */
function RailNewBot() {
  const { sidebarForm } = useShell();
  const phone = useIsPhoneCredential();
  if (sidebarForm !== "rail" || phone) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button aria-label="New Bot" className="size-10 rounded-xl text-muted-foreground hover:text-foreground" data-testid="rail-new-bot" render={<Link to="/bots/new" />} size="icon" variant="ghost" />}
      >
        <PlusIcon className="size-4.5" />
      </TooltipTrigger>
      <TooltipPopup side="right" sideOffset={6}>
        New Bot ({formatChord("mod+n")})
      </TooltipPopup>
    </Tooltip>
  );
}

export default defineFeature({
  id: "bots",
  routes: ({ shell }) => {
    // New Bot: a modal over the page that opened it (opened cold: over Home). The frame is the layout
    // route, so moving between its steps keeps it mounted; the steps say it is a modal (the leaf decides).
    const newBot = createRoute({ getParentRoute: () => shell, path: "/bots/new", component: lazyRouteComponent(() => import("./NewBotPage"), "NewBotModal") });
    const step = (path: string) =>
      createRoute({
        getParentRoute: () => newBot,
        path,
        component: lazyRouteComponent(() => import("./NewBotPage"), "NewBotStep"),
        staticData: { modal: { behind: () => ({ path: "/", params: {} }) } },
      });
    return [
      newBot.addChildren([step("/"), step("$template")]),
      // Import and Export: modals like every other Bot task (./TaskModal); a phone's token sees the line inside.
      createRoute({ getParentRoute: () => shell, path: "/bots/import", component: lazyRouteComponent(() => import("./ImportPage"), "ImportPage"), staticData: { modal: { behind: () => ({ path: "/", params: {} }) } } }),
      createRoute({ getParentRoute: () => shell, path: "/bots/hidden", component: lazyRouteComponent(() => import("./HiddenBotsPage"), "HiddenBotsPage") }),
      // The old "{Name} settings" links: each opens the Bot panel at the same editor and closes over the Bot's chat (./BotSettingsPage).
      ...(["edit", "duplicate", "delete"] as const).map((leaf) =>
        createRoute({
          getParentRoute: () => shell,
          path: `/bots/$slug/${leaf}`,
          params: BOT_PARAMS,
          component: lazyRouteComponent(() => import("./BotSettingsPage"), leaf === "edit" ? "BotSettingsPage" : leaf === "duplicate" ? "DuplicateBotPage" : "DeleteBotPage"),
          staticData: { modal: { behind: (params) => ({ path: "/bots/$slug", params: { slug: params.slug ?? "" }, pathname: botPath(params.slug ?? "") }) } },
          ...(leaf === "edit" ? { validateSearch: validateBotSettingsSearch } : {}),
        }),
      ),
      createRoute({
        getParentRoute: () => shell,
        path: "/bots/$slug/export",
        params: BOT_PARAMS,
        component: lazyRouteComponent(() => import("./ExportPage"), "ExportPage"),
        staticData: { modal: { behind: (params) => ({ path: "/bots/$slug", params: { slug: params.slug ?? "" }, pathname: botPath(params.slug ?? "") }) } },
      }),
    ];
  },
  // "Hidden Bots" in the account menu once there are some (shell design §2; phones: the account sheet).
  sidebar: [
    { id: "bots.hidden", order: 110, slot: "account", component: HiddenBotsFooter },
    { id: "bots.new-rail", order: 800, slot: "footer", component: RailNewBot },
  ],
  toolbar: [
    {
      id: "bots.new",
      order: 110,
      area: "end",
      component: ({ mode }) => <NewBotButton mode={mode} />,
    },
  ],
  commands: [
    { id: "bots.new", title: "New Bot…", group: "Actions", rest: 10, icon: <PlusIcon />, shortcut: "mod+n", keywords: ["create", "template"], when: onComputer, run: ({ navigate }) => navigate("/bots/new") },
    { id: "bots.new-blank", title: "New blank Bot", group: "Bots", keywords: ["create", "empty"], when: onComputer, run: ({ navigate }) => navigate("/bots/new/blank") },
    { id: "bots.import", title: "Import Bot…", group: "Bots", keywords: ["openbot", "file", "json", "paste"], when: onComputer, run: ({ navigate }) => navigate("/bots/import") },
    { id: "bots.hidden", title: "Hidden Bots", group: "Bots", keywords: ["unhide", "show"], run: ({ navigate }) => navigate("/bots/hidden") },
    { id: "bots.edit", title: "Edit this Bot", group: "Bots", keywords: ["settings", "persona", "rename", "profile"], when: botOnComputer, run: (context) => context.navigate(botPath(slugOf(context), "edit")) },
    { id: "bots.export", title: "Export this Bot…", group: "Bots", keywords: ["share", "openbot", "download"], when: botOnComputer, run: (context) => context.navigate(botPath(slugOf(context), "export")) },
    { id: "bots.duplicate", title: "Duplicate this Bot…", group: "Bots", keywords: ["copy", "clone"], when: botOnComputer, run: (context) => context.navigate(botPath(slugOf(context), "duplicate")) },
    {
      id: "bots.hide",
      title: "Hide this Bot",
      group: "Bots",
      keywords: ["archive", "remove from sidebar"],
      when: isBot,
      run: async (context) => {
        const control = launcherControlClient();
        const slug = slugOf(context);
        const result = control ? await setHiddenBySlug(control, slug, true) : ({ ok: false, error: "missing" } as const);
        // Without a stored state (or a launcher token), the edit page adopts one and hides it there.
        context.navigate(result.ok ? "/" : botPath(slug, "edit"));
      },
    },
    { id: "bots.delete", title: "Delete this Bot…", group: "Bots", keywords: ["remove", "trash"], when: botOnComputer, run: (context) => context.navigate(botPath(slugOf(context), "delete")) },
  ],
  paletteSources: [{ id: "bots.unhide", group: "Hidden Bots", useCommands: useUnhideCommands }],
  // SessionRestarter: a busy Bot thread's session restarts once it is quiet, after a persona or
  // memory edit (`~/lib/bots` sessions).
  overlays: [
    // OpenBotStarter: an install with no Bots opens into OpenBot's chat (first-run UX).
    { id: "bots.openbot", component: OpenBotStarter },
    { id: "bots.session-restarter", component: SessionRestarter },
    // CutCreateFinisher: undoes this tab's create that a reload cut off (QA h-09).
    { id: "bots.cut-create", component: CutCreateFinisher },
  ],
});
