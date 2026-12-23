/**
 * The sidebar's way to Tasks (docs/design/tasks.md "Where it lives"): one quiet nav row at the top of
 * the list, above the first section, with the waiting count at its end (the tab's badge's number,
 * from the same `useTasks`). Always there, so nothing under it ever moves. The rail shows one
 * circle with an amber dot while something waits; the phone home, the same row at touch height.
 */
import { Tooltip, TooltipPopup, TooltipTrigger } from "@open-bots/bot-ui/components/tooltip";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ListChecksIcon } from "lucide-react";

import { useShell } from "../../app/shell/ShellContext";
import { ROW_ACTIVE, ROW_IDLE } from "../roster/RowBody";
import { RAIL_ITEM, railItemTone } from "../roster/RailRow";
import { useSidebarQuery } from "../search/sidebarSearchState";
import { useTasks } from "./useTasks";

export function TasksNav() {
  const { pathname, mode, sidebarForm } = useShell();
  const { waitingCount } = useTasks();
  const searching = useSidebarQuery() !== "";
  const phone = mode === "phone";
  const active = pathname === "/tasks";
  const label = waitingCount > 0 ? `Tasks, ${waitingCount} waiting on you` : "Tasks";
  if (searching && !phone && sidebarForm !== "rail") return null;
  if (sidebarForm === "rail" && !phone) {
    return (
      <div className="flex flex-col items-center pb-1">
        <Tooltip>
          <TooltipTrigger
            render={<Link aria-current={active ? "page" : undefined} aria-label={label} className={cn(RAIL_ITEM, "relative text-muted-foreground", railItemTone(active))} data-testid="tasks-nav" data-waiting={waitingCount} role="treeitem" to="/tasks" />}
          >
            <ListChecksIcon className="size-5" />
            {waitingCount > 0 ? <span aria-hidden="true" className="absolute end-2.5 top-2.5 size-2 rounded-full bg-warning" data-launcher-fed="" /> : null}
          </TooltipTrigger>
          <TooltipPopup side="right" sideOffset={6}>
            Tasks · ⌥T
          </TooltipPopup>
        </Tooltip>
      </div>
    );
  }
  return (
    <Link
      aria-current={active ? "page" : undefined}
      aria-label={label}
      className={cn(
        "finger-hit relative grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-3 rounded-row text-14 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring",
        // 8px under it, before the first heading or row (the list's own rhythm takes over there).
        phone ? "mb-1 h-12 px-3" : "mb-2 h-9 ps-5 pe-3 finger:h-11",
        active ? ROW_ACTIVE : ROW_IDLE,
      )}
      data-testid="tasks-nav"
      data-waiting={waitingCount}
      title="Tasks · ⌥T"
      to="/tasks"
    >
      <ListChecksIcon aria-hidden="true" className="size-[18px] text-muted-foreground" />
      <span className="truncate">Tasks</span>
      {waitingCount > 0 ? (
        <span className="text-xs font-medium text-warning-foreground tabular-nums dark:text-warning" data-launcher-fed="" data-testid="tasks-nav-count">
          {waitingCount > 99 ? "99+" : waitingCount}
        </span>
      ) : (
        <span />
      )}
    </Link>
  );
}
