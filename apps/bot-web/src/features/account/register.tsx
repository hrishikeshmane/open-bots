import { createRoute, Navigate } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { AccountFooterRow } from "./AccountEntry";
import { AccountSheetButton } from "./AccountSheet";

/**
 * Account: the sidebar's owner row (your initials and name with the account menu, and the plug that
 * opens Connect apps; shell design §2) and the phone home bar's avatar with the account sheet: one
 * set of rows on both (AccountMenu.tsx). Other features add rows with the sidebar's `account` slot
 * (Hidden Bots). `/account`, the old account page, opens Settings › General (your name and computer).
 */
export default defineFeature({
  id: "account",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/account", component: () => <Navigate hash="general" replace to="/settings" /> })],
  sidebar: [{ id: "account.row", order: 900, slot: "footer", component: AccountFooterRow }],
  toolbar: [{ id: "account.sheet", order: 100, area: "start", component: AccountSheetButton }],
});
