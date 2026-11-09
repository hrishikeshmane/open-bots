import { RefreshCwIcon } from "lucide-react";

import { defineFeature } from "../../app/registry/types";
import { readyRegistration } from "../../lib/pwa";
import { toast } from "../../lib/toast";

/** The open chat's message box (the main pane's, never one in a dialog). */
const composerField = () => document.querySelector<HTMLElement>('[data-testid="main-pane"] [data-testid="composer-input"]');

/**
 * Asks the service worker for a newer build: one found shows the PWA overlay's "Update ready ·
 * Reload". Without a worker (a dev server, plain http) Settings › Updates shows the versions instead.
 */
async function checkForUpdates(navigate: (to: string) => void): Promise<void> {
  const registration = await readyRegistration(1_500);
  if (registration === null) {
    navigate("/settings#about");
    return;
  }
  await registration.update().catch(() => undefined);
  if (registration.installing === null && registration.waiting === null) toast({ title: "OpenBots is up to date" });
}

/** Shell-level commands: palette, sidebar, details pane, history, the message box, updates. */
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
      keywords: ["sidebar", "left", "roster", "rail", "collapse", "expand", "hide", "compact"],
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
    // Grok's key for the Bot panel ("press Cmd+Shift+I"), beside ⌘\\: one row in the sheet.
    {
      id: "navigation.toggle-details-grok",
      title: "Toggle details pane",
      group: "Navigation",
      shortcut: "mod+shift+i",
      palette: false,
      when: ({ selection }) => selection.kind === "bot",
      run: ({ shell }) => shell.toggleDetails(),
    },
    // Out of a text field only: leaving the chat from its composer would drop the draft's place.
    { id: "navigation.back", title: "Back", group: "Navigation", shortcut: "mod+[", whileTyping: false, keywords: ["history", "previous page"], run: () => window.history.back() },
    { id: "navigation.forward", title: "Forward", group: "Navigation", shortcut: "mod+]", whileTyping: false, keywords: ["history", "next page"], run: () => window.history.forward() },
    {
      id: "navigation.focus-composer",
      title: "Focus the message box",
      group: "Navigation",
      shortcut: "mod+i",
      keywords: ["composer", "type", "write", "input"],
      when: () => composerField() !== null,
      run: () => composerField()?.focus(),
    },
    {
      id: "navigation.check-updates",
      title: "Check for updates",
      group: "Actions",
      rest: 50,
      icon: <RefreshCwIcon />,
      keywords: ["update", "upgrade", "version", "new build"],
      run: ({ navigate }) => checkForUpdates(navigate),
    },
  ],
});
