import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { AccountFooterRow, AccountPage, AccountSheetButton } from "./AccountEntry";

/**
 * Account: the sidebar footer's row (your avatar with the account menu, and the "Connect apps"
 * pill, calm-ui §1.1), the phone home bar's account avatar with the account sheet, and /account.
 * Footer order: 100-119 stay free for Hidden Bots (Bot lifecycle), then the account row last.
 */
export default defineFeature({
  id: "account",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/account", component: AccountPage })],
  sidebar: [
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
