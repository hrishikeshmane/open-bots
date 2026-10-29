/**
 * A room's panel and its settings (shell design §5 "Rooms"): no screen; Members (face, name, Lead),
 * then the safety foot ("Asks first · No apps": a seat has no apps and asks before it acts). Rooms
 * have no routines of their own yet (docs/hld/handoffs-rooms.md, out of phase 1), so nothing stands
 * in for them. The panel's gear opens "{Room} settings", a route modal over the room
 * (`/rooms/$slug/settings`): Members with the room's day budget. The room's menu keeps Budget, Stop
 * and Delete.
 */
import { chatSafetyLine } from "@open-bots/bot-kit/chat";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { useParams } from "@tanstack/react-router";
import { ShieldCheckIcon, UsersIcon } from "lucide-react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { ModalPage } from "../../app/shell/ModalPage";
import { useBotDirectory } from "../../lib/bots";
import { shortTokens, useRoom, type RoomView } from "../../lib/rooms";
import { identityOf } from "../chat/useBot";
import { PaneNote, PaneSection } from "../details/ui";

/** A room's seats run supervised with no apps (roomSeats.mjs): its line is "Asks first · No apps". */
const ROOM_SAFETY = chatSafetyLine({ runtimeMode: "approval-required", bot: true, access: { state: "none", compact: "No apps", line: "No apps" } });

function Members(props: { readonly room: RoomView; readonly variant?: "panel" }) {
  const directory = useBotDirectory();
  return (
    <PaneSection data-testid="room-members" hideTitle={props.variant === "panel"} title="Members" variant={props.variant === "panel" ? "plain" : "grouped"}>
      {/* The panel's heading is a quiet label, as its Routines'. */}
      {props.variant === "panel" ? <h2 className="flex h-7 items-center px-3 text-xs font-medium text-muted-foreground sm:px-4">Members</h2> : null}
      <ul className="grid">
        {props.room.members.map((member) => {
          const spec = directory.records.find((record) => record.slug === member.slug)?.spec ?? null;
          const face = spec ? identityOf(spec) : null;
          return (
            <li className="flex h-9 items-center gap-2.5 px-3 text-sm sm:px-4 max-md:h-11" data-testid="room-member-row" key={member.slug}>
              <BotAvatar color={face?.color ?? null} shape={face?.shape ?? null} size={20} />
              <span className="min-w-0 flex-1 truncate text-foreground">{face?.name ?? member.name}</span>
              {member.role === "lead" ? <span className="shrink-0 text-xs text-muted-foreground">Lead</span> : null}
            </li>
          );
        })}
      </ul>
    </PaneSection>
  );
}

export function RoomMembersSection(props: DetailsSectionProps) {
  const slug = props.selection.kind === "room" ? props.selection.slug : "";
  const page = useRoom(slug);
  if (page.room === null) return null;
  return <Members room={page.room} variant="panel" />;
}

export function RoomSafetySection(props: DetailsSectionProps) {
  if (props.selection.kind !== "room") return null;
  return (
    <p className="mx-2 flex min-h-7 items-center gap-1.5 px-1 text-xs text-faint sm:mx-3" data-asks-first="" data-testid="details-safety" title={ROOM_SAFETY.description}>
      <ShieldCheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
      {ROOM_SAFETY.label}
    </p>
  );
}

/** `/rooms/$slug/settings`: "{Room} settings", a route modal over the room. */
export function RoomSettingsPage() {
  const { slug } = useParams({ strict: false }) as { slug: string };
  const page = useRoom(slug);
  const room = page.room;
  const nav = (
    <div className="grid gap-0.5">
      <span aria-current="page" className="flex h-8 items-center gap-2.5 rounded-lg bg-row-active px-2.5 text-sm font-medium text-strong shadow-row">
        <UsersIcon className="size-4 shrink-0" /> Members
      </span>
    </div>
  );
  return (
    <ModalPage chips={null} container={{ "data-testid": "room-settings" }} label={`${room?.name ?? "Room"} settings`} nav={nav} section="Members">
      {room === null ? (
        <PaneNote>{page.status === "loading" ? "Loading…" : "There's no room here. It may have been deleted."}</PaneNote>
      ) : (
        <>
          <Members room={room} />
          <PaneSection title="Budget">
            <PaneNote data-testid="room-settings-budget">
              {shortTokens(room.budget.spent)} of {shortTokens(room.budget.limit)} today. Change it from the room's menu.
            </PaneNote>
          </PaneSection>
        </>
      )}
    </ModalPage>
  );
}
