/**
 * The starter routine offer (dogfood day one): a Bot made from a template gets its routines PAUSED
 * (the adapter's create, imports too), and the one its template marks `suggestEnable` is offered in
 * its home chat as one scripted row, "Morning brief is ready · Turn on / Not now". OpenBots' own
 * words, never a model turn. Turn on saves it through the routine dialog's path (bot-web
 * `saveRoutine`: on the owner's clock, the same checks); Not now goes in the offer ledger
 * (BotState.offers) as `dismissed`, so it never comes back (a star doesn't bring it back either).
 *
 * Pure: bot-web reads the routines and shows the row (features/chat/StarterOffer.tsx).
 */
import type { BotSpec, BotState, RoutineSpec } from "../domain/index.ts";
import { isoToT3Weekdays } from "../domain/index.ts";
import type { RoutineWhen } from "../routines/clock.ts";
import { offerMark } from "./primary.ts";

/** The routine's offer id in the ledger (BotState.offers, a kebab-case id of at most 48): one per starter routine. */
export const starterOfferId = (routineId: string): string => `starter-${routineId}`.slice(0, 48).replace(/-+$/, "");

/** The row's words, exactly. */
export const STARTER_OFFER_COPY = {
  ready: (title: string) => `${title} is ready`,
  on: (title: string) => `${title} is on`,
  turnOn: "Turn on",
  turningOn: "Turning on…",
  notNow: "Not now",
  open: "Open",
} as const;

export interface StarterOffer {
  /** The spec's routine id (`morning-brief`). */
  readonly routineId: string;
  /** Its T3 task (BotState.routines). */
  readonly taskId: string;
  readonly title: string;
  /** Its schedule on the owner's clock, as the template meant it (a webhook routine is never offered). */
  readonly when: RoutineWhen;
  /** The template's time zone hint, if it names one. */
  readonly zone: string | null;
}

/** A starter routine's schedule as the template meant it, on the owner's clock (a webhook has none). */
export function starterWhen(schedule: RoutineSpec["schedule"]): RoutineWhen | null {
  switch (schedule.type) {
    case "fixed_time":
      return { kind: "daily", time: schedule.timeOfDay, weekdays: isoToT3Weekdays(schedule.weekdays) ?? null };
    case "interval":
      return { kind: "every", minutes: Math.max(1, Math.round(schedule.everyMs / 60_000)) };
    case "webhook":
      return null;
  }
}

/**
 * The starter routine to offer in a Bot's home chat, or null: the Bot came from a template (its
 * hello comes first in the chat, FLOW-WALK A23), the routine is marked `suggestEnable`, its task exists and is
 * still paused, and the owner hasn't answered its offer. The first in the template's order; one at
 * a time.
 */
export function starterOffer(input: {
  readonly spec: Pick<BotSpec, "starterRoutines">;
  readonly state: Pick<BotState, "install" | "routines" | "offers" | "intro">;
  /** The Bot's tasks as T3 lists them now. */
  readonly tasks: ReadonlyArray<{ readonly id: string; readonly enabled: boolean }>;
}): StarterOffer | null {
  const { spec, state } = input;
  // A pending intro no longer holds it (D54): a new Bot's hello is OpenBots' own, shown at once, and
  // its intro stays "pending" for good, so the offer follows the hello in the chat.
  if (state.install.source.kind !== "template") return null;
  for (const routine of spec.starterRoutines) {
    if (routine.suggestEnable !== true) continue;
    const taskId = state.routines[routine.id]?.scheduledTaskId;
    if (taskId === undefined) continue;
    const task = input.tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined || task.enabled) continue;
    if (offerMark(state, starterOfferId(routine.id)) !== null) continue;
    const when = starterWhen(routine.schedule);
    if (when === null) continue;
    return { routineId: routine.id, taskId, title: routine.title, when, zone: routine.schedule.type === "fixed_time" ? (routine.schedule.timezone ?? null) : null };
  }
  return null;
}

/**
 * Why Turn on can't save the routine now, or null: the same checks a routine card and the dialog
 * make (a phone can't change routines, no home chat or model, a model this host lacks, the
 * launcher's clock not read, the cap's pause today, an interval past the cap alone).
 */
export function starterTurnOnBlock(input: {
  readonly phone: boolean;
  readonly hasTarget: boolean;
  readonly modelProblem: string | null;
  /** `clockReadiness`: why the launcher's routine clock can't be used yet, or null. */
  readonly clockProblem: string | null;
  /** The Bot's cap on automatic work (runs a day) and today's pause, once read; null while reading. */
  readonly limits: { readonly cap: number; readonly paused: boolean } | null;
  readonly perDay: number;
}): string | null {
  if (input.phone) return "Turn it on on your computer: a phone can't change routines.";
  if (!input.hasTarget) return "This Bot has no home chat or model yet, so it can't have routines.";
  if (input.modelProblem !== null) return input.modelProblem;
  if (input.clockProblem !== null) return input.clockProblem;
  if (input.limits === null) return "Reading this Bot's cap on automatic work…";
  if (input.limits.paused) return `This Bot reached its cap of ${input.limits.cap} ${input.limits.cap === 1 ? "run" : "runs"} today, so its routines are paused. Turn this on after midnight, or raise the cap in its details.`;
  if (input.perDay > input.limits.cap) return `It would run ${input.perDay} times a day, more than this Bot's cap of ${input.limits.cap}. Change it in its details, or raise the cap.`;
  return null;
}
