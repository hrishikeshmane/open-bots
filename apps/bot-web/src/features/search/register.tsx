import { createRoute, lazyRouteComponent } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { useMessageCommands, useMessageStatus } from "./paletteMessages";
import { PhoneSearchEntry } from "./PhoneSearchEntry";

/**
 * Search (roadmap item 5, research 18): ⌘K's Messages group over T3's cross-chat message search
 * (the adapter's `t3.search`), `/bots/search` for phones and longer lists, the phone home's
 * search field, and results that open their chat on the message (the chat's ⌘F find bar,
 * features/chat/find).
 */
export default defineFeature({
  id: "search",
  routes: ({ shell }) => [
    createRoute({
      getParentRoute: () => shell,
      path: "/bots/search",
      validateSearch: (search: Record<string, unknown>): { q?: string } => (typeof search.q === "string" && search.q !== "" ? { q: search.q } : {}),
      component: lazyRouteComponent(() => import("./SearchPage"), "SearchPage"),
    }),
  ],
  sidebar: [{ id: "search.phone-entry", order: 100, slot: "top", component: PhoneSearchEntry }],
  commands: [
    {
      id: "search.page",
      title: "Search messages…",
      group: "Navigation",
      keywords: ["find", "messages", "chats", "history"],
      run: ({ navigate }) => navigate("/bots/search"),
    },
  ],
  paletteSources: [{ id: "search.messages", group: "Messages", matchesQuery: true, useCommands: useMessageCommands, useStatus: useMessageStatus }],
});
