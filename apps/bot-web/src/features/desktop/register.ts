import { defineFeature } from "../../app/registry/types";
import { desktop, followPalette } from "../../lib/desktop";
import { DesktopOverlay } from "./DesktopOverlay";
import "./desktop.css";
import { botPath } from "../../app/shell/selection";

/**
 * Inside the OpenBots desktop app (apps/desktop; nothing in a browser): the bridge overlay in the
 * main window, Pop out chat in the palette, and the classes its title bar styles key on.
 */
if (desktop !== null && typeof document !== "undefined") {
  document.documentElement.classList.add("openbots-desktop", `openbots-desktop-${desktop.platform}`);
  // The window's own background follows the page's palette (SP4): no OS-coloured flash on resize.
  followPalette(desktop);
}

export default defineFeature({
  id: "desktop",
  overlays: desktop?.role === "main" ? [{ id: "desktop.bridge", component: DesktopOverlay }] : [],
  commands:
    desktop === null
      ? []
      : [
          {
            id: "desktop.pop-out",
            title: "Pop out chat",
            group: "Bots",
            keywords: ["window", "separate", "detach"],
            when: ({ selection }) => selection.kind === "bot" && desktop?.role === "main",
            run: ({ selection }) => {
              if (selection.kind === "bot") desktop?.popOut(botPath(selection.slug));
            },
          },
        ],
});
