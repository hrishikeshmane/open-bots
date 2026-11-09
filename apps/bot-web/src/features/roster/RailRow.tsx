/**
 * The rail (shell design §4): the roster collapsed to avatars, pins first (bot-kit `railRows`).
 * Each Bot is a 48px rounded square around its 36px face, its badge and waiting-on-you ring as in
 * the roster; the open one lit like a roster row. A treeitem of the sidebar's tree (T3's
 * sidebarTree: roving focus), named "{Name}, needs you"…, with a tooltip on hover and focus: the
 * name and its status line.
 */
import { railRows, type RosterRow, type RosterView } from "@open-bots/bot-kit/roster";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";

import type { EnvironmentId } from "@open-bots/t3-adapter";

import { botPath, STATUS_TEXT, WAITING_ON_YOU } from "./model";
import { RosterAvatar } from "./parts";
import { ROW_ACTIVE, ROW_IDLE } from "./RowBody";
import { usePreviewRequest } from "./previews";

/** The rail's square: the open one lit like a roster row. */
export const RAIL_ITEM = "grid size-12 shrink-0 place-items-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring";
/** The rail's fills are the open rows' (RowBody), the badge ring cut from them too. */
export const railItemTone = (active: boolean) => (active ? ROW_ACTIVE : ROW_IDLE);

export function RailRoster(props: { readonly view: RosterView; readonly current: string | null; readonly environmentId: EnvironmentId | null }) {
  return (
    <div className="flex flex-col items-center gap-1" data-testid="roster">
      {railRows(props.view).map((row) => (
        <RailRow active={row.slug === props.current} environmentId={props.environmentId} key={row.slug} row={row} />
      ))}
    </div>
  );
}

/** "Inbox Triage, primary, needs you, waiting on you": what the square says to a screen reader. */
export const railLabel = (row: Pick<RosterRow, "name" | "primary" | "status" | "waitingOnYou">) =>
  [row.name, row.primary ? "primary" : null, STATUS_TEXT[row.status].toLowerCase() || null, row.waitingOnYou ? WAITING_ON_YOU : null].filter(Boolean).join(", ");

function RailRow(props: { readonly row: RosterRow; readonly active: boolean; readonly environmentId: EnvironmentId | null }) {
  const { row, active } = props;
  // Its status line (the tooltip's) needs the newest message, as a roster row does (previews.ts).
  const previewRef = usePreviewRequest(props.environmentId, row);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            aria-current={active ? "page" : undefined}
            aria-label={railLabel(row)}
            className={cn(RAIL_ITEM, railItemTone(active))}
            data-sidebar-row={`bot:${row.slug}`}
            data-slug={row.slug}
            data-status={row.status}
            data-testid="rail-row"
            data-waiting-on-you={row.waitingOnYou || undefined}
            draggable={false}
            ref={previewRef as React.Ref<HTMLAnchorElement>}
            role="treeitem"
            to={botPath(row.slug)}
          />
        }
      >
        <RosterAvatar badge="list" row={row} size={36} />
      </TooltipTrigger>
      <TooltipPopup className="max-w-64" side="right" sideOffset={6}>
        <span className="grid min-w-0">
          <span className="font-medium" dir="auto">
            {row.name}
          </span>
          {row.statusLine ? (
            <span className="truncate opacity-80" dir="auto">
              {row.statusLine}
            </span>
          ) : null}
        </span>
      </TooltipPopup>
    </Tooltip>
  );
}
