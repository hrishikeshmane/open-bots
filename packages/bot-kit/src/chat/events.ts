/**
 * Chat chips for routines created outside the agent (the details pane, a Bot's starter routines).
 * T3 records nothing in the thread when a routine is created over RPC, while an agent's own
 * `schedule_task` call already shows as a "Created routine" chip (feed.ts). These come from T3's
 * routine records (`createdAt`, `createdBy`) through a snapshot log (`RoutineLog`, kept by the
 * browser per thread): a routine's title and schedule are recorded the first time it is seen
 * (at its creation when this browser made it or watched it appear), and the chip keeps showing
 * them, so renaming a routine never rewrites its "Created" chip and deleting it never erases it
 * (QA-016). A device that first sees a routine after it changed records it as it is then; one that
 * never saw a deleted routine has no chip for it. Routines created at the same moment by the same
 * source (a template's starter set, saved back to back) share one chip; one you add a few seconds
 * later gets its own. A chip made before the Bot's hello (a template's routines are saved while the
 * Bot is made) sits right after that hello. Pure.
 */
import type { RoutineView, ThreadChatView } from "@open-bots/t3-adapter/types";

import { introAttemptOf } from "../bots/intro.ts";
import type { FeedEvent } from "./feedRows.ts";
import { epochOf } from "./format.ts";
import { routineTitle } from "../routines/titles.ts";
import { describeSchedule, withScheduleZone } from "./schedule.ts";

/**
 * A batch: created within this long of its FIRST routine (not chained), by the same creator and
 * client. A template install saves its routines back to back, well inside it; nobody fills the
 * routine form that fast.
 */
const BATCH_MS = 3_000;

type Created = Pick<RoutineView, "id" | "title" | "prompt" | "schedule" | "threadId" | "createdAt" | "createdBy"> &
  Partial<Pick<RoutineView, "creationSource">> & {
    /** A snapshot's own zone (see `RoutineSnapshot.zone`); live routines have none. */
    readonly zone?: string | null | undefined;
    /**
     * When it runs in words, over its schedule's: the morning brief's and check-ins' (bot-kit
     * proactive `proactiveWhenOf`), webhook routines the launcher fires on its own clock.
     */
    readonly when?: string | null | undefined;
  };

/** A routine as first seen: what its "Created" chip shows from then on. */
export interface RoutineSnapshot {
  readonly id: string;
  readonly threadId: string | null;
  readonly title: string;
  readonly prompt: string;
  readonly schedule: unknown;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly creationSource: string | null;
  /**
   * The zone its fixed time is on, as recorded (QA-017): the server clock's label ("UTC") when it
   * differs from this browser's, null when they match; absent while nothing showed the server's
   * clock yet (filled in once something does).
   */
  readonly zone?: string | null;
}

/**
 * One thread's chip history: routine snapshots in first-seen order, and the title each routine run
 * had when it was first seen (its "Routine ran" chip), so neither changes after a rename or delete.
 */
export interface RoutineLog {
  readonly version: 1;
  readonly routines: ReadonlyArray<RoutineSnapshot>;
  readonly runTitles: Readonly<Record<string, string>>;
  /**
   * The server clock's label as last known here (null: the same clock as this browser's), for
   * chips drawn when no routine shows the clock any more (all deleted, paused or intervals).
   */
  readonly serverZone?: string | null;
}

export const EMPTY_ROUTINE_LOG: RoutineLog = Object.freeze({ version: 1, routines: [], runTitles: {} }) as RoutineLog;
/** Caps: the log lives in browser storage; the oldest entries go first. */
export const MAX_LOGGED_ROUTINES = 200;
export const MAX_LOGGED_RUNS = 500;

const MAX_TEXT = 8_000;
const clip = (text: string) => (text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text);

function snapshotOf(routine: Created, zone: string | null | undefined): RoutineSnapshot {
  return {
    id: routine.id,
    threadId: routine.threadId,
    title: clip(routine.title),
    prompt: clip(routine.prompt),
    schedule: routine.schedule,
    createdAt: routine.createdAt,
    createdBy: routine.createdBy,
    creationSource: routine.creationSource ?? null,
    ...(zone === undefined ? {} : { zone }),
  };
}

const ZONE = /^[A-Za-z0-9+\-−:]{1,12}$/u;
const zoneOrUndefined = (value: unknown): string | null | undefined => (value === null ? null : typeof value === "string" && ZONE.test(value) ? value : undefined);

/** A stored log, validated (anything malformed is dropped, never trusted). */
export function parseRoutineLog(value: unknown): RoutineLog {
  if (!value || typeof value !== "object") return EMPTY_ROUTINE_LOG;
  const record = value as Record<string, unknown>;
  if (record.version !== 1) return EMPTY_ROUTINE_LOG;
  const str = (entry: unknown): entry is string => typeof entry === "string";
  const routines = Array.isArray(record.routines)
    ? record.routines.filter((entry): entry is RoutineSnapshot => {
        if (!entry || typeof entry !== "object") return false;
        const snapshot = entry as Record<string, unknown>;
        return str(snapshot.id) && str(snapshot.title) && str(snapshot.prompt) && str(snapshot.createdAt) && str(snapshot.createdBy) && (snapshot.threadId === null || str(snapshot.threadId)) && (snapshot.creationSource === null || str(snapshot.creationSource));
      })
    : [];
  // A zone is a short label or null; anything else reads as not known.
  const cleaned = routines.map((routine) => {
    const zone = zoneOrUndefined((routine as { zone?: unknown }).zone);
    const { zone: _stored, ...rest } = routine;
    return zone === undefined ? rest : { ...rest, zone };
  });
  const serverZone = zoneOrUndefined(record.serverZone);
  const runTitles: Record<string, string> = {};
  if (record.runTitles && typeof record.runTitles === "object") {
    for (const [runId, title] of Object.entries(record.runTitles as Record<string, unknown>)) if (str(title)) runTitles[runId] = title;
  }
  return { version: 1, routines: cleaned.slice(-MAX_LOGGED_ROUTINES), runTitles, ...(serverZone === undefined ? {} : { serverZone }) };
}

/**
 * The log after seeing `routines` (this thread's are snapshotted the first time only) and the
 * routine runs in `runs` (run id → routine id; titled once, from the live routine or its
 * snapshot). `zones`: each routine's zone as the server clock shows it now (bot-kit routines
 * `routineZoneLabel` when the clock basis is "server", null when "local"; leave a routine out
 * while unknown): recorded with a new snapshot, and filled into one recorded without it.
 * `serverZone`: the clock's label now (same rule), kept as the thread's fallback. Returns the
 * same object when nothing is new.
 */
export function updateRoutineLog(
  log: RoutineLog,
  input: {
    readonly threadId: string;
    readonly routines: ReadonlyArray<Created>;
    readonly runs?: ReadonlyArray<{ readonly runId: string; readonly routineId: string }>;
    readonly zones?: ReadonlyMap<string, string | null>;
    readonly serverZone?: string | null;
  },
): RoutineLog {
  const known = new Set(log.routines.map((routine) => routine.id));
  const added = input.routines.filter((routine) => routine.threadId === input.threadId && routine.createdBy !== "agent" && epochOf(routine.createdAt) !== null && !known.has(routine.id));
  let routines = log.routines;
  // A snapshot recorded before the server's clock was known learns its zone once it is.
  if (input.zones && routines.some((routine) => routine.zone === undefined && input.zones!.has(routine.id))) {
    routines = routines.map((routine) => (routine.zone === undefined && input.zones!.has(routine.id) ? { ...routine, zone: input.zones!.get(routine.id) ?? null } : routine));
  }
  if (added.length > 0) {
    routines = [...routines, ...added.toSorted((a, b) => epochOf(a.createdAt)! - epochOf(b.createdAt)!).map((routine) => snapshotOf(routine, input.zones?.get(routine.id)))].slice(-MAX_LOGGED_ROUTINES);
  }
  const serverZone = input.serverZone === undefined ? log.serverZone : input.serverZone;
  let runTitles = log.runTitles;
  const live = new Map(input.routines.map((routine) => [routine.id, routine.title]));
  const logged = new Map(routines.map((routine) => [routine.id, routine.title]));
  for (const run of input.runs ?? []) {
    if (runTitles[run.runId] !== undefined) continue;
    const title = live.get(run.routineId) ?? logged.get(run.routineId);
    if (title === undefined) continue;
    if (runTitles === log.runTitles) runTitles = { ...log.runTitles };
    (runTitles as Record<string, string>)[run.runId] = clip(title);
  }
  if (runTitles !== log.runTitles) {
    const entries = Object.entries(runTitles);
    if (entries.length > MAX_LOGGED_RUNS) runTitles = Object.fromEntries(entries.slice(-MAX_LOGGED_RUNS));
  }
  if (routines === log.routines && runTitles === log.runTitles && serverZone === log.serverZone) return log;
  return { version: 1, routines, runTitles, ...(serverZone === undefined ? {} : { serverZone }) };
}

/**
 * The log with `routine` recorded as created, replacing what was first seen: the routine form's
 * own result, once its save (and any "run at your time" shift right after it) is done.
 */
export function replaceRoutineSnapshot(log: RoutineLog, routine: Created, zone?: string | null): RoutineLog {
  const previous = log.routines.find((entry) => entry.id === routine.id);
  const rest = log.routines.filter((entry) => entry.id !== routine.id);
  // Not known now: keep what the first sight recorded.
  const kept = zone !== undefined ? zone : previous?.zone;
  return { ...log, version: 1, routines: [...rest, snapshotOf(routine, kept)].slice(-MAX_LOGGED_ROUTINES) };
}

/**
 * What the chips draw from: each logged snapshot (deleted routines included), then this thread's
 * routines the log has not caught yet, as they are.
 */
export function routineChipSources(log: RoutineLog, routines: ReadonlyArray<Created>, threadId: string): ReadonlyArray<Created> {
  const logged = log.routines.filter((routine) => routine.threadId === threadId);
  const known = new Set(logged.map((routine) => routine.id));
  return [
    // A snapshot without a zone of its own takes the thread's last known one.
    ...logged.map((routine) => ({ ...routine, creationSource: routine.creationSource ?? undefined, zone: routine.zone !== undefined ? routine.zone : log.serverZone }) as Created),
    ...routines.filter((routine) => !known.has(routine.id)),
  ];
}


/**
 * The routines as one chat's chips see them: a routine that runs in a fresh chat each time (no
 * thread of its own) counts as the home chat's (`home`: that chat and its project), where the
 * chips for its runs are too (QA pass 2, shot 59: it left no "Created routine" chip anywhere).
 * The same array when nothing changes.
 */
export function routinesInChat<R extends { readonly threadId: string | null; readonly projectId: string }>(
  routines: ReadonlyArray<R>,
  home: { readonly threadId: string; readonly projectId: string } | null,
): ReadonlyArray<R> {
  const fresh = (routine: R) => home !== null && routine.threadId === null && routine.projectId === home.projectId;
  if (!routines.some(fresh)) return routines;
  return routines.map((routine) => (fresh(routine) ? { ...routine, threadId: home!.threadId } : routine));
}

/** A snapshot's recorded zone wins over the live clock's (QA-017: it outlives the routine). */
const zoneOf = (routine: Created, live: string | null | undefined): string | null | undefined => (routine.zone !== undefined ? routine.zone : live);

/** A chip's When: its own words when it has them, else its schedule's (with the server's zone). */
const whenOf = (routine: Created, locale: string | undefined, zone: string | null | undefined): string | null =>
  routine.when ?? withScheduleZone(describeSchedule(routine.schedule, locale), routine.schedule, zoneOf(routine, zone));

const sameSource = (a: Created, b: Created) => a.createdBy === b.createdBy && (a.creationSource ?? "") === (b.creationSource ?? "");

/** The Bot's hello in this chat: its creation intro's first reply (bots/intro.ts), at the time the feed places it by; else null. */
function introHello(chat: Pick<ThreadChatView, "threadId" | "runs" | "items">): { readonly at: string; readonly ms: number } | null {
  const intro = new Set(chat.runs.filter((run) => introAttemptOf(chat.threadId, run.userMessageId) !== null).map((run) => run.id));
  const hello = intro.size === 0 ? undefined : chat.items.find((item) => item.kind === "assistant" && item.runId !== null && intro.has(item.runId));
  const at = hello ? (hello.startedAt ?? hello.updatedAt) : null;
  const ms = at === null ? null : epochOf(at);
  return at === null || ms === null ? null : { at, ms };
}

/** A batch chip's names: three at most, then how many more (the chip's "more" lists every one with its time). */
const SHOWN_IN_BATCH = 3;
function batchTitles(titles: ReadonlyArray<string>): string {
  if (titles.length <= SHOWN_IN_BATCH + 1) return titles.join(", ");
  return `${titles.slice(0, SHOWN_IN_BATCH).join(", ")} and ${titles.length - SHOWN_IN_BATCH} more`;
}

/**
 * `since`: when the chat began (its thread's `createdAt`). A routine made before it (Start fresh
 * moved it here from the earlier home chat) gets no "Created" chip: its chip is in that chat.
 * `chat`: the chat the chips go in. A chip made before the Bot's hello there sits right after it,
 * so the Bot says hello first (FLOW-WALK-2 P9); until the hello comes, by its own time.
 */
export function routineFeedEvents(
  routines: ReadonlyArray<Created>,
  threadId: string,
  locale?: string,
  zone?: string | null,
  since?: string | null,
  chat?: Pick<ThreadChatView, "threadId" | "runs" | "items"> | null,
): ReadonlyArray<FeedEvent> {
  const sinceMs = since ? epochOf(since) : null;
  const created = routines
    .filter((routine) => routine.threadId === threadId && routine.createdBy !== "agent" && epochOf(routine.createdAt) !== null && (sinceMs === null || epochOf(routine.createdAt)! >= sinceMs))
    .toSorted((a, b) => epochOf(a.createdAt)! - epochOf(b.createdAt)!);
  // Read only when there is a chip to place (this runs on every streamed update of the chat).
  const hello = created.length > 0 && chat ? introHello(chat) : null;
  const placed = (createdAt: string) => (hello !== null && epochOf(createdAt)! < hello.ms ? hello.at : createdAt);
  const batches: Array<Array<Created>> = [];
  for (const routine of created) {
    const last = batches.at(-1);
    const first = last?.[0];
    if (last && first && sameSource(first, routine) && epochOf(routine.createdAt)! - epochOf(first.createdAt)! < BATCH_MS) last.push(routine);
    else batches.push([routine]);
  }
  return batches.map((batch): FeedEvent => {
    const first = batch[0]!;
    if (batch.length === 1) {
      return {
        key: `routine-created:${first.id}`,
        at: placed(first.createdAt),
        icon: "routine-created",
        text: "Created routine",
        strong: routineTitle(first.title),
        detail: whenOf(first, locale, zone),
        more: first.prompt,
      };
    }
    return {
      key: `routines-created:${first.id}`,
      at: placed(first.createdAt),
      icon: "routine-created",
      text: `Created ${batch.length} routines`,
      strong: batchTitles(batch.map((routine) => routineTitle(routine.title))),
      detail: null,
      more: batch.map((routine) => `${routineTitle(routine.title)}: ${whenOf(routine, locale, zone) ?? "custom schedule"}`).join("\n"),
    };
  });
}
