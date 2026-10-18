import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { ThreadPage } from "./ThreadPage";
import { ThreadsSidebarSection } from "./ThreadsSidebarSection";

// A raw chat has no Bot panel (simplify-v04 change 1): its provider instance, runtime and id were
// plumbing; the chat's own header says how it asks.
export default defineFeature({
  id: "threads",
  routes: ({ shell }) => [
    createRoute({ getParentRoute: () => shell, path: "/threads/$environmentId/$threadId", component: ThreadPage }),
  ],
  sidebar: [{ id: "threads.projects", order: 500, slot: "main", component: ThreadsSidebarSection }],
});
