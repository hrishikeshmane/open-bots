/**
 * A desktop roster row's content (Grok's row in T3's colours, calm-ui §1.1): the big face with its
 * badge, the name with its star and channel marks, and one line. The roster's rows and the sidebar
 * search's Bot options draw the same body, so a Bot looks the same while the roster is filtered.
 */
import type { RosterRow } from "@open-bots/bot-kit/roster";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { StarIcon } from "lucide-react";

import { SURFACE_NAMES } from "../channels/copy";
import { boundSurfacesOf, useChannels } from "../channels/store";
import { SURFACE_ICONS } from "../channels/surfaceIcon";
import { RosterAvatar } from "./parts";

/** The grid every desktop row lays its body on (px-2, gap-2.5: "Research Analyst" fits beside "10:31 AM" at 264px). */
export const ROW_GRID = "grid w-full grid-cols-[36px_minmax(0,1fr)] items-center gap-2.5 rounded-xl px-2 py-2 text-start";

/**
 * `time`: bot-kit `rowTime` of its last activity ("6:17 PM", "Yesterday", "Tue", "Oct 12"), right
 * on the name line; the row's Pin and More replace it on hover, over a fade of the row's colour. Unread
 * rows read at full colour and weight; read names at 78% (T3's read rows, #24865).
 */
export function RowBody(props: { readonly row: RosterRow; readonly time: string | null }) {
  const { row } = props;
  return (
    <>
      <RosterAvatar badge="list" row={row} size={36} />
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-1 text-[14px] leading-normal">
          <span className={cn("min-w-0 truncate", row.unread ? "font-semibold text-strong" : "font-medium text-strong/78")} data-testid="roster-name" dir="auto">
            {row.name}
          </span>
          <PrimaryStar primary={row.primary} />
          <SurfaceMark slug={row.slug} />
          <time
            className={cn(
              // As wide as the time itself, 4px after the name (the line's gap), so the name keeps the room (review nit).
              "ms-auto shrink-0 text-end text-[12px] whitespace-nowrap tabular-nums",
              row.unread ? "text-strong" : "text-faint",
              // Pin and More show here instead, with no fade (T3 #25251: hover actions swap instantly).
              "group-hover/row:invisible group-focus-within/row:invisible group-has-[[data-popup-open]]/row:invisible pointer-coarse:invisible",
            )}
            data-testid="roster-time"
          >
            {props.time}
          </time>
        </span>
        {/* min-h: a line still loading keeps the row's height. Unread reads in the full colour. */}
        <span
          // A line that fills late (a preview arriving) fades in; later text swaps in place.
          className={cn(
            "block min-h-[1.5em] min-w-0 truncate text-[13px] leading-normal transition-opacity duration-(--duration-enter) ease-out",
            row.unread ? "text-foreground" : "text-muted-foreground",
            !row.statusLine && "opacity-0",
          )}
          data-testid="roster-status-line"
          dir="auto"
        >
          {row.statusLine}
        </span>
      </span>
    </>
  );
}

/** The channels this Bot's DM talks through (§5.2: "the roster row shows the bound surface"): a quiet mark each by its name. */
export function SurfaceMark(props: { readonly slug: string }) {
  // Read only: Settings and the chats keep the list fresh; the roster never polls for it.
  return boundSurfacesOf(useChannels(null), props.slug).map((surface) => {
    const Icon = SURFACE_ICONS[surface];
    return <Icon aria-label={`Talks in ${SURFACE_NAMES[surface]}`} className="size-3 shrink-0 text-faint" data-surface={surface} data-testid="roster-surface" key={surface} role="img" />;
  });
}

/** The primary Bot's star by its name: T3's favourite star (ModelListRow.tsx), filled. */
export function PrimaryStar(props: { readonly primary: boolean }) {
  return props.primary ? <StarIcon aria-hidden="true" className="size-3 shrink-0 fill-current text-warning" data-testid="roster-primary-star" /> : null;
}
