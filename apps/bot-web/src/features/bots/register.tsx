/**
 * F2: Bot lifecycle and sharing. Create (templates or blank), edit, hide, duplicate, delete,
 * export and import `.openbot.json`. BotState lives in the launcher (control API), never in the
 * Bot folder.
 *
 *   /bots/new                  template gallery          /bots/new/<template|blank>  the form
 *   /bots/import               import preview            /bots/hidden                Hidden Bots
 *   /bots/$slug/edit           edit + lifecycle          /bots/$slug/export          export
 *   /bots/$slug/duplicate      edit, duplicate open      /bots/$slug/delete          edit, delete open
 *
 * `/bots/$slug` itself is the chat core's; these are flat routes beside it (AGENTS.md). A new
 * Bot's creation intro (bot-kit `bots/intro.ts`) is sent by the IntroSender overlay the first time
 * its home chat is open.
 */
import { createRoute, lazyRouteComponent, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useMemo } from "react";

import { defineFeature, type Command, type CommandContext } from "../../app/registry/types";
import { ToolbarButton } from "../../app/shell/Toolbar";
import { isPhoneCredential, launcherControlClient, useIsPhoneCredential } from "../../connection/control";
import { computerOnlyPage } from "../connection/LocalOnly";
import { SessionRestarter, setHiddenBySlug, useBotDirectory } from "../../lib/bots";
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

/** The roster's New Bot button; none on a phone (Bots are made on the computer). */
function NewBotButton(props: { readonly mode: Parameters<typeof ToolbarButton>[0]["mode"] }) {
  const phone = useIsPhoneCredential();
  if (phone) return null;
  return (
    <ToolbarButton label="New Bot" mode={props.mode} render={<Link data-testid="toolbar-new-bot" to="/bots/new" />}>
      <PlusIcon />
    </ToolbarButton>
  );
}

export default defineFeature({
  id: "bots",
  routes: ({ shell }) => {
    // `computer`: a page only the computer can use; a phone gets "Change this on your computer." (LocalOnly.tsx).
    const page = (path: string, load: () => Promise<Record<string, unknown>>, name: string, computer?: string) => {
      const component = lazyRouteComponent(load as never, name as never);
      return createRoute({ getParentRoute: () => shell, path, component: computer === undefined ? component : computerOnlyPage(computer, component as never) });
    };
    return [
      page("/bots/new", () => import("./NewBotPage"), "NewBotPage", "New Bot"),
      page("/bots/new/$template", () => import("./NewBotPage"), "NewBotPage", "New Bot"),
      page("/bots/import", () => import("./ImportPage"), "ImportPage", "Import a Bot"),
      page("/bots/hidden", () => import("./HiddenBotsPage"), "HiddenBotsPage"),
      page("/bots/$slug/edit", () => import("./EditBotPage"), "EditBotPage", "Edit this Bot"),
      page("/bots/$slug/duplicate", () => import("./EditBotPage"), "DuplicateBotPage", "Duplicate this Bot"),
      page("/bots/$slug/delete", () => import("./EditBotPage"), "DeleteBotPage", "Delete this Bot"),
      page("/bots/$slug/export", () => import("./ExportPage"), "ExportPage", "Export this Bot"),
    ];
  },
  // The mockup's footer row "Hidden Bots 2 ›" (phones: the account sheet).
  sidebar: [{ id: "bots.hidden", order: 110, slot: "footer", component: HiddenBotsFooter }],
  toolbar: [
    {
      id: "bots.new",
      order: 110,
      area: "end",
      component: ({ mode }) => <NewBotButton mode={mode} />,
    },
  ],
  commands: [
    { id: "bots.new", title: "New Bot…", group: "Bots", shortcut: "mod+n", keywords: ["create", "template"], when: onComputer, run: ({ navigate }) => navigate("/bots/new") },
    { id: "bots.new-blank", title: "New blank Bot", group: "Bots", keywords: ["create", "empty"], when: onComputer, run: ({ navigate }) => navigate("/bots/new/blank") },
    { id: "bots.import", title: "Import Bot…", group: "Bots", keywords: ["openbot", "file", "json", "paste"], when: onComputer, run: ({ navigate }) => navigate("/bots/import") },
    { id: "bots.hidden", title: "Hidden Bots", group: "Bots", keywords: ["unhide", "show"], run: ({ navigate }) => navigate("/bots/hidden") },
    { id: "bots.edit", title: "Edit this Bot", group: "Bots", keywords: ["settings", "persona", "rename"], when: botOnComputer, run: (context) => context.navigate(`/bots/${slugOf(context)}/edit`) },
    { id: "bots.export", title: "Export this Bot…", group: "Bots", keywords: ["share", "openbot", "download"], when: botOnComputer, run: (context) => context.navigate(`/bots/${slugOf(context)}/export`) },
    { id: "bots.duplicate", title: "Duplicate this Bot…", group: "Bots", keywords: ["copy", "clone"], when: botOnComputer, run: (context) => context.navigate(`/bots/${slugOf(context)}/duplicate`) },
    {
      id: "bots.hide",
      title: "Hide this Bot",
      group: "Bots",
      keywords: ["archive", "remove from roster"],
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
