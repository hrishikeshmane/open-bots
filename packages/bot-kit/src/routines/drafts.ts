/**
 * The routine form: a draft the UI edits, its checks, and the RoutineInput it becomes. A Bot's
 * routine runs in the Bot's home thread, there in a new agent session each time (`fresh-session`:
 * T3's `fresh_session`), or in a fresh chat of the Bot each time (`fresh-chat`: T3's thread-less
 * task, docs/hld/side-chats.md), Supervised (the adapter sets the runtime mode),
 * on the Bot's current model. T3's own floor for intervals is one minute; the form asks for at
 * least 15 (F2's spec lint warns below that: every run is a full turn), but lets an existing
 * routine keep the shorter interval it already has.
 */
import type { EnvironmentId, ModelRef, ProjectId, RoutineInput, RoutineView, ThreadId } from "@open-bots/t3-adapter/types";

import { T3_MIN_INTERVAL_MS } from "../domain/routines.ts";
import { maintenancePromptProblem } from "../chat/maintenance.ts";
import { onceInstant, onceSchedule, runsPerDay, type RoutineClockEntry, type RoutineWhen } from "./clock.ts";
import { cleanRoutineTitle } from "./titles.ts";

export type RoutineCadence = "daily" | "interval" | "once";

/**
 * Where each run goes: the home chat with everything said there (`home`); the home chat, but each
 * run in a new agent session (`fresh-session`: a short context, so cheaper; what the chat says next
 * carries on from that run); or a new chat of the Bot each time (`fresh-chat`).
 */
export type RoutineRunsIn = "home" | "fresh-session" | "fresh-chat";

export interface RoutineDraft {
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly cadence: RoutineCadence;
  /** 24-hour "HH:MM" on the server's clock. */
  readonly time: string;
  /** T3 weekdays (0 = Sunday … 6 = Saturday); empty = every day. */
  readonly weekdays: ReadonlyArray<number>;
  /** Interval length, in `everyUnit`s. */
  readonly every: number;
  readonly everyUnit: "minutes" | "hours";
  /** Once: the wall time it runs at, `YYYY-MM-DDTHH:MM` in the routine's zone ("" until picked). */
  readonly at: string;
  /** Absent: `home`. */
  readonly runsIn?: RoutineRunsIn;
}

export const NEW_ROUTINE_DRAFT: RoutineDraft = Object.freeze({
  title: "",
  prompt: "",
  enabled: true,
  cadence: "daily",
  time: "09:00",
  weekdays: Object.freeze([1, 2, 3, 4, 5]) as ReadonlyArray<number>,
  every: 1,
  everyUnit: "hours",
  at: "",
});

export const MAX_ROUTINE_TITLE = 120;
/** The form's interval floor (F2's spec lint warns below it). */
export const MIN_FORM_INTERVAL_MS = 15 * 60_000;
export const MAX_ROUTINE_PROMPT = 8_000;

const pad = (value: number) => String(value).padStart(2, "0");

/** The form for an existing routine, or null when its trigger can't be edited here (webhook, unknown). */
export function draftFromRoutine(routine: Pick<RoutineView, "title" | "prompt" | "enabled" | "schedule"> & Partial<Pick<RoutineView, "threadId" | "threadMode">>): RoutineDraft | null {
  const runsIn = routineRunsIn(routine);
  const base = { title: cleanRoutineTitle(routine.title), prompt: routine.prompt, enabled: routine.enabled, ...(runsIn === "home" ? {} : { runsIn }) };
  if (routine.schedule.type === "daily") {
    const match = /^(\d{1,2}):(\d{2})$/.exec(routine.schedule.timeOfDay.trim());
    const time = match ? `${pad(Number(match[1]))}:${match[2]}` : routine.schedule.timeOfDay;
    const days = routine.schedule.weekdays ?? [];
    return { ...NEW_ROUTINE_DRAFT, ...base, cadence: "daily", time, weekdays: days.length === 7 ? [] : [...new Set(days)].toSorted((a, b) => a - b) };
  }
  if (routine.schedule.type === "interval") {
    const minutes = Math.max(1, Math.round(routine.schedule.everyMs / 60_000));
    const hours = minutes % 60 === 0;
    return { ...NEW_ROUTINE_DRAFT, ...base, cadence: "interval", every: hours ? minutes / 60 : minutes, everyUnit: hours ? "hours" : "minutes" };
  }
  return null;
}

/** Where a stored routine's runs go (a routine with no thread runs in a new chat each time). */
export function routineRunsIn(routine: Partial<Pick<RoutineView, "threadId" | "threadMode">>): RoutineRunsIn {
  if (routine.threadId === null || routine.threadMode === "new_thread") return "fresh-chat";
  return routine.threadMode === "fresh_session" ? "fresh-session" : "home";
}

/** The form for a routine on its own clock (the launcher's record, or a proposal). */
export function draftFromWhen(base: { readonly title: string; readonly prompt: string; readonly enabled: boolean }, when: RoutineWhen): RoutineDraft {
  const draft = { ...NEW_ROUTINE_DRAFT, title: cleanRoutineTitle(base.title), prompt: base.prompt, enabled: base.enabled };
  switch (when.kind) {
    case "daily":
      return { ...draft, cadence: "daily", time: when.time, weekdays: when.weekdays ?? [] };
    case "every": {
      const hours = when.minutes % 60 === 0;
      return { ...draft, cadence: "interval", every: hours ? when.minutes / 60 : when.minutes, everyUnit: hours ? "hours" : "minutes" };
    }
    case "once":
      return { ...draft, cadence: "once", at: when.at };
  }
}

export type DraftField = "title" | "prompt" | "time" | "weekdays" | "every" | "at";

export type DraftCheck =
  | {
      readonly ok: true;
      /** T3's schedule on a server in the routine's own zone (clock.ts `t3ScheduleFor` converts for another). */
      readonly schedule: RoutineInput["schedule"];
      /** The schedule on the routine's clock, zone-free (what the launcher's routine clock keeps). */
      readonly when: RoutineWhen;
    }
  | { readonly ok: false; readonly errors: Readonly<Partial<Record<DraftField, string>>> };

/** A once routine runs within a year. */
const ONCE_MAX_MS = 366 * 86_400_000;

/**
 * The schedule T3 will accept, or what to fix (one message per field). `keepEveryMs`: the
 * routine's current interval, which may stay even under the form's floor. A once draft needs the
 * routine's zone and now (`timeZone`, `nowMs`).
 */
export function checkDraft(draft: RoutineDraft, options: { readonly keepEveryMs?: number; readonly timeZone?: string; readonly nowMs?: number } = {}): DraftCheck {
  const errors: Partial<Record<DraftField, string>> = {};
  const title = cleanRoutineTitle(draft.title);
  if (title === "") errors.title = "Give it a name.";
  else if (title.length > MAX_ROUTINE_TITLE) errors.title = `Keep the name under ${MAX_ROUTINE_TITLE} characters.`;
  if (draft.prompt.trim() === "") errors.prompt = "Say what it should do each time.";
  else if (draft.prompt.length > MAX_ROUTINE_PROMPT) errors.prompt = `Keep the prompt under ${MAX_ROUTINE_PROMPT.toLocaleString("en-US")} characters.`;
  // `/compact` as a prompt would summarise the chat on a timer (chat/maintenance.ts).
  else if (maintenancePromptProblem(draft.prompt) !== null) errors.prompt = maintenancePromptProblem(draft.prompt)!;
  let schedule: RoutineInput["schedule"] | null = null;
  let when: RoutineWhen | null = null;
  if (draft.cadence === "once") {
    const zone = options.timeZone ?? "UTC";
    // A once draft is checked against the caller's now (bot-kit takes time as input): without it nothing passes.
    const nowMs = options.nowMs ?? Number.NaN;
    const atMs = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(draft.at) ? onceInstant(draft.at, zone) : null;
    const once = atMs === null ? null : onceSchedule(atMs, nowMs);
    if (atMs === null) errors.at = "Pick a day and a time.";
    else if (once === null) errors.at = "Pick a time at least a minute from now.";
    else if (atMs - nowMs > ONCE_MAX_MS) errors.at = "Pick a time within a year.";
    else {
      schedule = once;
      when = { kind: "once", at: draft.at };
    }
  } else if (draft.cadence === "daily") {
    const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(draft.time.trim());
    if (!match) errors.time = "Use a 24-hour time like 07:30.";
    const days = [...new Set(draft.weekdays)].filter((day) => Number.isInteger(day) && day >= 0 && day <= 6).toSorted((a, b) => a - b);
    if (draft.weekdays.length > 0 && days.length === 0) errors.weekdays = "Pick at least one day.";
    if (match) {
      const timeOfDay = `${pad(Number(match[1]))}:${match[2]}`;
      // Every day is T3's omitted weekdays.
      schedule = days.length === 0 || days.length === 7 ? { type: "daily", timeOfDay } : { type: "daily", timeOfDay, weekdays: days };
      when = { kind: "daily", time: timeOfDay, weekdays: days.length === 0 || days.length === 7 ? null : days };
    }
  } else {
    const minutes = draft.everyUnit === "hours" ? draft.every * 60 : draft.every;
    if (!Number.isFinite(minutes) || !Number.isInteger(draft.every)) errors.every = "Use a whole number.";
    // 0 and negative counts are whole numbers too: they are under the floor, like 1–14 minutes.
    else if (draft.every <= 0) errors.every = "Use at least 15 minutes: every run is a full turn.";
    else if (minutes * 60_000 < T3_MIN_INTERVAL_MS) errors.every = "Routines run at most once a minute.";
    else if (minutes * 60_000 < MIN_FORM_INTERVAL_MS && minutes * 60_000 !== options.keepEveryMs) errors.every = "Use at least 15 minutes: every run is a full turn.";
    else if (minutes > 31 * 24 * 60) errors.every = "Use at most 31 days.";
    else {
      schedule = { type: "interval", everyMs: minutes * 60_000 };
      when = { kind: "every", minutes };
    }
  }
  if (Object.keys(errors).length > 0 || schedule === null || when === null) return { ok: false, errors };
  return { ok: true, schedule, when };
}

/**
 * The cap's warning (the dialog's and the proposal cards'): a routine of `perDay` runs beside the
 * Bot's `others` takes it past `cap` automatic runs a day, so the cap pauses its routines once
 * they reach it. A warning, never a refusal. Null: within the cap.
 */
export function capWarning(perDay: number, others: number, cap: number): string | null {
  const total = perDay + others;
  if (total <= cap) return null;
  return others > 0 ? `With its other routines that's ${total} runs a day: the cap pauses them at ${cap}.` : `That's past this Bot's cap: the cap pauses its routines at ${cap}.`;
}

/** A routine's runs a day for the cap: on its own clock when the launcher keeps one (a once reminder is a T3 interval, but runs once). */
export function routineRunsPerDay(routine: Pick<RoutineView, "enabled" | "schedule">, entry: Pick<RoutineClockEntry, "when" | "state"> | null): number {
  if (!routine.enabled) return 0;
  if (entry !== null) return entry.when.kind === "once" ? (entry.state === "pending" ? 1 : 0) : runsPerDay(entry.when);
  if (routine.schedule.type === "interval") return Math.max(1, Math.floor((24 * 60) / Math.max(1, routine.schedule.everyMs / 60_000)));
  return routine.schedule.type === "daily" ? 1 : 0;
}

/**
 * How often an interval runs, as a hint under the field ("24 runs a day"), or null. With the Bot's
 * `cap` and its `others` routines' runs a day, past the cap it says so (`capWarning`).
 */
export function intervalHint(draft: RoutineDraft, limit?: { readonly cap: number; readonly others: number }): string | null {
  if (draft.cadence !== "interval") return null;
  const minutes = draft.everyUnit === "hours" ? draft.every * 60 : draft.every;
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes >= 24 * 60) return null;
  const perDay = Math.floor((24 * 60) / minutes);
  const hint = `${perDay} runs a day, each one a turn on the Bot's model`;
  const warning = limit === undefined ? null : capWarning(perDay, limit.others, limit.cap);
  return warning === null ? hint : `${hint}. ${warning}`;
}

/** Where a Bot's routine lives and what it runs on. */
export interface RoutineTarget {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly homeThreadId: ThreadId;
  readonly model: ModelRef;
}

const SCHEDULE_FIELDS = ["cadence", "time", "weekdays", "every", "everyUnit", "at"] as const;

/** Whether two drafts run at the same times (a routine's schedule is one thing: its fields go together). */
export const sameSchedule = (a: RoutineDraft, b: RoutineDraft): boolean => SCHEDULE_FIELDS.every((field) => JSON.stringify(a[field]) === JSON.stringify(b[field]));

/**
 * An open form over a routine that changed elsewhere: what was edited since `from` stays, the rest
 * is what the routine says now (`to`). `keepSchedule`: its time zone was edited here.
 */
export function rebaseDraft(draft: RoutineDraft, from: RoutineDraft, to: RoutineDraft, { keepSchedule = false }: { readonly keepSchedule?: boolean } = {}): RoutineDraft {
  const schedule = keepSchedule || !sameSchedule(draft, from) ? draft : to;
  const { runsIn: _runsIn, ...rest } = to;
  const runsIn = (draft.runsIn ?? "home") === (from.runsIn ?? "home") ? to.runsIn : draft.runsIn;
  return {
    ...rest,
    title: draft.title === from.title ? to.title : draft.title,
    prompt: draft.prompt === from.prompt ? to.prompt : draft.prompt,
    enabled: draft.enabled === from.enabled ? to.enabled : draft.enabled,
    cadence: schedule.cadence,
    time: schedule.time,
    weekdays: schedule.weekdays,
    every: schedule.every,
    everyUnit: schedule.everyUnit,
    at: schedule.at,
    ...(runsIn === undefined ? {} : { runsIn }),
  };
}

/** The adapter input for a checked draft (create without `id`, update with it). */
export function routineInput(draft: RoutineDraft, schedule: RoutineInput["schedule"], target: RoutineTarget, id?: string): RoutineInput {
  return {
    environmentId: target.environmentId,
    ...(id === undefined ? {} : { id }),
    title: cleanRoutineTitle(draft.title),
    prompt: draft.prompt.trim(),
    enabled: draft.enabled,
    schedule,
    projectId: target.projectId,
    // A fresh chat each time: T3 launches a new thread in the Bot's project (its folder) per run.
    threadId: draft.runsIn === "fresh-chat" ? null : target.homeThreadId,
    ...(draft.runsIn === "fresh-session" ? { freshSession: true } : {}),
    model: target.model,
  };
}

/**
 * The Bot's routines: every routine of its project (one bound elsewhere is still the Bot's, and
 * says so), soonest next run first, paused ones last.
 */
export function botRoutines<R extends Pick<RoutineView, "projectId" | "enabled" | "nextRunAt" | "title">>(routines: ReadonlyArray<R>, projectId: string): ReadonlyArray<R> {
  const at = (routine: R) => (routine.nextRunAt ? Date.parse(routine.nextRunAt) : Number.POSITIVE_INFINITY);
  return routines
    .filter((routine) => routine.projectId === projectId)
    .toSorted((a, b) => Number(b.enabled) - Number(a.enabled) || at(a) - at(b) || a.title.localeCompare(b.title));
}
