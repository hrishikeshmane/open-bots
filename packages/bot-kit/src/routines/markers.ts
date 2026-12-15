/**
 * The marker at the end of a routine row (mockup: "✓ Today", "New") and the run lines of the
 * routine form. Days are the user's (the browser's time zone); T3's `lastRunStatus: "succeeded"`
 * means the prompt was delivered to the thread, not that the turn finished, so the honest parts
 * come from elsewhere: a stalled run shows as "Needs you" (the chat's pending requests), the
 * latest run's outcome from its reply (runs.ts: `[ROUTINE_FAILURE]`, a plan-limit notice, a T3
 * failure), a skipped slot as "Missed 7:30 AM" and a stuck one as "Overdue" (timing.ts), and a
 * routine the launcher's automatic-work limit paused as "Limit".
 */
import type { RoutineView } from "@open-bots/t3-adapter/types";

import { dayKey, epochOf, formatClock, previousDayKey } from "../chat/format.ts";
import type { RunOutcome } from "./outcome.ts";
import type { MissedRun, OverdueRun } from "./timing.ts";

import { appLocale } from "../locale/index.ts";
export type RoutineMarkerKind = "needs-you" | "paused" | "limit-paused" | "running" | "failed" | "limit" | "missed" | "overdue" | "today" | "new" | "last" | "done";

export interface RoutineMarker {
  readonly kind: RoutineMarkerKind;
  /** "Today", "New", "Paused", "Needs you", "Mon", "Oct 12". */
  readonly label: string;
  readonly tone: "ok" | "warn" | "fail" | "muted";
  /** Longer text for a tooltip or the form: "Ran today at 7:30 AM". */
  readonly title: string;
}

export interface MarkerOptions {
  readonly nowMs: number;
  readonly timeZone?: string;
  readonly locale?: string;
  /** When a run of this routine started waiting on the user (ISO), from `routineWaits`. */
  readonly waitingSince?: string | null;
  /** The routine's latest run in the chat window and how it ended (`routineRunOutcomes`). */
  readonly outcome?: (Pick<RunOutcome, "kind" | "reason" | "resets" | "resetAt"> & { readonly at: string | null; readonly queuedRuns?: number; readonly declinedAway?: string | null; readonly waitsOn?: "you" | "work" | null }) | null;
  /** A slot T3 skipped (`missedRun`). */
  readonly missed?: MissedRun | null;
  /** "Catch up on start" is off: a slot skipped while the computer was off is expected, so the marker is muted. */
  readonly missedQuietly?: boolean;
  /** A next run long past, or a run past its window (`overdueRun`). */
  readonly overdue?: OverdueRun | null;
  /** Paused by the launcher's automatic-work limit (and still paused): resumes at midnight. */
  readonly pausedByLimit?: { readonly resumesAt: string | null } | null;
  /**
   * A once routine's state on the launcher's clock (`RoutineClockEntry.state`): after it ran the
   * launcher pauses it, and then it is done, not "Paused" (QA pass 2 design note).
   */
  readonly once?: "pending" | "done" | "missed" | null;
  /**
   * The routine is paused and the server's row is not what the launcher's record saved
   * (`editUnfinished` in bot-web's routineChips): an edit wrote the row paused and was cut before
   * its record (a stop mid-save, qa-4 K-3), so the row shows the record's older time.
   */
  readonly editUnfinished?: boolean;
}

const DAY_MS = 86_400_000;

/** " · 2 more fires are queued behind it": T3 queues a routine's prompt behind active work. */
const queuedNote = (outcome: { readonly queuedRuns?: number } | null | undefined): string => {
  const count = outcome?.queuedRuns ?? 0;
  return count === 0 ? "" : count === 1 ? " · another fire is queued behind it" : ` · ${count} more fires are queued behind it`;
};

/** "today", "yesterday", "tomorrow", "Fri" (within 6 days either way), else "Oct 12". */
export function relativeDay(epoch: number, options: Pick<MarkerOptions, "nowMs" | "timeZone" | "locale">): string {
  const zone = options.timeZone ? { timeZone: options.timeZone } : {};
  const day = dayKey(epoch, options.timeZone);
  const today = dayKey(options.nowMs, options.timeZone);
  if (day === today) return "today";
  // By the calendar, never 24 hours either way: a DST change makes a day 23 or 25 hours long.
  if (day === previousDayKey(today)) return "yesterday";
  if (previousDayKey(day) === today) return "tomorrow";
  if (Math.abs(epoch - options.nowMs) < 6 * DAY_MS) return new Intl.DateTimeFormat(options.locale ?? appLocale(), { weekday: "short", ...zone }).format(epoch);
  const sameYear = day.slice(0, 4) === dayKey(options.nowMs, options.timeZone).slice(0, 4);
  return new Intl.DateTimeFormat(options.locale ?? appLocale(), { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), ...zone }).format(epoch);
}

/** "today at 7:30 AM", "yesterday at 9:00 PM", "Fri at 5:00 PM", "Oct 12 at 7:30 AM". */
export function relativeAt(iso: string, options: Pick<MarkerOptions, "nowMs" | "timeZone" | "locale">): string {
  const epoch = epochOf(iso);
  if (epoch === null) return iso;
  const clock = formatClock(iso, options.locale, options.timeZone);
  const day = relativeDay(epoch, options);
  return clock ? `${day} at ${clock}` : day;
}

/** For "since …": "7:42 AM" today, else "Mon at 7:42 AM". */
export function sinceAt(iso: string, options: Pick<MarkerOptions, "nowMs" | "timeZone" | "locale">): string {
  const epoch = epochOf(iso);
  if (epoch !== null && relativeDay(epoch, options) === "today") return formatClock(iso, options.locale, options.timeZone) ?? iso;
  return relativeAt(iso, options);
}

export function routineMarker(routine: Pick<RoutineView, "enabled" | "lastRunAt" | "lastRunStatus" | "lastRunError" | "runCount" | "nextRunAt">, options: MarkerOptions): RoutineMarker {
  if (options.waitingSince) {
    return { kind: "needs-you", label: "Needs you", tone: "warn", title: `Its run is waiting on you since ${sinceAt(options.waitingSince, options)}` };
  }
  if (!routine.enabled) {
    if (options.once === "done") return { kind: "done", label: "Done", tone: "muted", title: routine.lastRunAt ? `Ran once, ${relativeAt(routine.lastRunAt, options)}` : "Ran once" };
    if (options.once === "missed") return { kind: "missed", label: "Missed", tone: "warn", title: "Its time passed while it couldn't run" };
    if (options.pausedByLimit) {
      const resumes = options.pausedByLimit.resumesAt ? ` · resumes ${relativeAt(options.pausedByLimit.resumesAt, options)}` : "";
      return { kind: "limit-paused", label: "Limit", tone: "warn", title: `Paused by today's automatic-run limit${resumes}` };
    }
    if (options.editUnfinished) return { kind: "paused", label: "Unsaved", tone: "warn", title: "Its last edit didn't finish, so it's paused at the time it had before. Open it and save it again to resume it." };
    return { kind: "paused", label: "Paused", tone: "muted", title: routine.lastRunAt ? `Paused · last ran ${relativeAt(routine.lastRunAt, options)}` : "Paused · never ran" };
  }
  const overdue = options.overdue ?? null;
  // Its fire is in the chat but can't start: say what it waits on, never "Running" (qa-fresh Q-04).
  if (options.outcome?.waitsOn === "you") {
    return { kind: "needs-you", label: "Needs you", tone: "warn", title: "It runs once you answer the card in the chat" };
  }
  if (options.outcome?.waitsOn === "work" && overdue === null) {
    return { kind: "running", label: "Queued", tone: "muted", title: `It runs after the reply that's working now${queuedNote(options.outcome)}` };
  }
  if (routine.lastRunStatus === "running" && overdue === null) return { kind: "running", label: "Running", tone: "ok", title: "Sending its prompt to the chat" };
  // The server stamps a skipped slot as a failed run too ("Missed a scheduled run because the
  // server was not running at that time.", T3 #34815): a skipped slot newer than the last run is Missed.
  if (routine.lastRunStatus === "failed" && (options.missed ?? null) === null) {
    return { kind: "failed", label: "Failed", tone: "fail", title: routine.lastRunError ? `Failed last time: ${routine.lastRunError}` : "Failed last time" };
  }
  const outcome = options.outcome ?? null;
  const missed = options.missed ?? null;
  // A skipped slot newer than the latest run in the chat is the news.
  if (missed !== null && (outcome === null || (epochOf(missed.dueAt) ?? 0) > (epochOf(outcome.at) ?? 0))) {
    const more = missed.count > 1 ? ` It missed ${missed.count} runs since it last ran.` : "";
    return {
      kind: "missed",
      label: `Missed ${sinceAt(missed.dueAt, options)}`,
      tone: options.missedQuietly === true ? "muted" : "warn",
      title: `Its run ${relativeAt(missed.dueAt, options)} didn't happen: the server skips a fixed-time run more than 10 minutes late (it was off or asleep).${more}`,
    };
  }
  if (overdue !== null) {
    return overdue.kind === "late"
      ? { kind: "overdue", label: "Overdue", tone: "warn", title: `Due ${relativeAt(overdue.dueAt, options)} and it hasn't run: the server's scheduler may be stuck` }
      : { kind: "overdue", label: "Overdue", tone: "warn", title: `Its run has been working since ${sinceAt(overdue.since, options)}, past its window${queuedNote(outcome)}` };
  }
  if (outcome !== null) {
    if (outcome.kind === "failed" || outcome.kind === "error") {
      const away = outcome.declinedAway ? ` · ${outcome.declinedAway}` : "";
      return { kind: "failed", label: "Failed", tone: "fail", title: `${outcome.reason ? `Failed last time: ${outcome.reason}` : "Failed last time"}${away}` };
    }
    if (outcome.kind === "limit") {
      const when = outcome.resetAt ? relativeAt(outcome.resetAt, options) : outcome.resets;
      return { kind: "limit", label: "Plan limit", tone: "warn", title: `Its last run hit the plan limit${when ? ` · resets ${when}` : ""}` };
    }
    if (outcome.kind === "active") {
      return { kind: "running", label: "Running", tone: "ok", title: `${outcome.at ? `Working on its run from ${sinceAt(outcome.at, options)}` : "Working on its latest run"}${queuedNote(outcome)}` };
    }
  }
  // Cards the launcher declined while nobody was there (away.ts): the run says what it skipped.
  const quiet = `${outcome?.kind === "quiet" ? ": nothing new" : ""}${outcome?.declinedAway ? ` · ${outcome.declinedAway}` : ""}`;
  const last = epochOf(routine.lastRunAt);
  // Cut short by a Stop or a restart: it started, it didn't finish.
  const ran = (at: string) => (outcome?.kind === "stopped" ? `Its run ${relativeAt(at, options)} didn't finish` : `Ran ${relativeAt(at, options)}${quiet}`);
  if (last !== null && dayKey(last, options.timeZone) === dayKey(options.nowMs, options.timeZone)) {
    return { kind: "today", label: "Today", tone: outcome?.kind === "stopped" ? "muted" : "ok", title: ran(routine.lastRunAt!) };
  }
  if (routine.runCount === 0 || last === null) {
    return { kind: "new", label: "New", tone: "muted", title: routine.nextRunAt ? `Hasn't run yet · first run ${relativeAt(routine.nextRunAt, options)}` : "Hasn't run yet" };
  }
  const day = relativeDay(last, options);
  return { kind: "last", label: day === "yesterday" ? "Yesterday" : day, tone: "muted", title: outcome?.kind === "stopped" ? ran(routine.lastRunAt!) : `Last ran ${relativeAt(routine.lastRunAt!, options)}${quiet}` };
}

/** "Next run Fri at 5:00 PM", or why there is none. */
export function nextRunLine(routine: Pick<RoutineView, "enabled" | "nextRunAt" | "schedule">, options: Pick<MarkerOptions, "nowMs" | "timeZone" | "locale">): string {
  if (!routine.enabled) return "Paused: no next run";
  if (routine.schedule.type === "webhook") return "Runs when something happens";
  if (!routine.nextRunAt) return "No next run scheduled";
  return `Next run ${relativeAt(routine.nextRunAt, options)}`;
}

/**
 * "Ran 4 times · last today at 7:30 AM", "Never ran", "Ran once · a run waits for your answer in
 * the chat". T3's `runCount` counts the fires it sent to the chat; the runs that haven't finished
 * yet (the chat's latest run of the routine and the fires queued behind it, `outcome`), and a
 * latest run a Stop or a restart cut short, are not counted as ran (qa-fresh Q-04: "Ran once" for
 * a run that never started).
 */
export function lastRunLine(routine: Pick<RoutineView, "runCount" | "lastRunAt" | "lastRunStatus">, options: Pick<MarkerOptions, "nowMs" | "timeZone" | "locale" | "outcome">): string {
  const outcome = options.outcome ?? null;
  const unfinished = (outcome?.kind === "active" ? 1 : 0) + (outcome?.queuedRuns ?? 0);
  // A run a Stop or a restart cut short ended without finishing: not "ran" either.
  const cut = outcome?.kind === "stopped" ? 1 : 0;
  const ran = Math.max(0, routine.runCount - unfinished - cut);
  const times = ran === 0 || !routine.lastRunAt ? "Never ran" : ran === 1 ? "Ran once" : `Ran ${ran} times`;
  if (unfinished > 0) {
    const now = outcome?.waitsOn === "you" ? "a run waits for your answer in the chat" : outcome?.waitsOn === "work" ? "a run is queued" : "a run is working";
    return `${times} · ${now}`;
  }
  if (cut > 0) return `${times} · its last run didn't finish`;
  if (times === "Never ran") return times;
  const failed = routine.lastRunStatus === "failed" ? " (failed)" : "";
  return `${times} · last ${relativeAt(routine.lastRunAt!, options)}${failed}`;
}
