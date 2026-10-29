import { defineFeature } from "../../app/registry/types";

/** Shell-level commands: palette, roster sidebar and details pane. */
export default defineFeature({
  id: "navigation",
  commands: [
    {
      id: "navigation.palette",
      title: "Open command palette",
      group: "Navigation",
      shortcut: "mod+k",
      inModal: true,
      run: ({ shell }) => shell.openPalette(),
    },
    {
      id: "navigation.toggle-sidebar",
      title: "Expand or collapse the sidebar",
      group: "Navigation",
      shortcut: "mod+b",
      keywords: ["sidebar", "left", "roster", "rail", "collapse", "expand", "hide"],
      run: ({ shell }) => shell.toggleSidebar(),
    },
    {
      id: "navigation.toggle-details",
      title: "Toggle details pane",
      group: "Navigation",
      shortcut: "mod+\\",
      keywords: ["panel", "sidebar", "right"],
      // Only a Bot's routes have the panel (simplify-v04 change 1).
      when: ({ selection }) => selection.kind === "bot",
      run: ({ shell }) => shell.toggleDetails(),
    },
  ],
});
