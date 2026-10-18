/**
 * The routine chip history of each thread in this browser (bot-kit `RoutineLog`, QA-016): a
 * routine's title and schedule as first seen, and each routine run's title, so renaming or
 * deleting a routine never rewrites the chat's chips. localStorage `openbots.routineLog.v1:<env>/<thread>`;
 * the chat records what it sees, the routine form records what it created (after any shift).
 */
import {
  EMPTY_ROUTINE_LOG,
  parseRoutineLog,
  replaceRoutineSnapshot,
  updateRoutineLog,
  type RoutineLog,
} from "@open-bots/bot-kit/chat";
import { routineZones } from "@open-bots/bot-kit/routines";
import type { RoutineView } from "@open-bots/t3-adapter";
import { useCallback, useSyncExternalStore } from "react";

const PREFIX = "openbots.routineLog.v1:";
const cache = new Map<string, RoutineLog>();
const listeners = new Set<() => void>();

const keyOf = (environmentId: string, threadId: string) => `${PREFIX}${environmentId}/${threadId}`;

function read(key: string): RoutineLog {
  const cached = cache.get(key);
  if (cached) return cached;
  let log = EMPTY_ROUTINE_LOG;
  try {
    const raw = window.localStorage.getItem(key);
    log = raw ? parseRoutineLog(JSON.parse(raw)) : EMPTY_ROUTINE_LOG;
  } catch {
    log = EMPTY_ROUTINE_LOG;
  }
  cache.set(key, log);
  return log;
}

function write(key: string, log: RoutineLog): void {
  cache.set(key, log);
  try {
    window.localStorage.setItem(key, JSON.stringify(log));
  } catch {
    // Storage full or blocked: the history lasts for this session.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab recorded something: drop the cached copy and read it again.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(PREFIX)) {
      if (event.key === null) cache.clear();
      else cache.delete(event.key);
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useRoutineLog(environmentId: string, threadId: string): RoutineLog {
  const get = useCallback(() => read(keyOf(environmentId, threadId)), [environmentId, threadId]);
  return useSyncExternalStore(subscribe, get, get);
}

const zoneOptions = () => ({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, nowMs: Date.now() });

/**
 * Records routines and routine runs the chat sees for the first time, with the zone each
 * routine's time is on as the server's routines show it now (no-op when nothing is new).
 * `allRoutines`: every routine on the server (they share its clock).
 */
export function observeRoutines(
  environmentId: string,
  threadId: string,
  allRoutines: ReadonlyArray<RoutineView>,
  runs: ReadonlyArray<{ readonly runId: string; readonly routineId: string }>,
): void {
  const key = keyOf(environmentId, threadId);
  const log = read(key);
  const { serverZone, zones } = routineZones(allRoutines, zoneOptions());
  const next = updateRoutineLog(log, { threadId, routines: allRoutines, runs, zones, ...(serverZone === undefined ? {} : { serverZone }) });
  if (next !== log) write(key, next);
}

/**
 * The routine form created `routine` (its final form, after any shift): that is what its chip
 * shows, with the zone its saved next run reveals (else the one already recorded).
 */
export function recordRoutineCreated(
  environmentId: string,
  routine: RoutineView,
  allRoutines: ReadonlyArray<RoutineView> = [],
  /** The routine on its own clock (~/lib/routineClock): its schedule as the owner meant it, and its zone when it isn't this browser's. */
  own?: { readonly schedule: unknown; readonly zone: string | null },
): void {
  if (routine.threadId === null) return;
  const key = keyOf(environmentId, routine.threadId);
  if (own) {
    write(key, replaceRoutineSnapshot(read(key), { ...routine, schedule: own.schedule as RoutineView["schedule"] }, own.zone));
    return;
  }
  const { zones } = routineZones([routine, ...allRoutines.filter((other) => other.id !== routine.id)], zoneOptions());
  write(key, replaceRoutineSnapshot(read(key), routine, zones.get(routine.id)));
}
