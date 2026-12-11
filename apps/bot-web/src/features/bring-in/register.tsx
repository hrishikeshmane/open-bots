import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { BringInPage } from "./BringInPage";

/** Bring in from Claude Code and Codex (docs/design/import.md): the page, reached from Settings › General and the palette. */
export default defineFeature({
  id: "bring-in",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/bring-in", component: BringInPage })],
  commands: [
    {
      id: "bring-in.open",
      title: "Bring in from Claude Code and Codex…",
      group: "Bots",
      keywords: ["import", "claude code", "codex", "agents", "memory", "instructions", "skills"],
      run: ({ navigate }) => navigate("/bring-in"),
    },
  ],
});
