/**
 * The routine calendar (v0.5 I3): a read-only week of the Bot's routine runs, opened from the
 * Routines heading (no route of its own). Seven columns on a wide screen, one day under another on a
 * phone (the dialog is a bottom sheet there). A run is a block; tapping one opens that routine's
 * dialog. Times are the viewer's; the runs are T3's next run, then T3's rule (bot-kit `routineWeek`).
 * A block's tooltip also says what the routine's runs cost (the last one, the 7-day average), so
 * the wide blocks stay one time and one name; a phone (no hover) says it after the name.
 */
import { costLine, costShort, costTitle, type RoutineCost } from "@open-bots/bot-kit/limits";
import { routineWeek, type RoutineClockEntry } from "@open-bots/bot-kit/routines";
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@open-bots/bot-ui/components/dialog";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { RoutineView } from "@open-bots/t3-adapter";
import { useMemo } from "react";

const BLOCK = "grid w-full min-w-0 gap-px rounded-md bg-control px-2 py-1.5 text-start outline-none hover:bg-row-hover focus-visible:ring-1 focus-visible:ring-ring max-md:min-h-11 max-md:grid-cols-[5.5rem_minmax(0,1fr)] max-md:items-center max-md:gap-2 max-md:px-3";

export function RoutineWeek(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly botName: string;
  readonly routines: ReadonlyArray<RoutineView>;
  readonly nowMs: number;
  readonly timeZone: string;
  readonly serverZone: string | null;
  readonly entries: Readonly<Record<string, RoutineClockEntry>> | null;
  /** The launcher's cost per routine (`GET /v1/bots/:botId/limits` `routineCosts`), when it has them. */
  readonly costs?: Readonly<Record<string, RoutineCost>> | null;
  /** A block was tapped: open that routine. */
  readonly onOpenRoutine: (routineId: string) => void;
}) {
  const week = useMemo(
    () => (props.open ? routineWeek(props.routines, { nowMs: props.nowMs, timeZone: props.timeZone, serverZone: props.serverZone, entries: props.entries ?? {} }) : null),
    [props.open, props.routines, props.nowMs, props.timeZone, props.serverZone, props.entries],
  );
  const costOf = (routineId: string) => costLine(props.costs?.[routineId]);
  const open = (routineId: string) => {
    props.onOpenChange(false);
    props.onOpenRoutine(routineId);
  };
  return (
    <Dialog onOpenChange={props.onOpenChange} open={props.open}>
      <DialogPopup className="max-w-6xl" data-testid="routine-week" data-total={week?.total}>
        <DialogHeader>
          <DialogTitle className="text-lg">This week</DialogTitle>
          <DialogDescription className="text-[13px]">
            {props.botName}'s routine runs over the next seven days, on your clock. Tap one to open it.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="pb-6">
          {week === null ? null : (
            <>
              <ol className="grid gap-x-2 gap-y-4 md:grid-cols-7">
                {week.days.map((day, index) => {
                  const empty = day.runs.length === 0 && day.repeats.length === 0;
                  return (
                    <li className="grid min-w-0 content-start gap-1" data-day={day.key} data-testid="week-day" key={day.key}>
                      <h3 className="flex items-baseline gap-1.5 px-0.5 pb-1 text-xs max-md:text-[13.5px] md:border-b md:border-border-soft">
                        <span className={cn("font-medium", index === 0 ? "text-strong" : "text-muted-foreground")}>{day.label}</span>
                        <span className="text-faint tabular-nums">{day.date}</span>
                      </h3>
                      {day.repeats.map((repeat) => (
                        <button
                          className={cn(BLOCK, "bg-transparent outline-dashed outline-1 -outline-offset-1 outline-border hover:bg-row-hover")}
                          data-cost={costOf(repeat.routineId) ?? undefined}
                          data-routine-id={repeat.routineId}
                          data-testid="week-repeat"
                          key={`repeat:${repeat.routineId}`}
                          onClick={() => open(repeat.routineId)}
                          // run-copy-ok: a routine's runs that day ("Inbox sweep: Every hour, 24 runs").
                          title={`${repeat.title}: ${repeat.every}, ${repeat.count} ${repeat.count === 1 ? "run" : "runs"}${costOf(repeat.routineId) === null ? "" : ` · ${costOf(repeat.routineId)}`}`}
                          type="button"
                        >
                          <span className="truncate text-[11.5px] text-muted-foreground max-md:text-[13px]">
                            <span className="max-md:hidden">{repeat.every}</span>
                            <span className="md:hidden">{repeat.everyShort}</span>
                          </span>
                          <span className="truncate text-xs font-medium text-strong max-md:text-[14.5px]">
                            {repeat.title}
                            <span className="font-normal text-muted-foreground"> · {repeat.count}</span>
                          </span>
                        </button>
                      ))}
                      {day.runs.map((run) => (
                        <button
                          className={BLOCK}
                          data-at={new Date(run.atMs).toISOString()}
                          data-cost={costOf(run.routineId) ?? undefined}
                          data-routine-id={run.routineId}
                          data-testid="week-run"
                          key={`${run.routineId}:${run.atMs}`}
                          onClick={() => open(run.routineId)}
                          title={`${run.title}, ${day.label === "Today" || day.label === "Tomorrow" ? day.label.toLowerCase() : day.label} at ${run.time}${costOf(run.routineId) === null ? "" : ` · ${costOf(run.routineId)}`}`}
                          type="button"
                        >
                          <span className="text-[11.5px] text-muted-foreground tabular-nums max-md:text-[13px]">{run.time}</span>
                          <span className="grid min-w-0">
                            <span className="truncate text-xs font-medium text-strong max-md:text-[14.5px]">{run.title}</span>
                            {/* A phone has no hover: the cost reads under the name there, on a line of its own so the
                                name never pushes it out (cut with a tooltip if it ever can't fit); the tooltip says it on a wide screen. */}
                            {costShort(props.costs?.[run.routineId]) === null ? null : (
                              <span className="truncate text-[13px] font-normal text-faint md:hidden" data-testid="week-run-cost" title={costTitle(props.costs?.[run.routineId]) ?? undefined}>
                                {costShort(props.costs?.[run.routineId])}
                              </span>
                            )}
                          </span>
                        </button>
                      ))}
                      {empty ? <p className="px-0.5 text-xs text-faint max-md:text-[13px]">Nothing</p> : null}
                    </li>
                  );
                })}
              </ol>
              {week.paused.length > 0 || week.unscheduled.length > 0 ? (
                <p className="mt-5 text-xs text-muted-foreground max-md:text-[13px]" data-testid="week-off">
                  {week.paused.length > 0 ? `Paused: ${week.paused.map((entry) => entry.title).join(", ")}.` : ""}
                  {week.paused.length > 0 && week.unscheduled.length > 0 ? " " : ""}
                  {week.unscheduled.length > 0 ? `No set time: ${week.unscheduled.map((entry) => entry.title).join(", ")}.` : ""}
                </p>
              ) : null}
            </>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
