/**
 * Rooms, phase 1 (docs/hld/handoffs-rooms.md "Rooms phase 1 (v0.5)"): the sidebar's rooms (after the
 * Bots, only once one exists), `/rooms/new`, and the palette's New room and Stop room. The room
 * itself (`/rooms/:slug`) is the chat core's (features/chat/RoomChatPage.tsx): one feed, the
 * chat's own parts. Making and deleting rooms stays on the computer.
 */
import { createRoute, lazyRouteComponent } from "@tanstack/react-router";

import { defineFeature, type CommandContext } from "../../app/registry/types";
import { isPhoneCredential } from "../../connection/control";
import { stopRoom } from "../../lib/rooms";
import { RoomsSection } from "./RoomsSection";

const inRoom = ({ selection }: CommandContext) => selection.kind === "room";

export default defineFeature({
  id: "rooms",
  routes: ({ shell }) => [createRoute({ getParentRoute: () => shell, path: "/rooms/new", component: lazyRouteComponent(() => import("./NewRoomPage"), "NewRoomPage") })],
  sidebar: [{ id: "rooms.list", order: 110, slot: "main", component: RoomsSection }],
  commands: [
    {
      id: "rooms.new",
      title: "New room…",
      group: "Bots",
      keywords: ["group chat", "team", "together"],
      when: () => !isPhoneCredential(),
      run: ({ navigate }) => navigate("/rooms/new"),
    },
    {
      id: "rooms.stop",
      title: "Stop this room",
      group: "Actions",
      keywords: ["interrupt", "halt", "pause"],
      when: inRoom,
      run: ({ selection }) => {
        if (selection.kind === "room") void stopRoom(selection.slug);
      },
    },
  ],
});
