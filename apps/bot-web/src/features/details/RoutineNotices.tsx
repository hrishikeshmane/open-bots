/**
 * The Routines block's notices: the launcher's "Paused automatic work" card (Keep paused /
 * Raise to N and resume; bot-kit `limitCard`) and a missed slot's "Missed 7:30 AM · Run now"
 * line (bot-kit `missedRun`: T3 skips fixed-time runs more than 10 minutes late and says nothing).
 * Both are full-bleed rows of the Routines card, and drop in (enter-drop) when they appear while it is open, never when it opens.
 */
import { limitCard, type BotLimitsResponse } from "@open-bots/bot-kit/limits";
import { routineTitle, sinceAt, type MissedRun } from "@open-bots/bot-kit/routines";
import { Button } from "@open-bots/bot-ui/components/button";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId, RoutineView } from "@open-bots/t3-adapter";
import { GaugeIcon } from "lucide-react";
import { type MouseEvent, useState } from "react";

import { t3 } from "../../connection/client";
import { runRoutineNowChecked } from "../../lib/codexBots";
import { runCommand } from "../../lib/commands";
import { formatWhen, keepPaused, raiseAndResume } from "../../lib/limits";
import { useHostModels } from "../connection/launcher";

const PHONE_TAP = "touch:h-11 max-md:px-4 max-md:text-sm";

/** Today's pause, with the owner's two choices. Renders nothing without a pause (or after Keep paused). */
export function LimitCard(props: { readonly slug: string; readonly limits: BotLimitsResponse; readonly nowMs: number }) {
  const [busy, setBusy] = useState<"keep" | "raise" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const card = limitCard(props.limits, (iso) => formatWhen(iso, props.nowMs));
  if (card === null) return null;
  const act = async (kind: "keep" | "raise") => {
    if (busy) return;
    setBusy(kind);
    setError(null);
    const result = kind === "keep" ? await keepPaused(props.slug) : await raiseAndResume(props.slug, card.raise);
    setBusy(null);
    if (!result.ok) setError(result.error);
  };
  return (
    <div className="grid gap-2 bg-warning-surface px-3 py-3 text-xs sm:px-4 in-data-[routines-ready]:enter-drop" data-testid="limit-card" role="status">
      <div className="flex items-start gap-2">
        <GaugeIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning-foreground" />
        <div className="grid min-w-0 gap-0.5">
          <span className="text-sm font-medium text-foreground" data-testid="limit-card-title">
            {card.title}
          </span>
          <span className="text-foreground/80">{card.body}</span>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5 ps-5.5">
        <Button className={PHONE_TAP} busy={busy === "keep"} data-testid="limit-keep" disabled={busy !== null} onClick={() => void act("keep")} size="xs" variant="outline">
          {card.keepLabel}
        </Button>
        <Button className={PHONE_TAP} busy={busy === "raise"} data-testid="limit-raise" disabled={busy !== null} onClick={() => void act("raise")} size="xs">
          {busy === "raise" ? "Resuming…" : card.raiseLabel}
        </Button>
      </div>
      {error ? (
        <p className="ps-5.5 text-error-foreground" data-testid="limit-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * "Morning scan missed 7:30 AM" with Run now (the fix: the skipped prompt runs once, now). `quiet`:
 * the routine doesn't catch up on start, so a slot skipped while the computer was off is expected:
 * a quiet chip ("Evening wrap · Missed · Run now"; the tooltip says why) instead of the warning line.
 */
export function MissedLine(props: { readonly environmentId: EnvironmentId; readonly slug?: string; readonly routine: RoutineView; readonly missed: MissedRun; readonly nowMs: number; readonly timeZone: string; readonly onDone: (note: string) => void; readonly quiet?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hostModels = useHostModels();
  const when = sinceAt(props.missed.dueAt, { nowMs: props.nowMs, timeZone: props.timeZone });
  const run = async (event: MouseEvent) => {
    // This line leaves as its routine runs and the next one's Run now takes its place: a
    // double-click's second press there is not a press on that one.
    if (busy || event.detail > 1) return;
    setBusy(true);
    setError(null);
    const result = await runRoutineNowChecked({ environmentId: props.environmentId, id: props.routine.id, model: props.routine.model, slug: props.slug ?? null, models: hostModels });
    setBusy(false);
    if (result.ok) props.onDone(`Sent ${routineTitle(props.routine.title)} to the chat`);
    else setError(result.error);
  };
  if (props.quiet) {
    return (
      <div className="flex min-w-0 flex-col gap-1 px-3 py-2 sm:px-4 in-data-[routines-ready]:enter-drop" data-quiet="" data-routine-id={props.routine.id} data-testid="routine-missed">
        <div className="flex min-w-0 items-center gap-2 rounded-full bg-control py-0.5 ps-3 pe-0.5 text-xs text-muted-foreground">
          {/* Short, so the routine's name fits the pane: the tooltip says why, the row's marker says when. */}
          <span className="flex min-w-0 flex-1 items-baseline gap-1" title={`${routineTitle(props.routine.title)} missed ${when}${props.missed.count > 1 ? ` (${props.missed.count} runs)` : ""}: the computer was off or asleep, so the server skipped it. Turn on Catch up on start in the routine to run it once when OpenBots starts.`}>
            <span className="min-w-0 truncate">{routineTitle(props.routine.title)}</span>
            <span className="shrink-0">· Missed</span>
          </span>
          <Button className={cn("shrink-0 rounded-full", PHONE_TAP)} busy={busy} data-testid="routine-run-now" onClick={(event) => void run(event)} size="xs" variant="ghost">
            {busy ? "Running…" : "Run now"}
          </Button>
        </div>
        {error ? <span className="px-3 text-xs text-error-foreground">{error}</span> : null}
      </div>
    );
  }
  return (
    <div className="grid gap-1 bg-warning-surface px-3 py-3 text-xs text-foreground sm:px-4 in-data-[routines-ready]:enter-drop" data-routine-id={props.routine.id} data-testid="routine-missed">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
        <span className="min-w-0 flex-1" title="The server skips a fixed-time run more than 10 minutes late (it was off or asleep) and says nothing.">
          {routineTitle(props.routine.title)} missed {when}
          {props.missed.count > 1 ? <span className="text-muted-foreground"> · {props.missed.count} runs missed</span> : null}
        </span>
        <Button className={PHONE_TAP} busy={busy} data-testid="routine-run-now" onClick={(event) => void run(event)} size="xs" variant="outline">
          {busy ? "Running…" : "Run now"}
        </Button>
      </div>
      {error ? <span className="text-error-foreground">{error}</span> : null}
    </div>
  );
}

/** This many missed routines stand above the list; the rest are behind a line that says how many. */
const MISSED_SHOWN = 3;

/** The missed routines above the list: the ones that should have caught up first, three at most until the rest are asked for. */
export function MissedLines(props: {
  readonly missed: ReadonlyArray<{ readonly routine: RoutineView; readonly missed: MissedRun; readonly quiet: boolean }>;
  readonly environmentId: EnvironmentId;
  readonly slug: string;
  readonly nowMs: number;
  readonly timeZone: string;
  readonly onDone: (note: string) => void;
}) {
  const [all, setAll] = useState(false);
  const lines = [...props.missed.filter((entry) => !entry.quiet), ...props.missed.filter((entry) => entry.quiet)];
  const more = lines.length - MISSED_SHOWN;
  return (
    <>
      {(all ? lines : lines.slice(0, MISSED_SHOWN)).map(({ routine, missed, quiet }) => (
        <MissedLine environmentId={props.environmentId} key={`missed:${routine.id}`} missed={missed} nowMs={props.nowMs} onDone={props.onDone} quiet={quiet} routine={routine} slug={props.slug} timeZone={props.timeZone} />
      ))}
      {more > 0 ? (
        <button aria-expanded={all} className="w-full px-6 py-2 text-start text-xs text-muted-foreground hover:text-foreground sm:px-7 touch:min-h-11" data-testid="routines-missed-more" onClick={() => setAll(!all)} type="button">
          {all ? "Show fewer" : `${more} more missed`}
        </button>
      ) : null}
    </>
  );
}
