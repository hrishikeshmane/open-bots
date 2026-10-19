/**
 * "Catch up on start" (v0.5 I3): a daily routine whose slot passed while the computer was off runs
 * once when the launcher starts, if its owner turned that on for it. Off by default; the launcher
 * keeps the switch in the routine's clock record (`RoutineClockEntry.catchUp`).
 *
 * A routine catches up when, at one of the launcher's looks in the first minutes after it started:
 *   - its switch is on, it is enabled and daily, and nothing of it is running;
 *   - T3 skipped its newest slot (`missedRun` on the launcher's word: its zone, and since when it
 *     saw the routine armed, so a pause over the slot is never a miss);
 *   - it is more than 12 hours behind: it last ran (or, never run, was armed) over 12 hours ago, so
 *     a Run now before the slot or a run just before the computer went off doesn't run it twice;
 *   - its next slot is more than 2 hours off: a catch-up just before it would run it twice in a row
 *     (T3 fires the next slot anyway);
 *   - it hasn't caught up since this start (the launcher keeps that in memory: at most once per
 *     routine per start), and the Bot has room under today's cap: a catch-up is automatic work,
 *     counted like a routine fire, never past the cap and never while the limit has paused it.
 * The launcher fires it with T3's Run now and records the run as a catch-up (automatic), so the
 * cap counts it. Pure.
 */
import type { RoutineView } from "@open-bots/t3-adapter/types";

import { epochOf } from "../chat/format.ts";
import type { RoutineClockEntry } from "./clock.ts";
import { missedRun } from "./timing.ts";

/** Behind by more than this: it catches up. */
export const CATCH_UP_AFTER_MS = 12 * 3_600_000;
/**
 * How long after its start the launcher still catches up: T3 marks a slot skipped only on its first
 * poll after it starts, and the worker's first look comes 5 s in.
 */
export const CATCH_UP_WINDOW_MS = 10 * 60_000;
/** A next slot this close: no catch-up, the slot is the run. */
export const CATCH_UP_NOT_BEFORE_NEXT_MS = 2 * 3_600_000;

export type CatchUpRow = Pick<RoutineView, "id" | "enabled" | "schedule" | "nextRunAt" | "lastRunAt" | "lastRunStatus" | "createdAt">;

export interface CatchUp {
  readonly id: string;
  /** The newest slot it missed (ISO). */
  readonly dueAt: string;
  /** Slots it missed since it last ran, up to a week back. */
  readonly count: number;
}

export interface CatchUpOptions {
  readonly nowMs: number;
  /** The launcher's (the server's) zone. */
  readonly serverZone: string;
  /** The routine clock's records: the switch. */
  readonly entries: Readonly<Record<string, Pick<RoutineClockEntry, "catchUp" | "when">>>;
  /** When the launcher saw each routine armed (the limits ledger's `seen`). */
  readonly armedSince: Readonly<Record<string, string | null>>;
  /** Routines that caught up since this start. */
  readonly done: ReadonlySet<string>;
  /** How many more automatic runs the Bot's cap allows today. */
  readonly room: number;
  /** "Behind by more than": 12 hours (a dev launcher's QA may shorten it). */
  readonly afterMs?: number;
}

/** Whether a routine is more than 12 hours behind: its last run, else when it was armed (or made). */
export function behindLongEnough(row: Pick<CatchUpRow, "lastRunAt" | "createdAt">, armedSince: string | null | undefined, nowMs: number, afterMs = CATCH_UP_AFTER_MS): boolean {
  const last = epochOf(row.lastRunAt) ?? Math.max(epochOf(row.createdAt) ?? 0, epochOf(armedSince) ?? 0);
  return nowMs - last > afterMs;
}

/** The routines to run once now, oldest miss first, at most `room` of them. */
export function catchUpsDue(rows: ReadonlyArray<CatchUpRow>, options: CatchUpOptions): ReadonlyArray<CatchUp> {
  if (options.room <= 0) return [];
  const due: Array<CatchUp> = [];
  for (const row of rows) {
    const entry = options.entries[row.id];
    if (entry?.catchUp !== true || entry.when.kind !== "daily" || options.done.has(row.id)) continue;
    if (!row.enabled || row.schedule.type !== "daily" || row.lastRunStatus === "running") continue;
    const armed = options.armedSince[row.id];
    if (typeof armed !== "string") continue;
    const missed = missedRun(row, { nowMs: options.nowMs, serverTimeZone: options.serverZone, armedSince: armed });
    if (missed === null || !behindLongEnough(row, armed, options.nowMs, options.afterMs)) continue;
    const next = epochOf(row.nextRunAt);
    if (next !== null && next - options.nowMs < CATCH_UP_NOT_BEFORE_NEXT_MS) continue;
    due.push({ id: row.id, dueAt: missed.dueAt, count: missed.count });
  }
  return due.toSorted((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt) || a.id.localeCompare(b.id)).slice(0, options.room);
}
