/**
 * The group chats in the sidebar (rooms phase 1, R10; shell design §2): rows like the Bots' (the
 * members' faces as a cluster with the room's badge, the name, who works or what happened last,
 * the time in the tooltip), after the Bots under their own "Group chats" heading on the desktop, and only
 * once a room exists: nothing at rest. A member is named as its row names it, never by its id.
 */
import { rowTime } from "@open-bots/bot-kit/roster";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { SidebarGroup } from "@open-bots/bot-ui/components/sidebar";

import { SidebarSectionHeading } from "../../app/shell/SidebarSectionHeading";
import { useShell } from "../../app/shell/ShellContext";
import { useBotDirectory, type BotRecord } from "../../lib/bots";
import { botName } from "../../lib/bots/knownNames";
import { useRooms, useRoomsLive, type RoomView } from "../../lib/rooms";
import { RAIL_ITEM, railItemTone } from "../roster/RailRow";
import { ROW_ACTIVE, ROW_GAP, ROW_GRID, ROW_IDLE, ROW_LINE, ROW_NAME } from "../roster/RowBody";
import { useSidebarQuery } from "../search/sidebarSearchState";
import { roomPath } from "../../app/shell/selection";
import { RoomFaces, type RoomFace } from "./RoomFaces";
import { roomRowView } from "./roomRow";

/**
 * How a room's row names and draws it: each member as its own row names it (bot-load `botName`; a
 * Bot this browser never saw named takes the room's own record of its name, never its folder's id),
 * its members' faces, and its time. The sidebar's rows and its search results share it.
 */
export function roomLook(rooms: ReadonlyArray<RoomView>, records: ReadonlyArray<BotRecord>, now: number) {
  const specOf = (slug: string) => records.find((record) => record.slug === slug)?.spec ?? null;
  const memberNames = new Map(rooms.flatMap((room) => room.members.map((member) => [member.slug, member.name] as const)));
  const nameOf = (slug: string) => {
    const record = records.find((candidate) => candidate.slug === slug) ?? null;
    const name = botName(record, slug);
    return record?.spec || name !== slug ? name : memberNames.get(slug) || "A Bot";
  };
  const facesOf = (room: RoomView): ReadonlyArray<RoomFace> =>
    room.members.map((member) => {
      const spec = specOf(member.slug);
      return { slug: member.slug, color: spec?.avatar.color ?? null, shape: spec?.avatar.shape ?? null };
    });
  const timeOf = (room: RoomView) => {
    const updated = room.updatedAt ? Date.parse(room.updatedAt) : Number.NaN;
    return Number.isFinite(updated) ? rowTime(updated, now) : null;
  };
  return { nameOf, facesOf, timeOf };
}

export function RoomsSection() {
  const { rooms } = useRooms();
  const directory = useBotDirectory();
  // Each row keeps up with its members' seats, as a chat does (T3's live shell).
  useRoomsLive(directory.environmentId, rooms);
  // The page the shell shows (the room behind a Settings modal keeps its row lit).
  const path = useShell().pathname;
  // The phone home's rows are the Bots' phone rows (46 px faces, 16 px names), not the sidebar's.
  const phone = useShell().mode === "phone";
  // The sidebar's search results take the list's place while a query is typed.
  const searching = useSidebarQuery() !== "";
  const rail = useShell().sidebarForm === "rail";
  // The rooms sit under the Bots: they wait for the Bots' first full list, so the two land in one
  // commit and a room row never drops 230px when the Bots arrive above it (motion review F3).
  const [botsListed, setBotsListed] = useState(directory.status === "ready" || directory.status === "error");
  if (!botsListed && (directory.status === "ready" || directory.status === "error")) setBotsListed(true);
  if (!botsListed || rooms.length === 0 || (searching && !phone && !rail)) return null;
  const { nameOf, facesOf, timeOf } = roomLook(rooms, directory.records, Date.now());
  if (rail) {
    // The rail (shell design §4): each room as its stacked faces, a treeitem of the sidebar's tree.
    return (
      <div className="flex flex-col items-center gap-1" data-testid="rooms-section">
        {rooms.map((room) => {
          const active = path === roomPath(room.slug);
          const view = roomRowView(room, nameOf, timeOf(room));
          return (
            <Tooltip key={room.slug}>
              <TooltipTrigger
                render={
                  <Link
                    aria-current={active ? "page" : undefined}
                    aria-label={view.label}
                    className={cn(RAIL_ITEM, railItemTone(active))}
                    data-sidebar-row={`room:${room.slug}`}
                    data-slug={room.slug}
                    data-testid="room-row"
                    params={{ slug: room.slug }}
                    role="treeitem"
                    to="/rooms/$slug"
                  />
                }
              >
                <RoomFaces badge={view.badge} faces={facesOf(room)} size={36} />
              </TooltipTrigger>
              <TooltipPopup className="max-w-64" side="right" sideOffset={6}>
                <span className="grid min-w-0">
                  <span className="font-medium" dir="auto">
                    {room.name}
                  </span>
                  <span className="truncate opacity-80" data-one-line="" dir="auto">
                    {view.line}
                  </span>
                </span>
              </TooltipPopup>
            </Tooltip>
          );
        })}
      </div>
    );
  }
  return (
    // On a phone the Bots' list sits at -mx-2 (PhoneHome): the same here, so names line up (QA v0.5: 8 px in).
    // On the desktop the rooms follow the Bots at the rows' own pitch (one 4px gap, Grok's 58px).
    <SidebarGroup className={cn("p-0", phone ? "-mx-2 w-auto" : ROW_GAP)} data-testid="rooms-section">
      {phone ? null : <SidebarSectionHeading>Group chats</SidebarSectionHeading>}
      {rooms.map((room) => {
        const active = path === roomPath(room.slug);
        const view = roomRowView(room, nameOf, timeOf(room));
        // A card waiting reads like an unread Bot row: full colour; the badge says what.
        const loud = view.badge === "needs-you";
        return (
          <Link
            aria-current={active ? "page" : undefined}
            aria-label={view.label}
            className={cn(
              phone
                ? "grid w-full touch-manipulation grid-cols-[48px_minmax(0,1fr)] items-center gap-3.5 px-5 py-2.5 text-start select-none [-webkit-touch-callout:none] active:bg-row-hover focus-visible:bg-row-hover focus-visible:outline-none"
                : // A Bot row's grid and face size (RowBody), so a room's name lines up with the Bots' (review R3).
                  cn(ROW_GRID, "group/row outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", active ? ROW_ACTIVE : ROW_IDLE),
            )}
            data-slug={room.slug}
            data-testid="room-row"
            key={room.slug}
            params={{ slug: room.slug }}
            title={view.tooltip}
            to="/rooms/$slug"
          >
            <RoomFaces badge={view.badge} className={phone ? "mx-px" : undefined} faces={facesOf(room)} size={phone ? 46 : 36} />
            <span className="min-w-0">
              <span className={cn("block min-w-0 truncate text-left text-strong", phone ? "text-16 leading-normal font-semibold" : cn(ROW_NAME, "font-medium"))} dir="auto">
                {room.name}
              </span>
              <span
                className={cn("block min-w-0 truncate text-left", loud ? "text-foreground" : "text-muted-foreground", phone ? "mt-px min-h-[1.5em] text-14.5 leading-normal" : cn("min-h-[18px]", ROW_LINE))}
                data-launcher-fed=""
                data-one-line=""
                data-status={view.badge ?? undefined}
                data-testid="room-row-status"
                dir="auto"
              >
                {view.line}
              </span>
            </span>
          </Link>
        );
      })}
    </SidebarGroup>
  );
}
