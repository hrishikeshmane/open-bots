/**
 * A desktop roster row's content (Grok's row, grok-visual-gap §1.2): the face with its one badge
 * (the state, or the primary's star), the 15px name with its channel marks, and the last line. No
 * time on the row: it is in the tooltip. The roster's rows and the sidebar search's Bot options
 * draw the same body, so a Bot looks the same while the roster is filtered.
 */
import type { RosterRow } from "@open-bots/bot-kit/roster";
import { cn } from "@open-bots/bot-ui/lib/utils";

import { SURFACE_NAMES } from "../channels/copy";
import { boundSurfacesOf, useChannels } from "../channels/store";
import { SURFACE_ICONS } from "../channels/surfaceIcon";
import { RosterAvatar } from "./parts";

/** The grid every desktop row lays its body on: a 36px face, a ~54px pitch (Grok). */
export const ROW_GRID = "grid w-full grid-cols-[36px_minmax(0,1fr)] items-center gap-2.5 rounded-xl px-2 py-[9px] text-start";

/** Unread rows read at full colour and weight; read names at 78% (T3's read rows, #24865). */
export function RowBody(props: { readonly row: RosterRow }) {
  const { row } = props;
  return (
    <>
      <RosterAvatar badge="list" row={row} size={36} />
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-1 text-[15px] leading-[1.3]">
          <span className={cn("min-w-0 truncate", row.unread ? "font-semibold text-strong" : "font-medium text-strong/78")} data-testid="roster-name" dir="auto">
            {row.name}
          </span>
          <SurfaceMark slug={row.slug} />
        </span>
        {/* min-h: a line still loading keeps the row's height. Unread reads in the full colour. */}
        <span
          // A line that fills late (a preview arriving) fades in; later text swaps in place.
          className={cn(
            "block min-h-[1.35em] min-w-0 truncate text-[14px] leading-[1.35] transition-opacity duration-(--duration-enter) ease-out",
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
  return boundSurfacesOf(useChannels(), props.slug).map((surface) => {
    const Icon = SURFACE_ICONS[surface];
    return <Icon aria-label={`Talks in ${SURFACE_NAMES[surface]}`} className="size-3 shrink-0 text-faint" data-surface={surface} data-testid="roster-surface" key={surface} role="img" />;
  });
}
