import { createRoute } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { hostedPage } from "../../app/shell/mainHost";
import { loadBotChatPage, THREAD_HOST } from "../chat/hosts";
import { ThreadsSidebarSection } from "./ThreadsSidebarSection";

// A raw chat has no Bot panel (simplify-v04 change 1): its provider instance, runtime and id were
// plumbing; the chat's own header says how it asks. The chat core's view renders it (the shell
// hosts it, so it stays mounted under the Settings modal).
export default defineFeature({
  id: "threads",
  routes: ({ shell }) => [
    createRoute({ getParentRoute: () => shell, path: "/threads/$environmentId/$threadId", component: hostedPage(loadBotChatPage) }),
  ],
  sidebar: [{ id: "threads.projects", order: 500, slot: "main", component: ThreadsSidebarSection }],
  mainHosts: [THREAD_HOST],
});
