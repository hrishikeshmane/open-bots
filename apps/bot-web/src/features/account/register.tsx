import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { AccountFooterRow, AccountPage, AccountSheetButton } from "./AccountEntry";
import { ConnectAppsRow } from "./AccountPanel";

/**
 * Account: the sidebar footer's "Connect apps" row (opens /apps, the connectors feature) and account row (host, plan meter,
 * theme), the phone home bar's account avatar with the account sheet, and /account.
 * Footer order: 100-119 stay free for Hidden Bots (Bot lifecycle), then Connect apps, then the
 * account row last.
 */
export default defineFeature({
  id: "account",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/account", component: AccountPage })],
  sidebar: [
    { id: "account.connect-apps", order: 120, slot: "footer", component: () => <ConnectAppsRow variant="footer" /> },
    { id: "account.row", order: 900, slot: "footer", component: AccountFooterRow },
  ],
  toolbar: [{ id: "account.sheet", order: 100, area: "start", component: AccountSheetButton }],
  commands: [
    {
      id: "account.open",
      title: "Account and plan usage",
      group: "Navigation",
      keywords: ["plan", "usage", "quota", "limits", "server", "host", "appearance"],
      run: ({ navigate }) => navigate("/account"),
    },
  ],
});
