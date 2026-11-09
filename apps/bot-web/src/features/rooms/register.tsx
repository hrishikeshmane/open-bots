/**
 * Rooms, phase 1 (docs/hld/handoffs-rooms.md "Rooms phase 1 (v0.5)"): the sidebar's rooms (after the
 * Bots, only once one exists), `/rooms/new` (New group chat, a dialog), and the palette's New group
 * chat and Stop this group chat. The room
 * itself (`/rooms/:slug`) is the chat core's (features/chat/RoomChatPage.tsx): one feed, the
 * chat's own parts. Making and deleting rooms stays on the computer.
 */
import { createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { UsersIcon } from "lucide-react";

import { defineFeature, type CommandContext } from "../../app/registry/types";
import { isPhoneCredential } from "../../connection/control";
import { stopRoom } from "../../lib/rooms";
import { RoomMembersSection, RoomSafetySection } from "./RoomPanel";
import { RoomsSection } from "./RoomsSection";

const inRoom = ({ selection }: CommandContext) => selection.kind === "room";

export default defineFeature({
  id: "rooms",
  routes: ({ shell }) => [
    // New group chat: a dialog over the page that opened it (opened cold: over Home).
    createRoute({
      getParentRoute: () => shell,
      path: "/rooms/new",
      component: lazyRouteComponent(() => import("./NewRoomPage"), "NewRoomPage"),
      staticData: { modal: { behind: () => ({ path: "/", params: {} }) } },
    }),
    // "{Room} settings": the panel's gear, a modal over the room (shell design §5).
    createRoute({
      getParentRoute: () => shell,
      path: "/rooms/$slug/settings",
      component: lazyRouteComponent(() => import("./RoomPanel"), "RoomSettingsPage"),
      staticData: { modal: { behind: (params) => ({ path: "/rooms/$slug", params: { slug: params.slug ?? "" } }) } },
    }),
  ],
  // A room's panel: its Members, then the safety foot.
  details: [
    { id: "rooms.members", order: 30, title: "Members", bare: true, when: (selection) => selection.kind === "room", component: RoomMembersSection },
    { id: "rooms.safety", order: 900, title: "Safety", bare: true, when: (selection) => selection.kind === "room", component: RoomSafetySection },
  ],
  sidebar: [{ id: "rooms.list", order: 110, slot: "main", component: RoomsSection }],
  commands: [
    {
      id: "rooms.new",
      title: "New group chat…",
      group: "Actions",
      rest: 20,
      icon: <UsersIcon />,
      keywords: ["room", "team", "together"],
      when: () => !isPhoneCredential(),
      run: ({ navigate }) => navigate("/rooms/new"),
    },
    {
      id: "rooms.stop",
      title: "Stop this group chat",
      group: "Actions",
      keywords: ["interrupt", "halt", "pause"],
      when: inRoom,
      run: ({ selection }) => {
        if (selection.kind === "room") void stopRoom(selection.slug);
      },
    },
  ],
});
