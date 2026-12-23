/**
 * A group chat's faces in one square (Grok's cluster, grok-visual-gap §10): three members as a
 * triangle (one at the top centre, two at the bottom), two on the diagonal, one centred, and the
 * room's one corner badge where a Bot's row has its own.
 */
import { BotAvatar } from "@open-bots/bot-ui/chat/BotAvatar";
import { cn } from "@open-bots/bot-ui/lib/utils";

import { BADGE, useDotMotion } from "../roster/parts";
import type { RoomBadge } from "./roomRow";

export interface RoomFace {
  readonly slug: string;
  readonly color: string | null;
  readonly shape: string | null;
}

/** Where each face sits, by how many show. */
const SPOTS: Readonly<Record<1 | 2 | 3, ReadonlyArray<string>>> = {
  1: ["inset-0 m-auto"],
  2: ["start-0 top-0", "end-0 bottom-0"],
  3: ["start-1/2 top-0 -translate-x-1/2 rtl:translate-x-1/2", "start-0 bottom-0", "end-0 bottom-0"],
};

export function RoomFaces(props: { readonly faces: ReadonlyArray<RoomFace>; readonly size: number; readonly badge?: RoomBadge | null; readonly className?: string | undefined }) {
  const shown = props.faces.slice(0, 3);
  const count = Math.max(1, shown.length) as 1 | 2 | 3;
  // 20 of 36 for three (they overlap a little), 23 of 36 for two.
  const face = Math.round(props.size * (count === 3 ? 0.56 : count === 2 ? 0.64 : 0.78));
  const tone = props.badge ? BADGE[props.badge] : null;
  const badgeMotion = useDotMotion(tone);
  return (
    <span className={cn("relative block shrink-0", props.className)} data-faces={shown.length} data-testid="room-faces" style={{ width: props.size, height: props.size }}>
      {shown.map((member, index) => (
        <span className={cn("absolute block", SPOTS[count][index])} key={member.slug} style={{ width: face, height: face }}>
          <BotAvatar color={member.color} shape={member.shape} size={face} />
        </span>
      ))}
      {props.badge === undefined ? null : (
        <span
          aria-hidden="true"
          className={cn("absolute end-0 bottom-0 block size-2.5 rounded-full shadow-[0_0_0_1.5px_var(--row-surface,var(--canvas))]", badgeMotion)}
          data-badge={props.badge ?? undefined}
          data-launcher-fed=""
        />
      )}
    </span>
  );
}
