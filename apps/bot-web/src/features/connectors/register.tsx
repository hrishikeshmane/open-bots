/**
 * F5: connectors. Apps reach Bots through Executor (the launcher fronts it) and the per-Bot
 * connectors-mcp adapter; data and actions come from `~/lib/connectors`.
 *
 *   /apps                       Connect apps: Executor's apps, their accounts, which Bots use them
 *   /bots/$slug/apps            a Bot's grants (app, account, classes); ?setup=1 after create
 *   /bots/$slug/apps/activity   the Bot's connector audit
 *
 * The details pane gets an "Apps" section for a Bot. The sidebar's "Connect apps" footer row is
 * the account feature's (order 120); it links here.
 */
import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { ActivityIcon, PlugIcon, ShieldCheckIcon } from "lucide-react";

import { defineFeature, type CommandContext } from "../../app/registry/types";
import { isPhoneCredential } from "../../connection/control";
import { computerOnlyPage } from "../connection/LocalOnly";
import { AppsDetails } from "./AppsDetails";

const isBot = ({ selection }: CommandContext) => selection.kind === "bot";
/** Connecting apps and granting them stay on the computer (a phone's token can't). */
const onComputer = () => !isPhoneCredential();
const slugOf = ({ selection }: CommandContext) => (selection.kind === "bot" ? selection.slug : "");

export default defineFeature({
  id: "connectors",
  routes: ({ shell }) => {
    const page = (path: string, load: () => Promise<Record<string, unknown>>, name: string, computer?: string) => {
      const component = lazyRouteComponent(load as never, name as never);
      return createRoute({ getParentRoute: () => shell, path, component: computer === undefined ? component : computerOnlyPage(computer, component as never) });
    };
    return [
      page("/apps", () => import("./ConnectAppsPage"), "ConnectAppsPage", "Connect apps"),
      page("/bots/$slug/apps", () => import("./BotAppsPage"), "BotAppsPage", "This Bot's apps"),
      page("/bots/$slug/apps/activity", () => import("./ActivityPage"), "ActivityPage"),
    ];
  },
  // After F3's Profile 20, Computer and usage 30, Routines 40 and Memory 50: the mockup's order stays whole.
  details: [{ id: "connectors.apps", order: 60, title: "Apps", bare: true, when: (selection) => selection.kind === "bot", component: AppsDetails }],
  commands: [
    {
      id: "connectors.connect-apps",
      title: "Connect apps…",
      icon: <PlugIcon />,
      group: "Apps",
      keywords: ["gmail", "calendar", "slack", "executor", "connectors", "accounts", "sign in", "integrations"],
      when: onComputer,
      run: ({ navigate }) => navigate("/apps"),
    },
    {
      id: "connectors.bot-apps",
      title: "Manage this Bot's apps",
      icon: <ShieldCheckIcon />,
      group: "Apps",
      keywords: ["grants", "permissions", "connectors", "gmail", "slack"],
      when: (context) => isBot(context) && onComputer(),
      run: (context) => context.navigate(`/bots/${slugOf(context)}/apps`),
    },
    {
      id: "connectors.bot-activity",
      title: "This Bot's app activity",
      icon: <ActivityIcon />,
      group: "Apps",
      keywords: ["audit", "log", "connector calls"],
      when: isBot,
      run: (context) => context.navigate(`/bots/${slugOf(context)}/apps/activity`),
    },
  ],
});
