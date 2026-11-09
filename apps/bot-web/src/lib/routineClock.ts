/**
 * `~/lib/routineClock`: routines on the owner's clock (docs/hld/routine-proposals.md). The
 * launcher keeps the install's time zone and each routine's wall time and zone (`GET
 * /v1/routines/clock`), because T3 runs fixed-time routines on the server's wall clock.
 *
 *   useRoutineClock()        the launcher's clock (its stream's topic, live while shown);
 *                            the first browser to see no install zone saves its own
 *   installZone(info)        the install's zone, else this browser's
 *   saveRoutine(input)       create or edit a routine on its own clock: T3's schedule converted
 *                            (bot-kit `t3ScheduleFor`), then its record saved with the launcher
 *   forgetRoutineClock(id)   a deleted routine's record
 *
 * The dialog and the chat's proposal cards both save through `saveRoutine`, so a proposal gets
 * exactly what a routine typed into the form gets.
 */
import { routineInput, t3ScheduleFor, type RoutineDraft, type RoutineTarget, type RoutineWhen } from "@open-bots/bot-kit/routines";
import type { RoutineClockInfo } from "@open-bots/bot-kit/control";
import type { RoutineView } from "@open-bots/t3-adapter";
import { useEffect } from "react";

import { t3 } from "../connection/client";
import { launcherControlClient, useLauncherControl } from "../connection/control";
import { applyTopic, peekTopic, refreshTopic, useLauncherTopic, type Resource } from "../connection/launcherEvents";
import { routineClockTopic } from "../connection/launcherTopics";
import { runCommand } from "./commands";
import { ownChipSchedule } from "./routineChips";
import { recordRoutineCreated } from "./routineLog";

export type ClockState =
  | { readonly status: "no-control" }
  | { readonly status: "loading"; readonly value: RoutineClockInfo | null }
  | { readonly status: "ready"; readonly value: RoutineClockInfo }
  | { readonly status: "error"; readonly value: RoutineClockInfo | null; readonly error: string };

const LOADING: ClockState = { status: "loading", value: null };

function clockState(resource: Resource<RoutineClockInfo>): ClockState {
  switch (resource.status) {
    case "no-control":
    case "ready":
      return resource;
    case "loading":
      return LOADING;
    case "error":
      return { status: "error", value: resource.value, error: resource.error };
  }
}

const valueOf = (current: ClockState) => ("value" in current ? current.value : null);
/** The clock as last known, outside React. */
const current = (): ClockState => clockState(peekTopic(routineClockTopic, true));

/** This browser's zone. */
export const browserTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** The install's zone (the owner's), else this browser's. */
export const installZone = (info: RoutineClockInfo | null): string => info?.timeZone ?? browserTimeZone();

export const refreshRoutineClock = (): Promise<void> => refreshTopic(routineClockTopic, true);

/** Launchers this page offered its zone to (once each). */
const zoneOffered = new Set<string>();

/**
 * The launcher's clock, live on its stream while shown. With no install zone yet, this browser's
 * is the owner's (once per launcher and page); a phone never sets it (the launcher keeps routines'
 * settings for the computer).
 */
export function useRoutineClock(): ClockState {
  const control = useLauncherControl();
  const state = clockState(useLauncherTopic(routineClockTopic, true, control));
  const unzoned = state.status === "ready" && state.value.timeZone === null;
  useEffect(() => {
    if (!unzoned || control === null || control.device) return;
    const key = `${control.environmentId} ${control.url}`;
    if (zoneOffered.has(key)) return;
    zoneOffered.add(key);
    void launcherControlClient(control)
      ?.setRoutineZone(browserTimeZone())
      .then((saved) => {
        if (saved.ok) applyTopic(routineClockTopic, true, saved.value, control);
      });
  }, [unzoned, control]);
  return state;
}

/** The install's zone, saved (Settings). */
export async function setInstallZone(timeZone: string): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const client = launcherControlClient();
  if (client === null) return { ok: false, error: "Pair with this server's launcher to set it." };
  const saved = await client.setRoutineZone(timeZone);
  if (!saved.ok) return { ok: false, error: saved.error };
  applyTopic(routineClockTopic, true, saved.value);
  return { ok: true };
}

export interface SaveRoutineInput {
  readonly slug: string;
  readonly target: RoutineTarget;
  /** A checked draft (`checkDraft`) and its schedule on its own clock. */
  readonly draft: RoutineDraft;
  readonly when: RoutineWhen;
  readonly zone: string;
  /** null: create. */
  readonly id?: string | undefined;
  /** "proposal:<itemId>:<n>": the card it came from. */
  readonly source?: string | null;
  /** "Catch up on start" (daily routines only; off unless set): a slot missed while the computer was off runs once at the launcher's start. */
  readonly catchUp?: boolean;
}

export type SaveRoutineResult = { readonly ok: true; readonly value: RoutineView; readonly warning: string | null } | { readonly ok: false; readonly error: string };

/** Whether routines can be saved on their own clock now (the launcher's clock read); else why not. */
export function clockReadiness(current: ClockState): string | null {
  if (current.status === "ready" || (current.status === "error" && current.value !== null)) return null;
  if (current.status === "no-control") return "Pair with this server's launcher to create routines here.";
  if (current.status === "error") return `This install's routine clock can't be read: ${current.error}`;
  return "Reading this install's routine clock…";
}

/**
 * Creates or edits a routine on its own clock, in an order that never leaves a routine running
 * without its record (a once reminder without one would repeat): the T3 row is written PAUSED, then
 * the launcher's record, then the row is resumed when it should run. A create that fails after its
 * row exists deletes the row; an edit that fails stays paused and says so. Needs the launcher's
 * clock read (`clockReadiness`).
 */
export async function saveRoutine(input: SaveRoutineInput): Promise<SaveRoutineResult> {
  const known = current();
  const info = valueOf(known);
  const client = launcherControlClient();
  const notReady = clockReadiness(known);
  if (info === null || client === null || notReady !== null) return { ok: false, error: notReady ?? "Pair with this server's launcher to create routines here." };
  const schedule = t3ScheduleFor(input.when, input.zone, info.serverTimeZone, Date.now());
  if (schedule === null) return { ok: false, error: input.when.kind === "once" ? "Pick a time at least a minute from now." : "That time can't be read." };
  const { environmentId } = input.target;
  const creating = input.id === undefined;
  const written = await runCommand(t3.routines.upsert, routineInput({ ...input.draft, enabled: false }, schedule, input.target, input.id));
  if (!written.ok) return { ok: false, error: written.error };
  const id = written.value.id;
  const undo = async () => {
    if (creating) await runCommand(t3.routines.remove, { environmentId, id });
  };
  const saved = await client.putRoutineClock(id, {
    botId: input.slug,
    timeZone: input.zone,
    when: input.when,
    source: input.source ?? null,
    baseRunCount: written.value.runCount,
    wrote: schedule.type === "daily" ? { timeOfDay: schedule.timeOfDay, weekdays: schedule.weekdays ?? null } : schedule.type === "interval" ? { everyMs: schedule.everyMs } : null,
    catchUp: input.when.kind === "daily" && input.catchUp === true,
  });
  if (!saved.ok) {
    await undo();
    return { ok: false, error: creating ? `Not created: the launcher didn't keep its time (${saved.error}).` : `Saved paused: the launcher didn't keep its time (${saved.error}). Save again to resume it.` };
  }
  applyTopic(routineClockTopic, true, saved.value);
  let value = written.value;
  if (input.draft.enabled) {
    const resumed = await runCommand(t3.routines.setEnabled, { environmentId, id, enabled: true });
    if (!resumed.ok) {
      if (creating) {
        await undo();
        void forgetRoutineClock(id);
        return { ok: false, error: `Not created: it couldn't be started (${resumed.error}).` };
      }
      return { ok: false, error: `Saved paused: it couldn't be resumed (${resumed.error}).` };
    }
    value = resumed.value;
  }
  // The chat's "Created routine" chip says it as the owner meant it (a daily one on the owner's clock, not the server's).
  if (creating) recordRoutineCreated(environmentId, value, [], ownChipSchedule(input.when, input.zone, browserTimeZone()));
  return { ok: true, value, warning: null };
}

/**
 * A proposal card's create, claimed with the launcher first so two tabs never create it twice:
 * "created" when its routine already exists (its id), "claimed" while another tab is on it.
 */
export async function createFromCard(input: SaveRoutineInput & { readonly source: string }): Promise<SaveRoutineResult | { readonly ok: false; readonly error: string; readonly code: "created" | "claimed"; readonly existingId: string | null }> {
  const client = launcherControlClient();
  if (client === null) return { ok: false, error: "Pair with this server's launcher to create routines here." };
  const claim = await client.claimProposal(input.source);
  if (!claim.ok) {
    if (claim.code === "created" || claim.code === "claimed") {
      void refreshRoutineClock();
      return { ok: false, code: claim.code, existingId: claim.code === "created" ? (claim.reason ?? null) : null, error: claim.code === "created" ? "This card already created its routine." : "Another tab is creating it." };
    }
    return { ok: false, error: claim.error };
  }
  const result = await saveRoutine(input);
  if (!result.ok) void client.releaseProposal(input.source);
  return result;
}

/** A deleted routine's record (best effort: a leftover is forgotten by the worker anyway). */
export async function forgetRoutineClock(id: string): Promise<void> {
  const client = launcherControlClient();
  if (client === null) return;
  const result = await client.deleteRoutineClock(id);
  if (result.ok) applyTopic(routineClockTopic, true, result.value);
}
