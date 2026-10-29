import { resolveTheme, readThemePreference, setThemePreference } from "@open-bots/bot-ui/hooks/useTheme";
import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { SettingsPage } from "./SettingsPage";

export default defineFeature({
  id: "settings",
  // A large modal over the page that opened it (T3 #24847): its nav is the modal's left column.
  // Opened cold (a deep link), Home is behind it.
  routes: ({ shell }) => [
    createRoute({ getParentRoute: () => shell, path: "/settings", component: SettingsPage, staticData: { modal: { behind: () => ({ path: "/", params: {} }) } } }),
  ],
  commands: [
    { id: "settings.open", title: "Open settings", group: "Navigation", shortcut: "mod+,", run: ({ navigate }) => navigate("/settings") },
    {
      id: "settings.toggle-theme",
      title: "Toggle light / dark",
      group: "Appearance",
      shortcut: "mod+shift+l",
      inModal: true,
      keywords: ["theme", "dark mode", "appearance"],
      run: () => setThemePreference(resolveTheme(readThemePreference()) === "dark" ? "light" : "dark"),
    },
  ],
});
