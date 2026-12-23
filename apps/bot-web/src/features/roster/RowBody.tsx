/**
 * A desktop roster row's content (shell design §2): the face with its one badge (the state, or the
 * primary's star), the name with its channel marks, and ONE preview line. Unread puts the time at
 * the name's end and the 8px dot at the line's end, the line in the body colour; at rest neither
 * shows (the time is in the tooltip). The roster's rows and the sidebar search's Bot options draw
 * the same body, so a Bot looks the same while the roster is filtered.
 */
import type { RosterRow } from "@open-bots/bot-kit/roster";
import { cn } from "@open-bots/bot-ui/lib/utils";

import { SURFACE_NAMES } from "../channels/copy";
import { boundSurfacesOf, useChannels } from "../channels/store";
import { SURFACE_ICONS } from "../channels/surfaceIcon";
import { rowDot, RosterAvatar, StatusDot } from "./parts";

/**
 * The grid every desktop row lays its body on (shell design §2): 56px tall, a 36px face 12px from
 * the text, 12px in from the row's edge, `--radius-row`. Lists stack them with no gap (a 56px
 * pitch). Nothing draws outside the row (its focus ring and the light active ring are inset), so
 * the roster can skip off-screen rows (`content-visibility`, RosterSection `ROW_CELL`).
 */
export const ROW_GRID = "relative grid h-14 w-full grid-cols-[36px_minmax(0,1fr)] items-center gap-3 rounded-row px-3 text-start";
/** The row's height, for `contain-intrinsic-size` (it must equal ROW_GRID's `h-14`). */
export const ROW_HEIGHT = 56;
/** The gap between rows in every desktop list (roster sections, rooms, search results). */
export const ROW_GAP = "gap-0";
/**
 * A desktop row's fill: flat in dark, a hairline ring in light (inset, so nothing is clipped).
 * Each sets `--row-surface`, the colour the face's badge ring cuts out of, so the badge sits on the
 * row's own grey at rest, under the pointer and selected.
 */
export const ROW_ACTIVE = "bg-row-active inset-ring inset-ring-border-soft dark:inset-ring-0 [--row-surface:var(--row-active)]";
export const ROW_IDLE = "[--row-surface:var(--sidebar)] hover:bg-row-hover hover:[--row-surface:var(--row-hover)]";
/** The two lines: the name 14/18 medium, the preview 13/18. */
export const ROW_NAME = "text-14 leading-4.5";
export const ROW_LINE = "text-13 leading-4.5";

/**
 * A row with no name to show yet (bot-load's directory: its bot.json is being read, or failed, and
 * this browser never saw it named; bot-kit `nameLoading`). The row draws a calm bar for the name
 * instead of the slug; its badge and line stay (the state is honest while the name loads).
 */
export const rowLoading = (row: Pick<RosterRow, "nameLoading">): boolean => row.nameLoading;

/**
 * Every name in one weight and colour; unread is the time at the name's end, the 8px dot at the
 * line's end and the line in the full colour (shell design §2). `time` is the row's (rowTime).
 */
export function RowBody(props: { readonly row: RosterRow; readonly time?: string | null }) {
  const { row } = props;
  const dot = rowDot(row);
  const time = row.unread ? (props.time ?? null) : null;
  const loading = rowLoading(row);
  return (
    <>
      <RosterAvatar badge="list" row={row} size={36} />
      <span className="min-w-0">
        <span className={cn("flex min-w-0 items-center gap-1.5", ROW_NAME)}>
          {loading ? (
            // Its name is on its way (bot.json unread, never seen here): a quiet bar, never the slug.
            <span aria-hidden="true" className="my-[4px] block h-2.5 w-[46%] rounded-full bg-control" data-testid="roster-row-loading" />
          ) : (
            <span className="min-w-0 truncate font-medium text-strong" data-testid="roster-name" dir="auto">
              {row.name}
            </span>
          )}
          <SurfaceMark slug={row.slug} />
          {time ? (
            <time className="ms-auto shrink-0 ps-1 text-11 leading-4.5 text-faint tabular-nums" data-testid="roster-time">
              {time}
            </time>
          ) : null}
        </span>
        <span className={cn("flex min-w-0 items-center gap-2", ROW_LINE)}>
          {/* min-h: a line still loading keeps the row's height. Unread reads in the full colour. */}
          <span
            // A line that fills late (a preview arriving) fades in; later text swaps in place.
            className={cn(
              // text-left: a right-to-left line still starts under the name, not at the row's far end.
              "block min-h-[18px] min-w-0 flex-1 truncate text-left transition-opacity duration-(--duration-enter) ease-out",
              row.unread ? "text-foreground" : "text-muted-foreground",
              !row.statusLine && "opacity-0",
            )}
            data-launcher-fed={row.handoffWaiting ? "" : undefined}
            data-one-line=""
            data-testid="roster-status-line"
            dir="auto"
            title={row.statusLine || undefined}
          >
            {row.statusLine}
          </span>
          {/* Mounted only while unread, so a read row's line runs to the row's end. */}
          {dot === "unread" ? <StatusDot className="size-2" status={dot} /> : null}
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
