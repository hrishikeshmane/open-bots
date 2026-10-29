import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { FolderIcon } from "lucide-react";

import { defineFeature } from "../../app/registry/types";
import { FilesSection } from "./FilesSection";
import { FileViewerOverlay } from "./viewer";

/**
 * Files in and out (roadmap item 3, docs/hld/files.md): `/bots/:slug/files` (the Bot's out/ and
 * inbox/), a Files page in Bot settings, and the viewer every file card opens. The chat's
 * composer uploads (features/chat/Composer) and its cards (features/chat/FileCards) use lib/files.
 */
export default defineFeature({
  id: "files",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/bots/$slug/files", component: lazyRouteComponent(() => import("./FilesPage"), "FilesPage") })],
  // Bot settings › Files (shell design §5: no longer in the panel).
  botSettings: [{ id: "files", order: 70, title: "Files", icon: FolderIcon, component: FilesSection }],
  commands: [
    {
      id: "files.open",
      title: "Open this Bot's files",
      group: "Bots",
      keywords: ["files", "inbox", "out", "downloads", "attachments", "documents"],
      when: (context) => context.selection.kind === "bot",
      run: (context) => context.navigate(`/bots/${context.selection.kind === "bot" ? context.selection.slug : ""}/files`),
    },
  ],
  overlays: [{ id: "files.viewer", component: FileViewerOverlay }],
});
