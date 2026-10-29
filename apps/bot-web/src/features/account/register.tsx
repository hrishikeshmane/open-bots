import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { AccountFooterRow, AccountPage, AccountSheetButton } from "./AccountEntry";

/**
 * Account: the sidebar's owner row (your initials and name with the account menu, and the plug that
 * opens Connect apps; shell design §2), the phone home bar's account avatar with the account sheet,
 * and /account. Other features add account-menu rows with the sidebar's `account` slot (Hidden Bots).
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
