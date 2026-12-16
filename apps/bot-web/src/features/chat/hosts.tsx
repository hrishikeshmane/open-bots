import type { MainHost } from "../../app/registry/types";
import { chunk } from "./chunk";

/**
 * The chat pages, hosted by the shell (registry `mainHosts`) so a chat stays mounted under the
 * Settings modal; the routes in register.ts keep their paths and params and render nothing. The
 * shell wraps them in Suspense and an error boundary, as the Outlet did. A page whose chunk the
 * router has loaded draws in the shell's own commit (./chunk).
 */
const botChat = chunk(() => import("./BotChatPage"));
const roomChat = chunk(() => import("./RoomChatPage"));
export const loadBotChatPage = botChat.load;
export const loadRoomChatPage = roomChat.load;

const BotChatPage = botChat.page((module) => module.BotChatPage);
const BotSideChatPage = botChat.page((module) => module.BotSideChatPage);
const RoomChatPage = roomChat.page((module) => module.RoomChatPage);
const ThreadChatPage = botChat.page((module) => module.ThreadChatPage);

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
