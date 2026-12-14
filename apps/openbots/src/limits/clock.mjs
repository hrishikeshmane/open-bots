// The routine clock (docs/hld/routine-proposals.md): what T3 can't keep about a routine, kept by
// the launcher next to the limits (<state>/control/limits/clock.json, 0600, read- and write-denied
// to Bots like the rest of control/):
//   timeZone            the install's time zone (the owner's; the first browser that sees none sets it)
//   routines[taskId]    a routine's wall time and zone, a once routine's state, the proposal
//                       card it came from, and its "Catch up on start" switch (`catchUp`, daily
//                       routines only, off unless sent: the limits worker reads it at its start)
//                       (bot-kit routines/clock.ts `RoutineClockEntry`)
// T3 runs fixed-time routines on the server's wall clock (this host's zone: the launcher runs it),
// so the limits worker applies bot-kit `clockActions` on each look: re-times a daily routine when
// DST (either zone's) moves its time on the server's clock, and records when a once routine (T3's
// own one-time schedule) ran or was paused past its time. A once routine an earlier build kept as
// an interval moves to T3's once (or is paused once it ran), so it never repeats. One occurrence
// a year can have no server time (a routine on another zone's clock landing on the second reading
// of this computer's repeated autumn hour): the row skips that day and the worker runs it itself
// at its instant, once, with T3's Run now (`clockActions` "run"; it wakes for it: `onWake`).
//
//   GET    /v1/routines/clock                  { version, serverTimeZone, timeZone, routines }
//   PUT    /v1/routines/clock {timeZone}       the install's zone
//   PUT    /v1/routines/clock/:taskId  entry   a routine's record (bot-web saves it with the routine)
//   DELETE /v1/routines/clock/:taskId          forget it (the routine was deleted, or edited elsewhere)
//   POST   /v1/routines/clock/claims {source}   claim a proposal card before creating its routine: one tab
//                                              at a time (409 `claimed`), never twice (409 `created`)
//   POST   /v1/routines/clock/claims/release {source}   a failed create gives the card back
import { markChanged } from "../control/changed.mjs";
import { GuardError, readManaged, writeManaged } from "../control/fsguard.mjs";
import { loadClockKit } from "./kit.mjs";
import { LIMITS_DIR } from "./store.mjs";

export const CLOCK_FILE = "clock.json";
const MAX_CLOCK_BYTES = 1024 * 1024;
const MAX_ROUTINES = 2_000;
// T3 makes them `scheduled-task:<uuid>` (ScheduledTaskService).
const TASK_ID = /^[A-Za-z0-9:_.-]{1,200}$/;
/** A claim lasts this long (a create that died mid-way frees its card by then). */
export const CLAIM_MS = 2 * 60_000;
const claims = new Map();

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** Occurrences this process ran itself (`<taskId> <dueAt>`): marked before the call, so a failed or slow one never runs twice. */
const ranHere = new Set();
export const EMPTY_CLOCK = Object.freeze({ version: 1, timeZone: null, routines: Object.freeze({}) });

/** The stored clock; entries that don't validate are dropped (a routine then just shows T3's own schedule). */
export async function readClock(paths) {
  let raw;
  try {
    raw = readManaged(paths.controlDir, [LIMITS_DIR, CLOCK_FILE], { maxBytes: MAX_CLOCK_BYTES });
  } catch (error) {
    if (error instanceof GuardError) return EMPTY_CLOCK;
    throw error;
  }
  if (raw === null) return EMPTY_CLOCK;
  let value;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    return EMPTY_CLOCK;
  }
  if (!isRecord(value) || value.version !== 1) return EMPTY_CLOCK;
  const kit = await loadClockKit();
  const routines = {};
  for (const [id, entry] of Object.entries(isRecord(value.routines) ? value.routines : {}).slice(0, MAX_ROUTINES)) {
    const parsed = TASK_ID.test(id) ? kit.parseClockEntry(entry) : null;
    if (parsed !== null) routines[id] = parsed;
  }
  return { version: 1, timeZone: kit.isTimeZone(value.timeZone) ? value.timeZone : null, routines };
}

export function writeClock(paths, clock) {
  writeManaged(paths.controlDir, [LIMITS_DIR, CLOCK_FILE], `${JSON.stringify(clock)}\n`);
  // The clock itself, and what reads the owner's zone (handoffs' caps, a room's day: RELATED).
  markChanged(["v1", "routines", "clock"]);
}

/**
 * One look's routine-clock pass (the limits worker calls it with its T3 session and the rows it
 * listed): applies bot-kit `clockActions`, each on its own (a routine deleted meanwhile must not
 * stop the others), and saves the records it changed. Only enabled rows are re-timed: a paused
 * one waits (re-timing it would change its `updatedAt`, which the limits' midnight resume reads
 * as the owner's own change). A "run" (an occurrence no server time can name) reads the row again
 * right before T3's Run now and runs only if the same rule still says so; `mayRun(entry, row)`
 * gives a reason not to (the service's model and folder checks), `onRun({ id, botId, at })` is told
 * of each run (the ledger counts it as automatic work), `onWake(ms | null)` of the next such
 * instant. Returns how many actions it applied.
 */
export async function applyClock({ paths, t3, routines, serverZone, nowMs, only = null, log = () => {}, mayRun = () => null, onRun = () => {}, onWake = () => {}, ran = ranHere }) {
  const kit = await loadClockKit();
  const clock = await readClock(paths);
  const entries = Object.fromEntries(Object.entries(clock.routines).filter(([, entry]) => only === null || only.has(entry.botId)));
  if (Object.keys(entries).length === 0) return 0;
  const rows = routines.map(toClockRow);
  const byId = new Map(routines.map((routine) => [routine.id, routine]));
  const next = { ...clock.routines };
  let applied = 0;
  for (const action of kit.clockActions(entries, rows, { serverZone, nowMs })) {
    const entry = next[action.id];
    const row = byId.get(action.id);
    try {
      if (action.type === "forget") {
        delete next[action.id];
      } else if (action.type === "retime") {
        if (!row?.enabled) continue;
        await t3.setSchedule(row, action.schedule);
        next[action.id] = { ...entry, wrote: { timeOfDay: action.schedule.timeOfDay, weekdays: action.schedule.weekdays ?? null } };
        log(`routines: re-timed ${action.id} to ${action.schedule.timeOfDay} on the server's clock`);
      } else if (action.type === "once") {
        if (!row?.enabled) continue;
        await t3.setSchedule(row, action.schedule);
        next[action.id] = { ...entry, wrote: null };
        log(`routines: once ${action.id} moved to the server's one-time schedule (${action.schedule.runAt})`);
      } else if (action.type === "finish") {
        if (action.disable) await t3.setEnabled(action.id, false);
        next[action.id] = { ...entry, state: action.state };
        log(`routines: once ${action.id} ${action.state === "done" ? "ran" : "missed its time"}`);
      } else if (action.type === "run") {
        const mark = `${action.id} ${action.dueAt}`;
        if (ran.has(mark)) continue;
        // T3's Run now ignores `enabled`: the row read again right before, and the same rule asked
        // again (a pause, a run, an edit or a failed re-time since this look's list says no).
        const fresh = (await t3.listRoutines()).find((routine) => routine.id === action.id) ?? null;
        const again = fresh === null || fresh.lastRunStatus === "running" ? [] : kit.clockActions({ [action.id]: next[action.id] }, [toClockRow(fresh)], { serverZone, nowMs });
        if (again.length !== 1 || again[0].type !== "run" || again[0].dueAt !== action.dueAt) {
          log(`routines: not running ${action.id} for ${action.dueAt}: it changed since this look`);
          continue;
        }
        const blocked = mayRun(entry, fresh);
        if (blocked) {
          ran.add(mark);
          log(`routines: not running ${action.id} for ${action.dueAt}: ${blocked}`);
          continue;
        }
        ran.add(mark);
        const view = await t3.runNow(action.id);
        onRun({ id: action.id, botId: entry.botId, at: view?.lastRunAt ?? new Date(nowMs).toISOString() });
        log(`routines: ran ${action.id} for ${action.dueAt} (no time on the server's clock names it)`);
      }
      applied += 1;
    } catch (error) {
      log(`routines: could not apply ${action.type} to ${action.id}: ${error?.message ?? error}`);
    }
  }
  if (applied > 0) writeClock(paths, { ...clock, routines: next });
  // The next instant the worker runs itself, so it looks then rather than up to a look late.
  let wake = null;
  for (const [id, entry] of Object.entries(next)) {
    if (!(id in entries) || byId.get(id)?.enabled !== true) continue;
    const at = kit.clockRunAt(entry, serverZone, nowMs);
    if (at !== null && (wake === null || at < wake)) wake = at;
  }
  onWake(wake);
  return applied;
}

const toClockRow = (routine) => ({
  id: routine.id,
  enabled: routine.enabled,
  schedule: routine.schedule,
  runCount: routine.runCount,
  lastRunAt: routine.lastRunAt,
  nextRunAt: routine.nextRunAt,
});

/** The control API's routes for the clock. `serverZone`: this host's zone (the limits service's). */
export function clockRoutes({ paths, readJson, serverZone }) {
  const view = async () => {
    const clock = await readClock(paths);
    return { version: 1, serverTimeZone: serverZone, timeZone: clock.timeZone, routines: clock.routines };
  };
  const sourceOf = async (request) => {
    const body = await readJson(request);
    const kit = await loadClockKit();
    const source = isRecord(body) ? body.source : null;
    // The record's own rule for a source, so a claim and the record it becomes always agree.
    if (Object.keys(isRecord(body) ? body : {}).some((key) => key !== "source") || kit.parseClockEntry({ botId: "x", timeZone: "UTC", when: { kind: "every", minutes: 60 }, source }) === null || typeof source !== "string") {
      throw new GuardError(400, "source must be a proposal card's id, proposal:<item>:<n>");
    }
    return source;
  };
  return [
    ["GET", ["v1", "routines", "clock"], () => view()],
    [
      "POST",
      ["v1", "routines", "clock", "claims"],
      async (request) => {
        const source = await sourceOf(request);
        const clock = await readClock(paths);
        const made = Object.entries(clock.routines).find(([, entry]) => entry.source === source);
        if (made) throw Object.assign(new GuardError(409, "this card already created its routine"), { code: "created", reason: made[0] });
        const held = claims.get(source);
        if (held !== undefined && Date.now() - held < CLAIM_MS) throw Object.assign(new GuardError(409, "another tab is creating this card's routine"), { code: "claimed" });
        claims.set(source, Date.now());
        return { claimed: true, expiresInMs: CLAIM_MS };
      },
    ],
    [
      "POST",
      ["v1", "routines", "clock", "claims", "release"],
      async (request) => {
        claims.delete(await sourceOf(request));
        return { released: true };
      },
    ],
    [
      "PUT",
      ["v1", "routines", "clock"],
      async (request) => {
        const body = await readJson(request);
        const kit = await loadClockKit();
        if (!isRecord(body) || Object.keys(body).some((key) => key !== "timeZone") || !kit.isTimeZone(body.timeZone)) throw new GuardError(400, "timeZone must be an IANA time zone, like Europe/Berlin");
        const clock = await readClock(paths);
        writeClock(paths, { ...clock, timeZone: body.timeZone });
        return view();
      },
    ],
    [
      "PUT",
      ["v1", "routines", "clock", ":task"],
      async (request, params) => {
        if (!TASK_ID.test(params.task)) throw new GuardError(400, "not a routine id");
        const body = await readJson(request);
        const kit = await loadClockKit();
        const entry = kit.parseClockEntry(isRecord(body) ? { ...body, savedAt: new Date().toISOString() } : body);
        if (entry === null) throw new GuardError(400, "not a routine clock entry (botId, timeZone, when, source?, baseRunCount?, wrote?, catchUp?)");
        const clock = await readClock(paths);
        if (!(params.task in clock.routines) && Object.keys(clock.routines).length >= MAX_ROUTINES) throw new GuardError(409, `at most ${MAX_ROUTINES} routines are kept`);
        writeClock(paths, { ...clock, routines: { ...clock.routines, [params.task]: entry } });
        // The card's routine exists now: its claim is done (and `created` answers from the record).
        if (entry.source !== null) claims.delete(entry.source);
        return view();
      },
    ],
    [
      "DELETE",
      ["v1", "routines", "clock", ":task"],
      async (_request, params) => {
        if (!TASK_ID.test(params.task)) throw new GuardError(400, "not a routine id");
        const clock = await readClock(paths);
        if (params.task in clock.routines) {
          const routines = { ...clock.routines };
          delete routines[params.task];
          writeClock(paths, { ...clock, routines });
        }
        return view();
      },
    ],
  ];
}
