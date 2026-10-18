import { resolveTheme, readThemePreference, setThemePreference } from "@open-bots/bot-ui/hooks/useTheme";
import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { SettingsPage } from "./SettingsPage";
import { SettingsSidebarNav } from "./SettingsNav";

export default defineFeature({
  id: "settings",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/settings", component: SettingsPage })],
  // On /settings the sidebar lists the six sections in place of the roster (simplify-v04 change 9).
  sidebar: [{ id: "settings.nav", order: 100, slot: "settings", component: SettingsSidebarNav }],
  commands: [
    { id: "settings.open", title: "Open settings", group: "Navigation", shortcut: "mod+,", run: ({ navigate }) => navigate("/settings") },
    {
      id: "settings.toggle-theme",
      title: "Toggle light / dark",
      group: "Appearance",
      shortcut: "mod+shift+l",
      keywords: ["theme", "dark mode", "appearance"],
      run: () => setThemePreference(resolveTheme(readThemePreference()) === "dark" ? "light" : "dark"),
    },
  ],
});
