/**
 * The Routines block's notices: the launcher's "Paused automatic work" card (Keep paused /
 * Raise to N and resume; bot-kit `limitCard`) and a missed slot's "Missed 7:30 AM · Run now"
 * line (bot-kit `missedRun`: T3 skips fixed-time runs more than 10 minutes late and says nothing).
 * Both drop in (enter-drop) when they appear while the Routines block is open, never when it opens.
 */
import { limitCard, type BotLimitsResponse } from "@open-bots/bot-kit/limits";
import { routineTitle, sinceAt, type MissedRun } from "@open-bots/bot-kit/routines";
import { Button } from "@open-bots/bot-ui/components/button";
import type { EnvironmentId, RoutineView } from "@open-bots/t3-adapter";
import { GaugeIcon } from "lucide-react";
import { useState } from "react";

import { t3 } from "../../connection/client";
import { runRoutineNowChecked } from "../../lib/codexBots";
import { runCommand } from "../../lib/commands";
import { formatWhen, keepPaused, raiseAndResume } from "../../lib/limits";
import { useHostModels } from "../connection/launcher";

const PHONE_TAP = "max-md:h-11 max-md:px-4 max-md:text-[14px]";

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
    <div className="mb-2 grid gap-2 rounded-lg bg-warning-surface px-3 py-2.5 text-[12.5px] max-md:text-[13.5px] in-data-[routines-ready]:enter-drop" data-testid="limit-card" role="status">
      <div className="flex items-start gap-2">
        <GaugeIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning-foreground" />
        <div className="grid min-w-0 gap-0.5">
          <span className="font-medium text-strong" data-testid="limit-card-title">
            {card.title}
          </span>
          <span className="text-foreground/80">{card.body}</span>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5 ps-5.5">
        <Button className={PHONE_TAP} data-testid="limit-keep" disabled={busy !== null} onClick={() => void act("keep")} size="xs" variant="outline">
          {card.keepLabel}
        </Button>
        <Button className={PHONE_TAP} data-testid="limit-raise" disabled={busy !== null} onClick={() => void act("raise")} size="xs">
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

/** "Morning scan missed 7:30 AM" with Run now (the fix: the skipped prompt runs once, now). */
export function MissedLine(props: { readonly environmentId: EnvironmentId; readonly slug?: string; readonly routine: RoutineView; readonly missed: MissedRun; readonly nowMs: number; readonly timeZone: string; readonly onDone: (note: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hostModels = useHostModels();
  const when = sinceAt(props.missed.dueAt, { nowMs: props.nowMs, timeZone: props.timeZone });
  const run = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await runRoutineNowChecked({ environmentId: props.environmentId, id: props.routine.id, model: props.routine.model, slug: props.slug ?? null, models: hostModels });
    setBusy(false);
    if (result.ok) props.onDone(`Ran ${routineTitle(props.routine.title)}: see the chat`);
    else setError(result.error);
  };
  return (
    <div className="mb-1.5 grid gap-1 rounded-lg bg-warning-surface px-2.5 py-1.5 text-xs text-strong max-md:text-[13.5px] in-data-[routines-ready]:enter-drop" data-routine-id={props.routine.id} data-testid="routine-missed">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
        <span className="min-w-0 flex-1" title="The server skips a fixed-time run more than 10 minutes late (it was off or asleep) and says nothing.">
          {routineTitle(props.routine.title)} missed {when}
          {props.missed.count > 1 ? <span className="text-muted-foreground"> · {props.missed.count} runs missed</span> : null}
        </span>
        <Button className={PHONE_TAP} data-testid="routine-run-now" disabled={busy} onClick={() => void run()} size="xs" variant="outline">
          {busy ? "Running…" : "Run now"}
        </Button>
      </div>
      {error ? <span className="text-error-foreground">{error}</span> : null}
    </div>
  );
}
