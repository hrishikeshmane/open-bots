import { lazy } from "react";

import type { MainHost } from "../../app/registry/types";

/**
 * The chat pages, hosted by the shell (registry `mainHosts`) so a chat stays mounted under the
 * Settings modal; the routes in register.ts keep their paths and params and render nothing. The
 * shell wraps them in Suspense and an error boundary, as the Outlet did.
 */
export const loadBotChatPage = () => import("./BotChatPage");
export const loadRoomChatPage = () => import("./RoomChatPage");

const BotChatPage = lazy(() => loadBotChatPage().then((module) => ({ default: module.BotChatPage })));
const BotSideChatPage = lazy(() => loadBotChatPage().then((module) => ({ default: module.BotSideChatPage })));
const RoomChatPage = lazy(() => loadRoomChatPage().then((module) => ({ default: module.RoomChatPage })));
const ThreadChatPage = lazy(() => loadBotChatPage().then((module) => ({ default: module.ThreadChatPage })));

export const CHAT_HOSTS: ReadonlyArray<MainHost> = [
  { path: "/bots/$slug", component: ({ params }) => <BotChatPage slug={params.slug ?? ""} /> },
  { path: "/bots/$slug/chats/$threadId", component: ({ params }) => <BotSideChatPage slug={params.slug ?? ""} threadId={params.threadId ?? ""} /> },
  // A room (rooms phase 1): one feed of its members, the chat's own parts (RoomChatPage).
  { path: "/rooms/$slug", component: ({ params }) => <RoomChatPage slug={params.slug ?? ""} /> },
];

/** `/threads/:environmentId/:threadId` (the threads feature's route): any server chat in the same view. */
export const THREAD_HOST: MainHost = {
  path: "/threads/$environmentId/$threadId",
  component: ({ params }) => <ThreadChatPage environmentId={params.environmentId ?? ""} threadId={params.threadId ?? ""} />,
};
