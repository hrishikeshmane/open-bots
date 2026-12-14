/**
 * F5: connectors. Apps reach Bots through Executor (the launcher fronts it) and the per-Bot
 * connectors-mcp adapter; data and actions come from `~/lib/connectors`.
 *
 *   /apps                       Connect apps: every app, its accounts, which Bots use them (and the dialog)
 *   /apps/callback              our own sign-in return page (no shell)
 *   /bots/$slug/apps            a Bot's grants (app, account, classes); ?setup=1 after create
 *   /bots/$slug/apps/activity   the Bot's connector audit
 *
 * The details pane gets an "Apps" section for a Bot. The sidebar's "Connect apps" footer row is
 * the account feature's (order 120); it links here.
 */
import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { ActivityIcon, BlocksIcon, PlugIcon, ShieldCheckIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";

import { defineFeature, type CommandContext } from "../../app/registry/types";
import { BOT_PARAMS, botPath } from "../../app/shell/selection";
import { isPhoneCredential } from "../../connection/control";
import { computerOnlyPage } from "../connection/LocalOnly";
import { AppsDetails } from "./AppsDetails";
import { openConnectApps, useAppsDialog } from "./dialogStore";

/** The one Connect apps dialog, loaded the first time anything opens it. */
const ConnectAppsDialog = lazy(() => import("./ConnectAppsPage").then((module) => ({ default: module.ConnectAppsDialog })));
function ConnectAppsOverlay() {
  const { open } = useAppsDialog();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (open) setLoaded(true);
  }, [open]);
  return loaded ? (
    <Suspense fallback={null}>
      <ConnectAppsDialog />
    </Suspense>
  ) : null;
}

const isBot = ({ selection }: CommandContext) => selection.kind === "bot";
/** Connecting apps and granting them stay on the computer (a phone's token can't). */
const onComputer = () => !isPhoneCredential();
const slugOf = ({ selection }: CommandContext) => (selection.kind === "bot" ? selection.slug : "");

export default defineFeature({
  id: "connectors",
  routes: ({ root, shell }) => {
    const page = (path: string, load: () => Promise<Record<string, unknown>>, name: string, computer?: string) => {
      const component = lazyRouteComponent(load as never, name as never);
      return createRoute({ getParentRoute: () => shell, path, ...(path.startsWith("/bots/$slug") ? { params: BOT_PARAMS } : {}), component: computer === undefined ? component : computerOnlyPage(computer, component as never) });
    };
    return [
      page("/apps", () => import("./ConnectAppsPage"), "ConnectAppsPage", "Connect apps"),
      createRoute({ getParentRoute: () => root, path: "/apps/callback", component: lazyRouteComponent(() => import("./AppsCallbackPage"), "AppsCallbackPage") }),
      page("/bots/$slug/apps", () => import("./BotAppsPage"), "BotAppsPage", "This Bot's apps"),
      page("/bots/$slug/apps/activity", () => import("./ActivityPage"), "ActivityPage"),
    ];
  },
  overlays: [{ id: "connectors.dialog", component: ConnectAppsOverlay }],
  // Bot settings › Apps, after Profile and Rules (shell design §5).
  botSettings: [{ id: "apps", order: 30, title: "Apps", icon: BlocksIcon, component: AppsDetails }],
  commands: [
    {
      id: "connectors.connect-apps",
      title: "Connect apps…",
      icon: <PlugIcon />,
      group: "Actions",
      rest: 30,
      keywords: ["gmail", "calendar", "slack", "executor", "connectors", "accounts", "sign in", "integrations"],
      when: onComputer,
      run: () => openConnectApps(),
    },
    {
      id: "connectors.bot-apps",
      title: "Manage this Bot's apps",
      icon: <ShieldCheckIcon />,
      group: "Apps",
      keywords: ["grants", "permissions", "connectors", "gmail", "slack"],
      when: (context) => isBot(context) && onComputer(),
      run: (context) => context.navigate(botPath(slugOf(context), "apps")),
    },
    {
      id: "connectors.bot-activity",
      title: "This Bot's app activity",
      icon: <ActivityIcon />,
      group: "Apps",
      keywords: ["audit", "log", "connector calls"],
      when: isBot,
      run: (context) => context.navigate(botPath(slugOf(context), "apps/activity")),
    },
  ],
});
