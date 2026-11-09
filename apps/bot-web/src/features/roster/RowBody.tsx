/**
 * A desktop roster row's content (Grok's row, grok-visual-gap §1.2): the face with its one badge
 * (the state, or the primary's star), the name with its channel marks, and the last line. No
 * time on the row: it is in the tooltip. The roster's rows and the sidebar search's Bot options
 * draw the same body, so a Bot looks the same while the roster is filtered.
 */
import type { RosterRow } from "@open-bots/bot-kit/roster";
import { cn } from "@open-bots/bot-ui/lib/utils";

import { SURFACE_NAMES } from "../channels/copy";
import { boundSurfacesOf, useChannels } from "../channels/store";
import { SURFACE_ICONS } from "../channels/surfaceIcon";
import { rowDot, RosterAvatar, StatusDot } from "./parts";

/**
 * The grid every desktop row lays its body on, Grok's agent row (its stylesheet: 54px tall, 8px
 * padding, a 36px face 8px from the text, a 10px radius; lists stack them 4px apart, a 58px pitch).
 */
export const ROW_GRID = "relative grid h-[54px] w-full grid-cols-[36px_minmax(0,1fr)] items-center gap-2 rounded-[10px] px-2 text-start";
/** The gap between rows in every desktop list (roster sections, rooms, search results). */
export const ROW_GAP = "gap-1";
/**
 * A desktop row's fill, flat as Grok's (no ring in dark; light keeps its raised white row). Each
 * sets `--row-surface`, the colour the face's badge ring cuts out of, so the badge sits on the
 * row's own grey at rest, under the pointer and selected (Grok's avatar surface overlay).
 */
export const ROW_ACTIVE = "bg-row-active shadow-row dark:shadow-none [--row-surface:var(--row-active)]";
export const ROW_IDLE = "[--row-surface:var(--sidebar)] hover:bg-row-hover hover:[--row-surface:var(--row-hover)]";
/** Grok's two lines: the name 14/20 medium, the last line 13/18. */
export const ROW_NAME = "text-[14px] leading-5";
export const ROW_LINE = "text-[13px] leading-[18px]";

/**
 * Every name in one weight and colour (Grok: 500, the primary text); unread is Grok's 8px dot at
 * the row's end (its line keeps 16px clear of it) and the last line in the full colour. The dot
 * gives way to Pin and More under the pointer.
 */
export function RowBody(props: { readonly row: RosterRow }) {
  const { row } = props;
  const dot = rowDot(row);
  return (
    <>
      <RosterAvatar badge="list" row={row} size={36} />
      <span className={cn("min-w-0", dot === "unread" && "pe-4")}>
        <span className={cn("flex min-w-0 items-center gap-1", ROW_NAME)}>
          <span className="min-w-0 truncate font-medium text-strong" data-testid="roster-name" dir="auto">
            {row.name}
          </span>
          <SurfaceMark slug={row.slug} />
        </span>
        {/* min-h: a line still loading keeps the row's height. Unread reads in the full colour. */}
        <span
          // A line that fills late (a preview arriving) fades in; later text swaps in place.
          className={cn(
            "block min-h-[18px] min-w-0 truncate transition-opacity duration-(--duration-enter) ease-out",
            ROW_LINE,
            row.unread ? "text-foreground" : "text-muted-foreground",
            !row.statusLine && "opacity-0",
          )}
          data-testid="roster-status-line"
          dir="auto"
        >
          {row.statusLine}
        </span>
      </span>
      <StatusDot
        className="absolute end-3 top-1/2 size-2 -translate-y-1/2 group-hover/row:hidden group-focus-within/row:hidden group-has-[[data-popup-open]]/row:hidden"
        status={dot}
      />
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
