import { resolveTheme, readThemePreference, setThemePreference } from "@open-bots/bot-ui/hooks/useTheme";
import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { SettingsPage } from "./SettingsPage";

export default defineFeature({
  id: "settings",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/settings", component: SettingsPage })],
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
