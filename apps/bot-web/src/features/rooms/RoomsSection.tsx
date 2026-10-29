/**
 * The rooms in the sidebar (rooms phase 1, R10): rows like the Bots' (stacked faces, the name, who
 * works or what happened last), after the Bots, and only once a room exists: nothing at rest.
 */
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";

import { useShell } from "../../app/shell/ShellContext";
import { useBotDirectory } from "../../lib/bots";
import { useRooms, useRoomsLive, type RoomView } from "../../lib/rooms";
import { BADGE, WORD_TONE } from "../roster/parts";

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
  if (rooms.length === 0) return null;
  const specOf = (slug: string) => directory.records.find((record) => record.slug === slug)?.spec ?? null;
  const nameOf = (slug: string) => specOf(slug)?.name ?? slug;
  return (
    // On a phone the Bots' list sits at -mx-2 (PhoneHome): the same here, so names line up (QA v0.5: 8 px in).
    <div className={cn("flex flex-col gap-px", phone ? "-mx-2" : "px-2 pt-1")} data-testid="rooms-section">
      {rooms.map((room) => {
        const active = path === `/rooms/${room.slug}`;
        // "Needs you" in the amber a Bot's row uses for it (v0.5 QA: it was grey).
        const needsYou = room.problem === null && room.working?.needsYou === true;
        return (
          <Link
            aria-current={active ? "page" : undefined}
            className={cn(
              phone
                ? "grid w-full touch-manipulation grid-cols-[48px_minmax(0,1fr)] items-center gap-3.5 px-5 py-2.5 text-start active:bg-row-hover focus-visible:bg-row-hover focus-visible:outline-none"
                : cn("grid w-full grid-cols-[26px_minmax(0,1fr)] items-center gap-2.5 rounded-[10px] px-2.5 py-[7px] text-start outline-none focus-visible:ring-2 focus-visible:ring-ring", active ? "bg-row-active shadow-row" : "hover:bg-row-hover"),
            )}
            data-slug={room.slug}
            data-testid="room-row"
            key={room.slug}
            params={{ slug: room.slug }}
            to="/rooms/$slug"
          >
            <span className={cn("relative", phone ? "size-[46px]" : "size-[26px]")} data-needs-you={needsYou || undefined}>
              {room.members.slice(0, 2).map((member, index) => {
                const spec = specOf(member.slug);
                return (
                  <span className={cn("absolute", index === 0 ? "start-0 top-0" : "end-0 bottom-0")} key={member.slug}>
                    <BotAvatar color={spec?.avatar.color ?? null} shape={spec?.avatar.shape ?? null} size={phone ? 30 : 17} />
                  </span>
                );
              })}
              {/* A phone row badges its faces as a Bot's does (RosterAvatar's list badge). */}
              {phone && needsYou ? <span aria-hidden="true" className={cn("absolute -end-px -bottom-px block size-3 rounded-full shadow-[0_0_0_2.5px_var(--canvas)]", BADGE["needs-you"])} data-badge="needs-you" /> : null}
            </span>
            <span className="min-w-0">
              <span className={cn("block min-w-0 truncate leading-normal text-strong", phone ? "text-[16px] font-semibold" : "text-[13.5px] font-medium")} dir="auto">
                {room.name}
              </span>
              <span className={cn("block min-h-[1.5em] min-w-0 truncate leading-normal", needsYou ? WORD_TONE["needs-you"] : "text-muted-foreground", phone ? "mt-px text-[14.5px]" : "text-[12.5px]")} data-status={needsYou ? "needs-you" : undefined} data-testid="room-row-status" dir="auto">
                {statusLine(room, nameOf)}
              </span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}
