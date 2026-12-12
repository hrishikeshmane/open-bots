/**
 * A group chat's panel, in the Bot panel's shape (features/details/BotPanel.tsx): the members' faces
 * and the name, then Members as one quiet card (face, name, Lead), the last row "{Room} settings ›"
 * (./RoomSettingsPage), and the safety foot ("Asks first · No apps": a seat has no apps and asks
 * before it acts).
 */
import { chatSafetyLine } from "@open-bots/bot-kit/chat";
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { useNavigate } from "@tanstack/react-router";
import { Settings2Icon, ShieldCheckIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import type { DetailsSectionProps } from "../../app/registry/types";
import { useShell } from "../../app/shell/ShellContext";
import { botName, useBotDirectory } from "../../lib/bots";
import { useRoom, useRooms, type RoomView } from "../../lib/rooms";
import { identityOf, type ChatIdentity } from "../chat/useBot";
import { PanelGroup, PanelRow } from "../details/ui";
import { RoomFaces, type RoomFace } from "./RoomFaces";
import { roomRowView } from "./roomRow";

/** A room's seats run supervised with no apps (roomSeats.mjs) and the launcher never answers their cards (rulesAnswerer.mjs): "Asks every time · No apps". */
const ROOM_SAFETY = chatSafetyLine({ runtimeMode: "approval-required", bot: true, level: "ask", access: { state: "none", compact: "No apps", line: "No apps" } });

/** Each member's face and name: its Bot's bot.json (the directory), else the room's name for it. */
export function useMemberIdentities(room: RoomView | null): ReadonlyMap<string, ChatIdentity> {
  const directory = useBotDirectory();
  return useMemo(() => {
    const out = new Map<string, ChatIdentity>();
    for (const member of room?.members ?? []) {
      const spec = directory.records.find((record) => record.slug === member.slug)?.spec ?? null;
      out.set(member.slug, spec ? identityOf(spec) : { name: member.name, shape: null, color: null, description: null });
    }
    return out;
  }, [room, directory.records]);
}

/** The faces a cluster shows (RoomFaces), in the room's order. */
export const roomFaces = (room: RoomView, identities: ReadonlyMap<string, ChatIdentity>): ReadonlyArray<RoomFace> =>
  room.members.map((member) => ({ slug: member.slug, color: identities.get(member.slug)?.color ?? null, shape: identities.get(member.slug)?.shape ?? null }));

/** The room as last read: its page's read, else the list's, so the panel and the header never wait for the page. */
export function useShownRoom(slug: string): { readonly room: RoomView | null; readonly status: ReturnType<typeof useRoom>["status"] } {
  const page = useRoom(slug);
  const listed = useRooms().rooms.find((room) => room.slug === slug) ?? null;
  return { room: page.room ?? listed, status: page.status };
}

/** `control`: what a row ends with (Room settings' Remove), after the Lead mark. */
export function MemberRows(props: { readonly room: RoomView; readonly identities: ReadonlyMap<string, ChatIdentity>; readonly className: string; readonly control?: ((member: RoomView["members"][number], name: string) => ReactNode) | undefined }) {
  return props.room.members.map((member) => {
    const face = props.identities.get(member.slug);
    return (
      <div className={props.className} data-slug={member.slug} data-testid="room-member-row" key={member.slug}>
        <BotAvatar color={face?.color ?? null} shape={face?.shape ?? null} size={20} />
        <span className="min-w-0 flex-1 truncate text-[15px] text-foreground" dir="auto">
          {face?.name || member.name}
        </span>
        {member.role === "lead" ? <span className="shrink-0 text-[13px] text-muted-foreground">Lead</span> : null}
        {props.control?.(member, face?.name || member.name)}
      </div>
    );
  });
}

/** The room's panel (one section: its hero, Members, settings, the safety foot). */
export function RoomPanelSection(props: DetailsSectionProps) {
  const slug = props.selection.kind === "room" ? props.selection.slug : "";
  const { room } = useShownRoom(slug);
  const identities = useMemberIdentities(room);
  const directory = useBotDirectory();
  // A sheet (tablet, phone) is itself the dark surface: its cards go one step lighter (the Bot panel's rule).
  const sheet = useShell().mode !== "desktop";
  if (room === null) return null;
  const nameOf = (member: string) => botName(directory.records.find((record) => record.slug === member) ?? null, member);
  const badge = roomRowView(room, nameOf, null).badge;
  return (
    <div className={cn("flex flex-col gap-6 px-1 pb-4 [--panel-bg:var(--canvas)]", sheet && "[--panel-bg:var(--surface)] dark:[--panel-card:var(--control)]")} data-testid="room-panel">
      <div className="flex flex-col items-center gap-3 px-3 pt-5 text-center" data-testid="room-panel-hero">
        <RoomFaces badge={badge} faces={roomFaces(room, identities)} size={72} />
        <div className="grid max-w-[calc(100%-4rem)] gap-1">
          <h2 className="text-[18px] leading-tight font-medium text-balance break-words text-strong">{room.name}</h2>
          {room.purpose ? <p className="text-[13.5px] text-pretty text-muted-foreground">{room.purpose}</p> : null}
        </div>
      </div>
      <PanelGroup label="Members" testId="room-members">
        <MemberRows className="flex min-h-9 items-center gap-3 px-3.5 py-1.5 max-md:min-h-11" identities={identities} room={room} />
      </PanelGroup>
      <div className="grid gap-1.5">
        <div className="overflow-hidden rounded-[16px] bg-[var(--panel-card,var(--bot-bubble))] [--panel-row-hover:color-mix(in_srgb,var(--foreground)_6%,transparent)] [--panel-row-press:color-mix(in_srgb,var(--foreground)_10%,transparent)]">
          <RoomSettingsRow name={room.name} slug={room.slug} />
        </div>
        <p className="flex min-h-7 items-center gap-1.5 px-3 text-xs text-faint" data-asks-first="" data-testid="details-safety" title={ROOM_SAFETY.description}>
          <ShieldCheckIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {ROOM_SAFETY.label}
        </p>
      </div>
    </div>
  );
}

function RoomSettingsRow(props: { readonly slug: string; readonly name: string }) {
  const navigate = useNavigate();
  return <PanelRow data-testid="room-panel-settings" heading={`${props.name} settings`} icon={<Settings2Icon />} onClick={() => void navigate({ to: "/rooms/$slug/settings", params: { slug: props.slug } })} />;
}

