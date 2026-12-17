import { createRoute, lazyRouteComponent } from "@tanstack/react-router";

import { defineFeature } from "../../app/registry/types";
import { hostedPage } from "../../app/shell/mainHost";
import { BOT_CHAT_PARAMS, BOT_PARAMS, ROOM_PARAMS } from "../../app/shell/selection";
import { withOpenPanel } from "../details/lazyPanel";
import { chatFindAvailable, requestChatFind } from "./find/intent";
import { CHAT_HOSTS, loadBotChatPage, loadRoomChatPage } from "./hosts";

/**
 * The chat core (PLAN 0.5): a Bot's home chat at `/bots/:slug`, its side chats at
 * `/bots/:slug/chats/:threadId` (docs/hld/side-chats.md), and a room at `/rooms/:slug`. The thread route
 * (`/threads/:env/:thread`, owned by the threads feature) renders the same ChatView.
 * ⌘. (Stop) and Enter / Shift+Enter are handled inside the chat (reserved in AGENTS.md); ⌘F opens
 * the chat's find bar while a chat is on screen (else the browser's own find runs).
 * The chat (markdown pipeline, highlighter) loads as its own chunk; the shell renders the pages
 * (`mainHosts`, ./hosts.tsx), so a chat stays mounted under the Settings modal. Dev builds also get
 * `/dev/chat-cases`: real-provider-only shapes rendered through the real feed, for QA; `/dev/chat-look`:
 * two Bots' 1:1 chats in their colours, for comparing the chat's look.
 */
export default defineFeature({
  id: "chat",
  commands: [
    {
      id: "chat.find",
      title: "Find in chat",
      group: "Actions",
      keywords: ["search", "messages", "find in page"],
      shortcut: "mod+f",
      when: () => chatFindAvailable(),
      run: () => requestChatFind(),
    },
  ],
  routes: ({ shell }) => [
    createRoute({ getParentRoute: () => shell, path: "/bots/$slug", params: BOT_PARAMS, component: hostedPage(withOpenPanel(loadBotChatPage)) }),
    createRoute({ getParentRoute: () => shell, path: "/bots/$slug/chats/$threadId", params: BOT_CHAT_PARAMS, component: hostedPage(withOpenPanel(loadBotChatPage)) }),
    createRoute({ getParentRoute: () => shell, path: "/rooms/$slug", params: ROOM_PARAMS, component: hostedPage(loadRoomChatPage) }),
    ...(import.meta.env.DEV
      ? [
          createRoute({ getParentRoute: () => shell, path: "/dev/chat-cases", component: lazyRouteComponent(() => import("./dev/ChatCasesPage"), "ChatCasesPage") }),
          createRoute({ getParentRoute: () => shell, path: "/dev/chat-look", component: lazyRouteComponent(() => import("./dev/ChatLookPage"), "ChatLookPage") }),
        ]
      : []),
  ],
  mainHosts: CHAT_HOSTS,
});
