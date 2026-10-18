/**
 * When a Bot's provider session has to start over (real-Claude QA RC-02), pure.
 *
 * Claude loads CLAUDE.md, and every file it @-imports (AGENTS.md, SOUL.md, IDENTITY.md, USER.md,
 * MEMORY.md), when a session starts; Codex loads AGENTS.md. T3 keeps a session alive between
 * turns, so an owner's edit of any of them reaches the Bot only in a new session. bot-web asks
 * T3 to restart the Bot's quiet threads right after such a save (adapter
 * `t3.bots.restartIdleSession`) and keeps the busy ones as pending restarts until they are quiet.
 * The Bot's own writes (MEMORY.md, USER.md) restart nothing: the thread that wrote them has them in
 * its conversation; another thread of the Bot keeps the older text until its session restarts
 * (Bots work in their home thread, so that is rare).
 */
import { CLAUDE_MD_FILE, integrityOf, MEMORY_FILE, PERSONA_FILES, USER_FILE } from "../domain/index.ts";

/** Bot folder files a provider session reads when it starts (root-level names). */
export const SESSION_START_FILES: ReadonlyArray<string> = Object.freeze([
  CLAUDE_MD_FILE,
  PERSONA_FILES.rules,
  PERSONA_FILES.soul,
  PERSONA_FILES.identity,
  USER_FILE,
  MEMORY_FILE,
]);

/** A Bot folder path (relative, as the memory page and the edit plan name them) a session loads at its start. */
export function loadsAtSessionStart(path: string): boolean {
  return SESSION_START_FILES.includes(path.replace(/^\.\//, ""));
}

/**
 * The session-start files a save writes with contents other than what OpenBots last recorded
 * (`BotState.generated` digests). Without a record, every one it writes counts as changed.
 */
export function changedSessionFiles(previous: Readonly<Record<string, string>> | null | undefined, files: Readonly<Record<string, string>>): ReadonlyArray<string> {
  return Object.entries(files)
    .filter(([path, contents]) => loadsAtSessionStart(path) && previous?.[path] !== integrityOf(contents))
    .map(([path]) => path)
    .toSorted();
}

/** A thread whose session restarts once it is quiet (this browser keeps the list). */
export interface PendingRestart {
  readonly environmentId: string;
  readonly threadId: string;
  /** The Bot, for the notice ("applies once it finishes"). */
  readonly slug: string;
  /** When the edit was saved (ISO). */
  readonly since: string;
  /**
   * The browser tab that saved it (a per-load id). Without Web Locks, only that tab restarts a
   * Codex Bot's thread: a shared Codex session keeps its id across a re-attach, so a second tab's
   * detach planned on a stale read could interrupt the thread's next turn (docs/hld/codex-bots.md §12).
   */
  readonly tab?: string;
}

/**
 * How long a pending restart is kept. T3 ends an idle session after 30 minutes anyway, so a
 * thread busy for longer than this has started over on its own by the time it is quiet again.
 */
export const PENDING_RESTART_MAX_AGE_MS = 6 * 3_600_000;
const MAX_PENDING = 200;

const sameThread = (a: Pick<PendingRestart, "environmentId" | "threadId">, b: Pick<PendingRestart, "environmentId" | "threadId">) =>
  a.environmentId === b.environmentId && a.threadId === b.threadId;

/** Adds threads to restart (a thread already listed takes the newer save time). */
export function withPendingRestarts(list: ReadonlyArray<PendingRestart>, entries: ReadonlyArray<PendingRestart>): ReadonlyArray<PendingRestart> {
  if (entries.length === 0) return list;
  const kept = list.filter((entry) => !entries.some((added) => sameThread(entry, added)));
  return [...kept, ...entries].slice(-MAX_PENDING);
}

/**
 * Drops a thread's pending restart. With `since`, only that one: a newer save of the same thread
 * (which may have found it busy again) stays.
 */
export function withoutPendingRestart(
  list: ReadonlyArray<PendingRestart>,
  entry: Pick<PendingRestart, "environmentId" | "threadId"> & { readonly since?: string },
): ReadonlyArray<PendingRestart> {
  const matches = (candidate: PendingRestart) => sameThread(candidate, entry) && (entry.since === undefined || candidate.since === entry.since);
  return list.some(matches) ? list.filter((candidate) => !matches(candidate)) : list;
}

/**
 * The entries still worth keeping at `nowMs`: younger than PENDING_RESTART_MAX_AGE_MS, or one
 * `keep` says to hold on to (a thread still busy keeps its old session until it is quiet).
 */
export function livePendingRestarts(list: ReadonlyArray<PendingRestart>, nowMs: number, keep: (entry: PendingRestart) => boolean = () => false): ReadonlyArray<PendingRestart> {
  const live = list.filter((entry) => {
    const at = Date.parse(entry.since);
    return (Number.isFinite(at) && nowMs - at < PENDING_RESTART_MAX_AGE_MS) || keep(entry);
  });
  return live.length === list.length ? list : live;
}

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200;

/** A stored list, keeping only well-formed entries (localStorage is anyone's to edit). */
export function parsePendingRestarts(raw: unknown): ReadonlyArray<PendingRestart> {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is PendingRestart => {
      const value = entry as Record<string, unknown> | null;
      return value !== null && typeof value === "object" && isText(value.environmentId) && isText(value.threadId) && isText(value.slug) && isText(value.since);
    })
    .map(({ environmentId, threadId, slug, since, tab }) => ({ environmentId, threadId, slug, since, ...(isText(tab) ? { tab } : {}) }))
    .slice(-MAX_PENDING);
}

/** The shell row fields that say whether a thread's session is in use. */
export interface ShellActivity {
  readonly activeRunId: string | null;
  readonly activityRunStatus: string | null;
  /** The presented run's status: "queued" is an unheld queued run about to start (a held queue presents the run before it). */
  readonly status?: string;
  /** Background work the agent left running (T3's `pendingBackgroundTasks`). */
  readonly backgroundTasks?: number;
}

/**
 * What T3's shell row says keeps the thread's session in use, or null when it looks quiet:
 * "run" (preparing, starting, running, settling), "queued" (a run about to start) or
 * "background" (a subagent, a background command, a monitor the agent left running: a restart
 * would end it). The adapter checks the projection again before it acts.
 */
export function threadBusyReason(thread: ShellActivity): "run" | "queued" | "background" | null {
  if (thread.activeRunId !== null || thread.activityRunStatus !== null) return "run";
  if (thread.status === "queued") return "queued";
  if ((thread.backgroundTasks ?? 0) > 0) return "background";
  return null;
}

/** Whether T3's shell row says the thread is quiet, so it is worth asking T3 to restart it. */
export function threadLooksQuiet(thread: ShellActivity): boolean {
  return threadBusyReason(thread) === null;
}

/** First wait after T3 found a thread busy (or couldn't be reached), doubled per answer up to RESTART_BACKOFF_MAX_MS. */
export const RESTART_BACKOFF_MS = 3_000;
export const RESTART_BACKOFF_MAX_MS = 5 * 60_000;

/** How long to wait before asking T3 again about a thread it just found busy `attempts` times in a row. */
export function restartBackoffMs(attempts: number): number {
  return Math.min(RESTART_BACKOFF_MAX_MS, RESTART_BACKOFF_MS * 2 ** Math.max(0, attempts - 1));
}

/** What restarting a Bot's sessions after a save did, per thread. */
export interface RestartCounts {
  /** Threads whose next turn starts a new session (restarted now, or none was live). */
  readonly applied: number;
  /** Busy threads: restarted once they are quiet. */
  readonly waiting: number;
  /** Of those, the ones busy with background work the agent left running. */
  readonly background?: number;
  /** Threads T3 couldn't restart just now (unreachable, refused): tried again once quiet. */
  readonly failed?: number;
}

/**
 * "none" (nothing a session loads changed), "applied", "waiting" (busy), "background" (waiting on
 * background work the agent left running) or "retrying" (T3 couldn't be reached).
 */
export function restartState(report: RestartCounts | null | undefined): "none" | "applied" | "waiting" | "background" | "retrying" {
  if (!report) return "none";
  if ((report.background ?? 0) > 0) return "background";
  if (report.waiting > 0) return "waiting";
  return (report.failed ?? 0) > 0 ? "retrying" : "applied";
}

/**
 * The few words after "Saved" that say when the Bot sees the edit, from what restarting its
 * sessions did. Null when nothing a session loads changed.
 */
export function restartNote(report: RestartCounts | null | undefined): string | null {
  switch (restartState(report)) {
    case "background":
      return "applies once the work it left running in the background ends";
    case "waiting":
      return "applies once it finishes what it's doing";
    case "retrying":
      return "applies once its session can be restarted (OpenBots keeps trying)";
    case "applied":
      return "applies from its next turn";
    default:
      return null;
  }
}
