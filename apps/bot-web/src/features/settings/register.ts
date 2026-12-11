import { resolveTheme, readThemePreference, setThemePreference } from "@open-bots/bot-ui/hooks/useTheme";
import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { createElement } from "react";
import { Settings2Icon } from "lucide-react";

import { defineFeature, type Command } from "../../app/registry/types";
import { SETTINGS_ROWS, SETTINGS_SECTIONS, settingsSearch } from "./sections";
import "./settings.css";

const icon = createElement(Settings2Icon);

/**
 * The palette's Settings entries: each section in the empty palette (Grok's few), and each titled
 * row once you type ("theme", "devices"). Each opens Settings at that row (`/settings#<row>`).
 */
const paletteEntries: ReadonlyArray<Command> = [
  ...SETTINGS_SECTIONS.map(({ id, title, keywords }, index): Command => ({
    id: `settings.section.${id}`,
    title: `Settings › ${title}`,
    group: "Settings",
    rest: 100 + index,
    icon,
    keywords: ["settings", "preferences", ...keywords],
    run: ({ navigate }) => navigate(`/settings#${id}`),
  })),
  ...SETTINGS_ROWS.flatMap(({ id, section, title, keywords }): ReadonlyArray<Command> => {
    if (title === undefined) return [];
    const sectionTitle = SETTINGS_SECTIONS.find((entry) => entry.id === section)?.title ?? "";
    return [{ id: `settings.row.${id}`, title: `Settings › ${title}`, description: sectionTitle, group: "Settings", icon, keywords: ["settings", sectionTitle, ...(keywords ?? [])], run: ({ navigate }) => navigate(`/settings#${id}`) }];
  }),
];

export default defineFeature({
  id: "settings",
  // A modal over the page that opened it (T3 #24847, Grok's Settings). Opened cold (a deep link),
  // Home is behind it. `?row=` names a row to bring into view (./sections). The page is its own
  // chunk; App warms it while idle, so the first open does not wait for it.
  routes: ({ shell }) => [
    createRoute({ getParentRoute: () => shell, path: "/settings", component: lazyRouteComponent(() => import("./SettingsPage"), "SettingsPage"), validateSearch: settingsSearch, staticData: { modal: { behind: () => ({ path: "/", params: {} }) } } }),
  ],
  commands: [
    { id: "settings.open", title: "Open settings", group: "Navigation", shortcut: "mod+,", run: ({ navigate }) => navigate("/settings") },
    {
      id: "settings.toggle-theme",
      title: "Switch between light and dark",
      group: "Appearance",
      shortcut: "mod+shift+l",
      inModal: true,
      keywords: ["theme", "dark mode", "appearance"],
      run: () => setThemePreference(resolveTheme(readThemePreference()) === "dark" ? "light" : "dark"),
    },
    ...paletteEntries,
  ],
});
