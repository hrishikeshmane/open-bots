/**
 * Starter routines (BotSpec, portable) ↔ T3 scheduled tasks (the adapter's RoutineInput /
 * RoutineView). Created routines are ALWAYS paused: the spec has no way to say otherwise, and
 * nothing here takes an `enabled` flag.
 */
import type { RoutineInput, RoutineView } from "@open-bots/t3-adapter/types";

import { scheduleClock } from "../chat/schedule.ts";

import {
  isoToT3Weekdays,
  MIN_SPEC_ROUTINE_INTERVAL_MS,
  slugify,
  t3ToIsoWeekdays,
  uniqueSlug,
  type IsoWeekday,
  type RoutineSpec,
  type T3Weekday,
} from "../domain/index.ts";

export type T3RoutineSchedule = RoutineInput["schedule"];

/** A starter routine ready for `t3.bots.create` (bound to the home thread, paused). */
export interface RoutinePlan {
  /** RoutineSpec.id: BotState.routines maps it to the T3 task. */
  readonly key: string;
  readonly title: string;
  readonly prompt: string;
  readonly schedule: T3RoutineSchedule;
}

/** A routine that can't become a T3 task in this version, and why. */
export interface SkippedRoutine {
  readonly key: string;
  readonly title: string;
  readonly reason: string;
}

/** The T3 schedule for a spec schedule; null for webhooks (their URL and secret are minted when enabled). */
export function toT3Schedule(schedule: RoutineSpec["schedule"]): T3RoutineSchedule | null {
  switch (schedule.type) {
    case "interval":
      return { type: "interval", everyMs: schedule.everyMs };
    case "fixed_time": {
      const weekdays = isoToT3Weekdays(schedule.weekdays);
      return weekdays === undefined ? { type: "daily", timeOfDay: schedule.timeOfDay } : { type: "daily", timeOfDay: schedule.timeOfDay, weekdays };
    }
    case "webhook":
      return null;
  }
}

/** Why a webhook starter routine is left out: OpenBots can't create one (its dialog edits timed ones only). */
export const WEBHOOK_SKIPPED = "Not added: OpenBots can't create webhook routines yet.";

/** Splits starter routines into what gets created (paused) and what is skipped, with reasons. */
export function planRoutines(routines: ReadonlyArray<RoutineSpec>): {
  readonly create: ReadonlyArray<RoutinePlan>;
  readonly skipped: ReadonlyArray<SkippedRoutine>;
} {
  const create: Array<RoutinePlan> = [];
  const skipped: Array<SkippedRoutine> = [];
  for (const routine of routines) {
    const schedule = toT3Schedule(routine.schedule);
    if (schedule === null) {
      // The routine dialog can't create a webhook routine yet (research 18 bug 2): say so, point nowhere.
      skipped.push({ key: routine.id, title: routine.title, reason: WEBHOOK_SKIPPED });
    } else {
      create.push({ key: routine.id, title: routine.title, prompt: routine.prompt, schedule });
    }
  }
  return { create, skipped };
}

/**
 * A live T3 routine back as a portable RoutineSpec (for export). Intervals under the spec floor
 * (5 minutes) are raised to it; one-time and unknown triggers are skipped (a portable spec has no
 * one-shot schedule). `id` keeps the starter routine's
 * id when BotState knows which one it came from.
 */
export function toRoutineSpec(view: Pick<RoutineView, "title" | "prompt" | "schedule">, id: string): RoutineSpec | null {
  const base = { id, title: view.title.trim().slice(0, 120) || "Routine", prompt: view.prompt.trim().slice(0, 8_000) };
  if (base.prompt === "") return null;
  switch (view.schedule.type) {
    case "interval":
      return { ...base, schedule: { type: "interval", everyMs: Math.max(MIN_SPEC_ROUTINE_INTERVAL_MS, view.schedule.everyMs) } };
    case "daily": {
      const weekdays = view.schedule.weekdays === null ? undefined : t3ToIsoWeekdays(view.schedule.weekdays as ReadonlyArray<T3Weekday>);
      return {
        ...base,
        schedule: weekdays === undefined || weekdays.length === 0 || weekdays.length === 7
          ? { type: "fixed_time", timeOfDay: view.schedule.timeOfDay }
          : { type: "fixed_time", timeOfDay: view.schedule.timeOfDay, weekdays: [...weekdays] },
      };
    }
    case "webhook":
      return { ...base, schedule: { type: "webhook" } };
    case "once":
    case "unknown":
      return null;
  }
}

/**
 * The routines to export for a Bot: its live T3 routines (as edited by the owner), each under
 * the starter id BotState mapped it to, or a fresh id from its title; then starter routines
 * that no longer have a live task are dropped (the owner deleted them). A one-time reminder is left
 * out: a portable spec has no one-shot schedule. `once` names the routine clock's once routines,
 * for a row an earlier build kept as an interval (it would repeat on import).
 */
export function exportRoutines(
  live: ReadonlyArray<Pick<RoutineView, "id" | "title" | "prompt" | "schedule">>,
  bindings: Readonly<Record<string, { readonly scheduledTaskId: string }>>,
  once: ReadonlySet<string> = new Set(),
): ReadonlyArray<RoutineSpec> {
  const byTask = new Map(Object.entries(bindings).map(([key, binding]) => [binding.scheduledTaskId, key]));
  const used = new Set<string>();
  const specs: Array<RoutineSpec> = [];
  for (const routine of live) {
    if (once.has(routine.id)) continue;
    const id = byTask.get(routine.id) ?? uniqueSlug(slugify(routine.title), used);
    if (used.has(id)) continue;
    const spec = toRoutineSpec(routine, id);
    if (spec === null) continue;
    used.add(id);
    specs.push(spec);
  }
  return specs.slice(0, 32);
}

const DAY_NAMES: Readonly<Record<IsoWeekday, string>> = { 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat", 7: "Sun" };
const EVERY_DAY_NAMES: Readonly<Record<IsoWeekday, string>> = {
  1: "Mondays",
  2: "Tuesdays",
  3: "Wednesdays",
  4: "Thursdays",
  5: "Fridays",
  6: "Saturdays",
  7: "Sundays",
};

function every(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes % (24 * 60) === 0) return minutes === 24 * 60 ? "Every day" : `Every ${minutes / (24 * 60)} days`;
  if (minutes % 60 === 0) return minutes === 60 ? "Every hour" : `Every ${minutes / 60} hours`;
  return `Every ${minutes} minutes`;
}

/**
 * "Weekdays at 7:30 AM", "Mondays at 9:00 AM", "Every 2 hours", "On a webhook": the time as the
 * routines pane and the week write it (chat `scheduleClock`), never the file's 24-hour "07:30"
 * (v0.5 QA: the sharing screens said 24-hour while everything else said 12-hour).
 */
export function describeSchedule(schedule: RoutineSpec["schedule"], locale?: string): string {
  switch (schedule.type) {
    case "interval":
      return every(schedule.everyMs);
    case "webhook":
      return "On a webhook";
    case "fixed_time": {
      const days = schedule.weekdays === undefined ? [] : [...new Set(schedule.weekdays)].toSorted((a, b) => a - b);
      const when = `at ${scheduleClock(schedule.timeOfDay, locale) ?? schedule.timeOfDay}`;
      if (days.length === 0 || days.length === 7) return `Daily ${when}`;
      if (days.join(",") === "1,2,3,4,5") return `Weekdays ${when}`;
      if (days.join(",") === "6,7") return `Weekends ${when}`;
      if (days.length === 1) return `${EVERY_DAY_NAMES[days[0]!]} ${when}`;
      return `${days.map((day) => DAY_NAMES[day]).join(", ")} ${when}`;
    }
  }
}
