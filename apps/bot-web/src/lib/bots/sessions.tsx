/**
 * A Bot's next turn reads the persona and memory the owner just saved (real-Claude QA RC-02).
 *
 * Claude loads CLAUDE.md and every file it imports when a provider session starts, and T3 keeps
 * the session alive between turns. So after the owner saves any of those files (the edit form,
 * the memory page), every thread of the Bot is asked to restart its session
 * (`t3.bots.restartIdleSession`): a quiet thread restarts now, and its next turn (the owner's, a
 * routine's, a wake) starts a new session that resumes the conversation with the new files. A
 * busy thread (a run, a waiting approval, background work) is kept in this browser
 * (localStorage `openbots.sessionRestarts.v1`) and restarted by `SessionRestarter` (an overlay)
 * once T3's shell has shown it quiet for QUIET_MS; the adapter reads T3's projection again right
 * before it detaches, and on secure origins (localhost, https) tabs take turns per thread (Web
 * Locks), so two tabs don't race; plain http on a LAN address has no Web Locks, and there only the
 * tab that saved restarts a Codex Bot's thread (`mayRestartHere`: a shared Codex session keeps its
 * id across a re-attach, so another tab's late detach could interrupt the next turn).
 *
 * What it can't do: a message already queued behind a busy run, or one that queues before it ends,
 * starts right after it on the old session (T3 has no hook between runs); the restart follows that
 * run. Reading the projection and detaching are two steps, so a run that starts in the
 * milliseconds between them is interrupted. With every tab closed while a thread is busy, the
 * restart waits for the next tab, and T3 ends an idle session after 30 minutes on its own.
 */
import { useAtomValue } from "@effect/atom-react";
import {
  livePendingRestarts,
  loadsAtSessionStart,
  parsePendingRestarts,
  PENDING_RESTART_MAX_AGE_MS,
  restartBackoffMs,
  threadLooksQuiet,
  withoutPendingRestart,
  withPendingRestarts,
  type PendingRestart,
} from "@open-bots/bot-kit/bots";
import { CODEX_BOTS_INSTANCE_ID, type EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { t3 } from "../../connection/client";
import { appAtomRegistry } from "../atomRegistry";
import { runCommand } from "../commands";
import { lastBotRecord } from "./directory";
import type { SessionRestartReport } from "./lifecycleCore";

const KEY = "openbots.sessionRestarts.v1";
/** This page load: pending restarts it saved carry it (`PendingRestart.tab`). */
const TAB_ID = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const hasWebLocks = () => typeof navigator !== "undefined" && navigator.locks !== undefined;
/**
 * Whether this tab may restart the entry's thread now. Codex Bots share one Codex session per
 * instance and T3 keeps its id across a re-attach, so without Web Locks (plain http on a LAN
 * address) only the tab that saved restarts a codex-bots thread; another tab's late detach could
 * otherwise interrupt the thread's next turn.
 */
export function mayRestartHere(entry: Pick<PendingRestart, "tab">, instanceId: string | null, webLocks = hasWebLocks()): boolean {
  if (webLocks || instanceId !== CODEX_BOTS_INSTANCE_ID) return true;
  return entry.tab === undefined || entry.tab === TAB_ID;
}
const STALE_AFTER_MS = 24 * 3_600_000;
const listeners = new Set<() => void>();
let cached: ReadonlyArray<PendingRestart> | null = null;

function read(): ReadonlyArray<PendingRestart> {
  if (cached !== null) return cached;
  let list: ReadonlyArray<PendingRestart> = [];
  try {
    const raw = window.localStorage.getItem(KEY);
    list = raw ? parsePendingRestarts(JSON.parse(raw)) : [];
  } catch {
    list = [];
  }
  // Old entries expire in the overlay, which knows whether their threads are still busy; a day
  // old, one goes regardless (a server that is gone, or whose shell never loads here).
  cached = livePendingRestarts(list, Date.now() - (STALE_AFTER_MS - PENDING_RESTART_MAX_AGE_MS));
  return cached;
}

function write(next: ReadonlyArray<PendingRestart>): void {
  if (next === cached) return;
  cached = next;
  try {
    if (next.length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the list lasts for this tab.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== KEY) return;
    cached = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The pending restarts (every server's), for the overlay and tests. */
export const pendingSessionRestarts = (): ReadonlyArray<PendingRestart> => read();

/** Forgets every pending restart in this browser (tests; a server that was removed). */
export function forgetPendingSessionRestarts(): void {
  cached = null;
  write([]);
}

type ThreadOutcome = "done" | "busy" | "background" | "failed";

/**
 * One try at a thread: "done" (restarted, or nothing was live), "busy" / "background" (keep it,
 * try once quiet), or "failed" (T3 unreachable: keep it, try later). Tabs take turns per thread,
 * so a second tab reads the projection after the first one's detach (and finds nothing live)
 * instead of detaching the session the next turn opened.
 */
async function restartThread(environmentId: EnvironmentId, threadId: string): Promise<ThreadOutcome> {
  const attempt = async (): Promise<ThreadOutcome> => {
    const result = await runCommand(t3.bots.restartIdleSession, { environmentId, threadId });
    if (!result.ok) return "failed";
    if (result.value.outcome !== "busy") return "done";
    return result.value.busy === "background" ? "background" : "busy";
  };
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  return locks ? locks.request(`openbots.sessionRestart:${environmentId}:${threadId}`, attempt) : attempt();
}

/**
 * Restarts every thread of a Bot (its project's threads in T3's shell, and the home thread even
 * before the shell lists it) so their next turns read the files just saved; busy ones are kept
 * for SessionRestarter. `homeOnly`: just its chat (a message is about to go there; the save that
 * asked for the restart has the others). Never throws.
 */
export async function restartBotSessions(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: string;
  readonly slug: string;
  readonly homeThreadId: string | null;
  readonly homeOnly?: boolean;
}): Promise<SessionRestartReport> {
  let threadIds: Array<string> = [];
  if (input.homeOnly !== true) try {
    const shell = appAtomRegistry.get(t3.shell.atom(input.environmentId));
    threadIds = shell.threads.filter((thread) => thread.projectId === input.projectId).map((thread) => thread.id as string);
  } catch {
    threadIds = [];
  }
  if (input.homeThreadId !== null && !threadIds.includes(input.homeThreadId)) threadIds.unshift(input.homeThreadId);
  const since = new Date().toISOString();
  const outcomes = await Promise.all(threadIds.map(async (threadId) => ({ threadId, outcome: await restartThread(input.environmentId, threadId).catch(() => "failed" as const) })));
  const later = outcomes.filter((entry) => entry.outcome !== "done");
  // A thread done now drops an older pending entry for it; the others wait until they are quiet.
  let list = read();
  for (const entry of outcomes) if (entry.outcome === "done") list = withoutPendingRestart(list, { environmentId: input.environmentId, threadId: entry.threadId });
  write(withPendingRestarts(list, later.map((entry) => ({ environmentId: input.environmentId, threadId: entry.threadId, slug: input.slug, since, tab: TAB_ID }))));
  const failed = outcomes.filter((entry) => entry.outcome === "failed").length;
  const background = outcomes.filter((entry) => entry.outcome === "background").length;
  return { applied: outcomes.length - later.length, waiting: later.length - failed, background, failed };
}

/**
 * After the owner saved `path` of Bot `slug` (the memory page): restarts the Bot's sessions when a
 * session loads that file at its start (USER.md, MEMORY.md, or a note in `alsoLoaded`: the ones
 * they import, bot-kit memory `sessionStartMemoryPaths`), so the next turn reads the edit. Null
 * when the file isn't one (other notes are read with tools, when needed) or the Bot isn't known
 * here. Never throws.
 */
export async function restartSessionsForEdit(slug: string, path: string, environmentId?: EnvironmentId, alsoLoaded?: ReadonlySet<string>): Promise<SessionRestartReport | null> {
  if (!loadsAtSessionStart(path) && alsoLoaded?.has(path) !== true) return null;
  const known = lastBotRecord(slug);
  if (known === null || known.record.project === null || (environmentId !== undefined && known.environmentId !== environmentId)) return null;
  return restartBotSessions({ environmentId: known.environmentId, projectId: known.record.project.id, slug, homeThreadId: known.record.homeThread?.id ?? null });
}

const SWEEP_MS = 20_000;
/**
 * How long T3's shell must show a thread quiet before the overlay asks: a queued run, a routine
 * behind the one that just ended, or a wake starts within this, and then the thread is busy again.
 * Longer while the owner has a message half-written in that chat (T3's detach doesn't check for a
 * run, so one sent in the moment between the check and the detach would fail).
 */
const QUIET_MS = 2_000;
const QUIET_WHILE_DRAFTING_MS = 15_000;
/** The chat's unsent composer text (features/chat composerDraft.ts: sessionStorage, this key). */
const DRAFT_PREFIX = "openbots.draft.v1:";

function drafting(environmentId: string, threadId: string): boolean {
  try {
    return (window.sessionStorage.getItem(`${DRAFT_PREFIX}${environmentId}/${threadId}`) ?? "").trim() !== "";
  } catch {
    return false;
  }
}

/**
 * Restarts the pending threads as they become quiet (mounted once, as the `bots` feature's
 * overlay). Each server with pending threads watches its shell; a thread that is gone from a live
 * shell (deleted) is dropped. Renders nothing.
 */
export function SessionRestarter() {
  const pending = useSyncExternalStore(subscribe, read, read);
  const environments = useMemo(() => [...new Set(pending.map((entry) => entry.environmentId))], [pending]);
  return (
    <>
      {environments.map((environmentId) => (
        <ServerRestarter entries={pending.filter((entry) => entry.environmentId === environmentId)} environmentId={environmentId as EnvironmentId} key={environmentId} />
      ))}
    </>
  );
}

function ServerRestarter(props: { readonly environmentId: EnvironmentId; readonly entries: ReadonlyArray<PendingRestart> }) {
  const shell = useAtomValue(t3.shell.atom(props.environmentId));
  const inFlight = useRef(new Set<string>());
  /** Per thread: when to ask T3 again, and how many busy (or failed) answers in a row. */
  const backoff = useRef(new Map<string, { readonly at: number; readonly answers: number }>());
  const quietSince = useRef(new Map<string, number>());
  const retryTimer = useRef<{ readonly id: number; readonly at: number } | null>(null);
  const [tick, setTick] = useTickWhile(props.entries.length > 0, SWEEP_MS);
  useEffect(
    () => () => {
      if (retryTimer.current !== null) window.clearTimeout(retryTimer.current.id);
    },
    [],
  );

  useEffect(() => {
    if (!shell.loaded) return;
    const nowMs = Date.now();
    // Past the cap an entry goes, unless its thread is still busy (its old session is in use).
    // Another server's entries are its own restarter's to judge.
    const keep = (entry: PendingRestart) => {
      if (entry.environmentId !== props.environmentId) return true;
      const thread = shell.threads.find((candidate) => candidate.id === entry.threadId);
      return thread !== undefined && !threadLooksQuiet(thread);
    };
    write(livePendingRestarts(read(), nowMs, keep));
    // One timer, for the earliest thread due.
    const lookAgain = (inMs: number) => {
      const at = nowMs + inMs;
      if (retryTimer.current !== null && retryTimer.current.at <= at) return;
      if (retryTimer.current !== null) window.clearTimeout(retryTimer.current.id);
      const id = window.setTimeout(() => {
        retryTimer.current = null;
        setTick((value) => value + 1);
      }, inMs);
      retryTimer.current = { id, at };
    };
    for (const entry of props.entries) {
      const thread = shell.threads.find((candidate) => candidate.id === entry.threadId);
      if (thread === undefined) {
        // Only a live shell is the whole truth (a cached one may lag a new thread).
        if (shell.status === "live") write(withoutPendingRestart(read(), entry));
        continue;
      }
      if (!threadLooksQuiet(thread)) {
        quietSince.current.delete(entry.threadId);
        continue;
      }
      if (inFlight.current.has(entry.threadId)) continue;
      if (!mayRestartHere(entry, thread.model?.instanceId ?? null)) continue;
      const since = quietSince.current.get(entry.threadId) ?? nowMs;
      quietSince.current.set(entry.threadId, since);
      const quietFor = drafting(props.environmentId, entry.threadId) ? QUIET_WHILE_DRAFTING_MS : QUIET_MS;
      if (nowMs - since < quietFor) {
        lookAgain(quietFor - (nowMs - since));
        continue;
      }
      // T3 found it busy (work the shell doesn't show) or was unreachable: wait longer each time.
      const due = backoff.current.get(entry.threadId);
      if (due !== undefined && nowMs < due.at) {
        lookAgain(due.at - nowMs);
        continue;
      }
      inFlight.current.add(entry.threadId);
      void restartThread(props.environmentId, entry.threadId)
        .then((outcome) => {
          if (outcome === "done") {
            backoff.current.delete(entry.threadId);
            // Only this entry: a save meanwhile may have found the thread busy again.
            write(withoutPendingRestart(read(), entry));
            return;
          }
          const answers = (backoff.current.get(entry.threadId)?.answers ?? 0) + 1;
          backoff.current.set(entry.threadId, { at: Date.now() + restartBackoffMs(answers), answers });
          setTick((value) => value + 1);
        })
        .finally(() => inFlight.current.delete(entry.threadId));
    }
  }, [shell, props.entries, props.environmentId, tick, setTick]);

  return null;
}

/** A counter that moves every `ms` while `active`: the slow sweep for a reply that raced a run's end. */
function useTickWhile(active: boolean, ms: number) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), ms);
    return () => window.clearInterval(timer);
  }, [active, ms]);
  return [tick, setTick] as const;
}
