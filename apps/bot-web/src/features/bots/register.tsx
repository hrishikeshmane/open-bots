/**
 * F2: Bot lifecycle and sharing. Create (templates or blank), edit, hide, duplicate, delete,
 * export and import `.openbot.json`. BotState lives in the launcher (control API), never in the
 * Bot folder.
 *
 *   /bots/new                  New Bot, a route modal over the page that opened it: the template gallery,
 *   /bots/new/<template|blank> the form, /bots/new/describe Describe (one frame, the steps under it)
 *   /bots/import               Import, a route modal over the page that opened it (opened cold: over Home)
 *   /bots/hidden               Hidden Bots
 *   /bots/$slug/edit?section=  "{Name} settings", a route modal over the Bot's chat (Profile: edit + lifecycle)
 *   /bots/$slug/duplicate      the modal, duplicate open /bots/$slug/delete          the modal, delete open
 *   /bots/$slug/export         Export, a route modal over the Bot's chat
 *
 * `/bots/$slug` itself is the chat core's; these are flat routes beside it (AGENTS.md). A new
 * Bot's creation intro (bot-kit `bots/intro.ts`) is sent by the IntroSender overlay the first time
 * its home chat is open.
 */
import { createRoute, lazyRouteComponent, Link } from "@tanstack/react-router";
import { Button } from "@open-bots/bot-ui/components/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { PlusIcon, UserRoundIcon } from "lucide-react";
import { lazy, useMemo } from "react";

import { defineFeature, type Command, type CommandContext } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { formatChord } from "../../app/shell/shortcuts";
import { ToolbarButton } from "../../app/shell/Toolbar";
import { isPhoneCredential, launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { SessionRestarter, setHiddenBySlug, useBotDirectory } from "../../lib/bots";
import { validateBotSettingsSearch } from "./botSettings";
import { hiddenBots, HiddenBotsFooter } from "./HiddenBots";
import { IntroSender } from "./IntroSender";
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
      // "{Name} settings": a modal over the Bot's chat, where a cold link closes to (shell design §5).
      ...(["edit", "duplicate", "delete"] as const).map((leaf) =>
        createRoute({
          getParentRoute: () => shell,
          path: `/bots/$slug/${leaf}`,
          component: lazyRouteComponent(() => import("./BotSettingsPage"), leaf === "edit" ? "BotSettingsPage" : leaf === "duplicate" ? "DuplicateBotPage" : "DeleteBotPage"),
          staticData: { modal: { behind: (params) => ({ path: "/bots/$slug", params: { slug: params.slug ?? "" } }) } },
          ...(leaf === "edit" ? { validateSearch: validateBotSettingsSearch } : {}),
        }),
      ),
      createRoute({
        getParentRoute: () => shell,
        path: "/bots/$slug/export",
        component: lazyRouteComponent(() => import("./ExportPage"), "ExportPage"),
        staticData: { modal: { behind: (params) => ({ path: "/bots/$slug", params: { slug: params.slug ?? "" } }) } },
      }),
    ];
  },
  // Bot settings › Profile: the edit form (a phone's token sees the profile; editing is the computer's).
  botSettings: [{ id: "profile", order: 10, title: "Profile", icon: UserRoundIcon, component: lazy(() => import("./EditBotPage").then((module) => ({ default: module.ProfileSection }))) }],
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
    { id: "bots.edit", title: "Edit this Bot", group: "Bots", keywords: ["settings", "persona", "rename", "profile"], when: botOnComputer, run: (context) => context.navigate(`/bots/${slugOf(context)}/edit`) },
    { id: "bots.export", title: "Export this Bot…", group: "Bots", keywords: ["share", "openbot", "download"], when: botOnComputer, run: (context) => context.navigate(`/bots/${slugOf(context)}/export`) },
    { id: "bots.duplicate", title: "Duplicate this Bot…", group: "Bots", keywords: ["copy", "clone"], when: botOnComputer, run: (context) => context.navigate(`/bots/${slugOf(context)}/duplicate`) },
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
        context.navigate(result.ok ? "/" : `/bots/${slug}/edit`);
      },
    },
    { id: "bots.delete", title: "Delete this Bot…", group: "Bots", keywords: ["remove", "trash"], when: botOnComputer, run: (context) => context.navigate(`/bots/${slugOf(context)}/delete`) },
  ],
  paletteSources: [{ id: "bots.unhide", group: "Hidden Bots", useCommands: useUnhideCommands }],
  // A new Bot's creation intro goes out the first time its home chat is open (IntroSender.tsx).
  // IntroSender: a new Bot's first message. SessionRestarter: a busy Bot thread's session restarts
  // once it is quiet, after a persona or memory edit (`~/lib/bots` sessions).
  overlays: [
    { id: "bots.intro", component: IntroSender },
    // OpenBotStarter: an install with no Bots opens into OpenBot's chat (first-run UX).
    { id: "bots.openbot", component: OpenBotStarter },
    { id: "bots.session-restarter", component: SessionRestarter },
  ],
});
