/**
 * A group chat's sidebar row as a person reads it (grok-visual-gap §10): its faces with one corner
 * badge for the state (a card waits on you, or a member works), the name, one line, and the time
 * only in the tooltip, as a Bot's row. Pure.
 */
import type { RoomView } from "../../lib/rooms";

export type RoomBadge = "needs-you" | "working";

export interface RoomRowView {
  readonly line: string;
  readonly badge: RoomBadge | null;
  /** The row's accessible name: the room, then its line ("Launch crew, Needs you"). */
  readonly label: string;
  readonly tooltip: string;
}

export function roomRowView(room: Pick<RoomView, "name" | "members" | "working" | "state" | "pausedReason" | "problem">, nameOf: (slug: string) => string, time: string | null): RoomRowView {
  const badge: RoomBadge | null = room.problem !== null || room.working === null ? null : room.working.needsYou ? "needs-you" : "working";
  const line =
    room.problem !== null
      ? "Can't be read right now"
      : room.working
        ? room.working.needsYou
          ? "Needs you"
          : `${nameOf(room.working.slug)} is working`
        : room.state === "paused"
          ? room.pausedReason === "budget"
            ? "Paused for today"
            : room.pausedReason === "members"
              ? "Needs another Bot"
              : room.pausedReason === "stopped"
                ? "Stopped"
                : "Paused"
          : room.members.map((member) => nameOf(member.slug)).join(", ");
  return { line, badge, label: `${room.name}, ${line}`, tooltip: [room.name, line, time].filter(Boolean).join(" · ") };
}
