import { createRoute, lazyRouteComponent } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { useMessageCommands, useMessageStatus } from "./paletteMessages";
import { PhoneSearchEntry } from "./PhoneSearchEntry";
import { SidebarSearchField, SidebarSearchResults } from "./SidebarSearch";

/**
 * Search (roadmap item 5, research 18): ⌘K's Messages group over T3's cross-chat message search
 * (the adapter's `t3.search`), `/bots/search` for phones and longer lists, the sidebar's Search
 * field (desktop and tablet: it filters in place, its results in the roster's place while a
 * query is typed; shell design §1), the phone home's search field, and results that open their
 * chat on the message (the chat's ⌘F find bar, features/chat/find).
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
  sidebar: [
    { id: "search.sidebar-field", order: 50, slot: "top", component: SidebarSearchField },
    { id: "search.sidebar-results", order: 90, slot: "main", component: SidebarSearchResults },
  ],
  // The phone home's top row: your avatar | Search | "+" (shell design §8).
  toolbar: [{ id: "search.phone-entry", order: 50, area: "end", component: PhoneSearchEntry }],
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
