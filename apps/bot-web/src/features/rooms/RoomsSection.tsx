/**
 * The rooms in the sidebar (rooms phase 1, R10): rows like the Bots' (stacked faces, the name, who
 * works or what happened last), after the Bots, and only once a room exists: nothing at rest.
 */
import { rowTime } from "@open-bots/bot-kit/roster";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";

import { useShell } from "../../app/shell/ShellContext";
import { useBotDirectory } from "../../lib/bots";
import { useRooms, useRoomsLive, type RoomView } from "../../lib/rooms";
import { BADGE, WORD_TONE } from "../roster/parts";
import { RAIL_ITEM, railItemTone } from "../roster/RailRow";
import { ROW_GRID } from "../roster/RowBody";
import { useSidebarQuery } from "../search/sidebarSearch";

function statusLine(room: RoomView, nameOf: (slug: string) => string): string {
  if (room.problem !== null) return "Can't be read right now";
  if (room.working) return room.working.needsYou ? "Needs you" : `${nameOf(room.working.slug)} is working`;
  if (room.state === "paused") return room.pausedReason === "budget" ? "Paused for today" : room.pausedReason === "members" ? "Needs another Bot" : room.pausedReason === "stopped" ? "Stopped" : "Paused";
  return room.members.map((member) => nameOf(member.slug)).join(", ");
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
  if (rooms.length === 0 || (searching && !phone && !rail)) return null;
  const specOf = (slug: string) => directory.records.find((record) => record.slug === slug)?.spec ?? null;
  const nameOf = (slug: string) => specOf(slug)?.name ?? slug;
  const now = Date.now();
  if (rail) {
    // The rail (shell design §4): each room as its stacked faces, a treeitem of the sidebar's tree.
    return (
      <div className="flex flex-col items-center gap-1" data-testid="rooms-section">
        {rooms.map((room) => {
          const active = path === `/rooms/${room.slug}`;
          const needsYou = room.problem === null && room.working?.needsYou === true;
          return (
            <Tooltip key={room.slug}>
              <TooltipTrigger
                render={
                  <Link
                    aria-current={active ? "page" : undefined}
                    aria-label={[room.name, needsYou ? "needs you" : statusLine(room, nameOf)].filter(Boolean).join(", ")}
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
                <span className="relative size-9" data-needs-you={needsYou || undefined}>
                  {room.members.slice(0, 2).map((member, index) => {
                    const spec = specOf(member.slug);
                    return (
                      <span className={cn("absolute", index === 0 ? "start-0 top-0" : "end-0 bottom-0")} key={member.slug}>
                        <BotAvatar color={spec?.avatar.color ?? null} shape={spec?.avatar.shape ?? null} size={23} />
                      </span>
                    );
                  })}
                  {needsYou ? <span aria-hidden="true" className={cn("absolute -end-px -bottom-px block size-3 rounded-full shadow-[0_0_0_2.5px_var(--canvas)]", BADGE["needs-you"])} data-badge="needs-you" /> : null}
                </span>
              </TooltipTrigger>
              <TooltipPopup className="max-w-64" side="right" sideOffset={6}>
                <span className="grid min-w-0">
                  <span className="font-medium" dir="auto">
                    {room.name}
                  </span>
                  <span className="truncate opacity-80" dir="auto">
                    {statusLine(room, nameOf)}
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
    <div className={cn("flex flex-col", phone ? "-mx-2 gap-px" : "mt-0.5 gap-0.5")} data-testid="rooms-section">
      {rooms.map((room) => {
        const active = path === `/rooms/${room.slug}`;
        // "Needs you" in the amber a Bot's row uses for it (v0.5 QA: it was grey).
        const needsYou = room.problem === null && room.working?.needsYou === true;
        const updated = room.updatedAt ? Date.parse(room.updatedAt) : Number.NaN;
        const time = Number.isFinite(updated) ? rowTime(updated, now) : null;
        return (
          <Link
            aria-current={active ? "page" : undefined}
            className={cn(
              phone
                ? "grid w-full touch-manipulation grid-cols-[48px_minmax(0,1fr)] items-center gap-3.5 px-5 py-2.5 text-start active:bg-row-hover focus-visible:bg-row-hover focus-visible:outline-none"
                : // A Bot row's grid and face size (RowBody), so a room's name lines up with the Bots' (review R3).
                  cn(ROW_GRID, "group/row outline-none focus-visible:ring-2 focus-visible:ring-ring", active ? "bg-row-active shadow-row" : "hover:bg-row-hover"),
            )}
            data-slug={room.slug}
            data-testid="room-row"
            key={room.slug}
            params={{ slug: room.slug }}
            to="/rooms/$slug"
          >
            <span className={cn("relative", phone ? "size-[46px]" : "size-9")} data-needs-you={needsYou || undefined} data-testid="room-faces">
              {room.members.slice(0, 2).map((member, index) => {
                const spec = specOf(member.slug);
                return (
                  <span className={cn("absolute", index === 0 ? "start-0 top-0" : "end-0 bottom-0")} key={member.slug}>
                    <BotAvatar color={spec?.avatar.color ?? null} shape={spec?.avatar.shape ?? null} size={phone ? 30 : 23} />
                  </span>
                );
              })}
              {/* A phone row badges its faces as a Bot's does (RosterAvatar's list badge). */}
              {phone && needsYou ? <span aria-hidden="true" className={cn("absolute -end-px -bottom-px block size-3 rounded-full shadow-[0_0_0_2.5px_var(--canvas)]", BADGE["needs-you"])} data-badge="needs-you" /> : null}
            </span>
            <span className="min-w-0">
              <span className={cn("flex min-w-0 items-center gap-1 leading-normal", phone ? "text-[16px]" : "text-[14px]")}>
                <span className={cn("min-w-0 truncate text-strong", phone ? "font-semibold" : "font-medium")} dir="auto">
                  {room.name}
                </span>
                {time ? (
                  <time className={cn("ms-auto shrink-0 ps-2 whitespace-nowrap text-faint tabular-nums", phone ? "text-[13px]" : "text-[12px]")} data-testid="roster-time">
                    {time}
                  </time>
                ) : null}
              </span>
              <span className={cn("block min-h-[1.5em] min-w-0 truncate leading-normal", needsYou ? WORD_TONE["needs-you"] : "text-muted-foreground", phone ? "mt-px text-[14.5px]" : "text-[13px]")} data-status={needsYou ? "needs-you" : undefined} data-testid="room-row-status" dir="auto">
                {statusLine(room, nameOf)}
              </span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}
