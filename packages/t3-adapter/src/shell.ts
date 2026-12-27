/**
 * Shell: the projects and thread summaries of one server (HTTP snapshot,
 * then the live stream), mapped to our ThreadSummary / ProjectSummary, plus
 * the attention inputs bot-kit derives avatar states from.
 */
import type { EnvironmentShellState } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ShellStreamItem, OrchestrationV2ThreadFamily, OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { providerWords } from "./copy.ts";
import type { T3Runtime } from "./runtime.ts";
import { modelRefOf } from "./modelSelection.ts";
import { helperParentOf } from "./threadView.ts";
import { isoOrNull } from "./time.ts";
import type { ArchivedShellView, AttentionInput, ModelRef, OlderChatsView, ProjectSummary, ShellItemView, ShellView, ThreadSummary } from "./types.ts";

export { isoOrNull } from "./time.ts";

const modelRef = modelRefOf;

const ENDED_THREAD_STATUS: ReadonlySet<string> = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);

/**
 * True when the shell's pending request is an approval T3 left open on a run that already ended:
 * T3's Claude adapter drops a Stop-cut permission callback without closing its request (chatView
 * `requestEndedWithRun`), so the row would say "Needs approval" for a card nobody can answer.
 * Only approvals (a live one belongs to a turn that is still running): a question answered by
 * message outlives its run on purpose, and the shell row doesn't say which kind of question it is
 * (T3 itself cancels the live ones when the turn ends).
 *
 * The row doesn't say which run asked either, so `requestRun` is the run that was active when this
 * process first saw the request (`toAttentionInput` remembers it): the request is dead once another
 * run is active or latest, or its run ended. Run ids, not times: a steer restart moves a run's
 * start but keeps its id. Never seen asked (the app loaded later): dead only when no run is active
 * and the latest one ended after it was asked; while a run works it can't be told apart (the chat
 * view can, and closes it in T3: `closeLeftOpen`).
 */
export function shellRequestEndedWithRun(
  thread: Pick<OrchestrationV2ThreadShell, "pendingRuntimeRequest" | "activeRunId" | "latestRunId" | "status" | "latestRunCompletedAt">,
  requestRun: string | null = null,
): boolean {
  const request = thread.pendingRuntimeRequest;
  if (!request || request.kind === "user_input") return false;
  if (requestRun !== null) {
    if (thread.activeRunId !== null) return thread.activeRunId !== requestRun;
    // No run active and a queued one (not held) latest: the run that asked may still be
    // finishing, its request open. No telling yet.
    if (thread.status === "queued") return false;
    const latest = thread.latestRunId ?? null;
    return (latest !== null && latest !== requestRun) || ENDED_THREAD_STATUS.has(thread.status);
  }
  if (thread.activeRunId !== null || !ENDED_THREAD_STATUS.has(thread.status)) return false;
  const at = (value: unknown) => Date.parse(isoOrNull(value) ?? "");
  const created = at(request.createdAt);
  return Number.isFinite(created) && at(thread.latestRunCompletedAt) >= created;
}

/** The run each pending approval was first seen asked in, by request id (bounded, oldest out). */
const requestRuns = new Map<string, string>();
const REQUEST_RUNS_MAX = 1_000;

function requestRunOf(thread: Pick<OrchestrationV2ThreadShell, "pendingRuntimeRequest" | "activeRunId">): string | null {
  const request = thread.pendingRuntimeRequest;
  if (!request) return null;
  const known = requestRuns.get(request.id);
  if (known !== undefined || thread.activeRunId === null) return known ?? null;
  requestRuns.set(request.id, thread.activeRunId);
  if (requestRuns.size > REQUEST_RUNS_MAX) requestRuns.delete(requestRuns.keys().next().value!);
  return thread.activeRunId;
}

export function toAttentionInput(thread: OrchestrationV2ThreadShell): AttentionInput {
  return {
    status: thread.status,
    pendingRuntimeRequest:
      thread.pendingRuntimeRequest && !shellRequestEndedWithRun(thread, requestRunOf(thread))
        ? { id: thread.pendingRuntimeRequest.id, kind: thread.pendingRuntimeRequest.kind, createdAt: isoOrNull(thread.pendingRuntimeRequest.createdAt) }
        : null,
    lastError: providerWords(thread.lastError ?? null),
    lastErrorClass: thread.lastErrorClass ?? null,
    lastErrorCode: thread.lastErrorCode ?? null,
    latestRunCompletedAt: isoOrNull(thread.latestRunCompletedAt),
    lastVisitedAt: isoOrNull(thread.lastVisitedAt),
    activityRunStatus: thread.activityRunStatus ?? null,
    backgroundTasks: thread.pendingBackgroundTasks?.length ?? 0,
    backgroundHelpers: (thread.pendingBackgroundTasks ?? []).flatMap((task) => (task.kind === "subagent" && "childThreadId" in task && task.childThreadId ? [String(task.childThreadId)] : [])),
    blockedOnThreadWait: thread.blockedOnThreadWait === true,
  };
}

export function toThreadSummary(thread: OrchestrationV2ThreadShell): ThreadSummary {
  return {
    ...toAttentionInput(thread),
    id: thread.id,
    projectId: thread.projectId,
    helperOf: helperParentOf(thread),
    title: thread.title,
    model: modelRef(thread.modelSelection),
    providerInstanceId: thread.providerInstanceId,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    activeRunId: thread.activeRunId,
    latestRunId: thread.latestRunId ?? null,
    lastMessage: thread.latestVisibleMessage
      ? { role: thread.latestVisibleMessage.role, text: thread.latestVisibleMessage.text }
      : null,
    latestRunStartedAt: isoOrNull(thread.latestRunStartedAt),
    latestUserMessageAt: isoOrNull(thread.latestUserMessageAt),
    createdAt: isoOrNull(thread.createdAt) ?? "",
    updatedAt: isoOrNull(thread.updatedAt) ?? "",
    pinnedAt: isoOrNull(thread.pinnedAt),
    settledAt: isoOrNull(thread.settledAt),
    snoozedUntil: isoOrNull(thread.snoozedUntil),
    archivedAt: isoOrNull(thread.archivedAt),
    autoSettleDisabledAt: isoOrNull(thread.autoSettleDisabledAt),
  };
}

export function toProjectSummary(project: OrchestrationProjectShell): ProjectSummary {
  return {
    id: project.id,
    title: project.title,
    workspaceRoot: project.workspaceRoot,
    defaultModel: project.defaultModelSelection ? modelRef(project.defaultModelSelection) : null,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

export const EMPTY_SHELL: ShellView = Object.freeze({
  status: "empty",
  loaded: false,
  error: null,
  projects: [],
  threads: [],
  archivedThreads: [],
});

// T3's shell reducer keeps the object of every row an update didn't touch, and the projects list
// while only threads change. Mapping keeps that: one summary per source row and one list per
// source list, so an update to one thread leaves every other ThreadSummary, and the projects
// array, identical (consumers memoize on them; QA-042).
const projectSummaries = new WeakMap<OrchestrationProjectShell, ProjectSummary>();
const threadSummaries = new WeakMap<OrchestrationV2ThreadShell, ThreadSummary>();
const projectLists = new WeakMap<ReadonlyArray<OrchestrationProjectShell>, ReadonlyArray<ProjectSummary>>();
const threadLists = new WeakMap<ReadonlyArray<OrchestrationV2ThreadShell>, ReadonlyArray<ThreadSummary>>();

function summaryOf<S extends object, T>(cache: WeakMap<S, T>, row: S, map: (row: S) => T): T {
  let summary = cache.get(row);
  if (summary === undefined) {
    summary = map(row);
    cache.set(row, summary);
  }
  return summary;
}

function projectList(rows: ReadonlyArray<OrchestrationProjectShell>): ReadonlyArray<ProjectSummary> {
  let list = projectLists.get(rows);
  if (list === undefined) {
    list = rows.map((row) => summaryOf(projectSummaries, row, toProjectSummary));
    projectLists.set(rows, list);
  }
  return list;
}

function threadList(rows: ReadonlyArray<OrchestrationV2ThreadShell>): ReadonlyArray<ThreadSummary> {
  let list = threadLists.get(rows);
  if (list === undefined) {
    list = rows.filter((thread) => !thread.deletedAt).map((row) => summaryOf(threadSummaries, row, toThreadSummary));
    threadLists.set(rows, list);
  }
  return list;
}

export function toShellView(state: EnvironmentShellState): ShellView {
  const snapshot = Option.getOrNull(state.snapshot);
  if (snapshot === null) return { ...EMPTY_SHELL, status: state.status, error: Option.getOrNull(state.error)?.message ?? null };
  return {
    status: state.status,
    loaded: true,
    error: Option.getOrNull(state.error)?.message ?? null,
    projects: projectList(snapshot.projects),
    threads: threadList(snapshot.threads),
    archivedThreads: threadList(snapshot.archivedThreads),
  };
}

/**
 * When you last looked at a thread, as the server has it now: its `lastVisitedAt` (null: never
 * opened), or undefined while that is not known. A shell painted from this browser's cache, or
 * still catching up, is not known: the cache is written at most every 10 s (client-runtime
 * `runCachePersistence`), so it can hold a mark from before your last visit.
 */
export function serverVisitMark(view: ShellView, threadId: string): string | null | undefined {
  if (view.status !== "live") return undefined;
  const thread = view.threads.find((entry) => entry.id === threadId);
  return thread === undefined ? undefined : thread.lastVisitedAt;
}

/**
 * One item of the live shell stream (`orchestration.subscribeShell`) as a plain view, for Node
 * watchers (the launcher's notifier). Archived and deleted threads leave the active set
 * (`thread-removed`); kinds this version does not know are `unknown`. A snapshot that carries
 * `resolvedRepositoryIdentityRoots` is T3's metadata-only project enrichment (its `threads` are
 * empty and it replaces nothing; client-runtime `mergeShellSnapshotProjects`): `enrichment`.
 */
export function toShellItemView(item: OrchestrationV2ShellStreamItem): ShellItemView {
  switch (item.kind) {
    case "snapshot":
      if (item.resolvedRepositoryIdentityRoots !== undefined) return { kind: "enrichment" };
      return {
        kind: "snapshot",
        projects: item.snapshot.projects.map(toProjectSummary),
        threads: item.snapshot.threads.filter((thread) => !thread.deletedAt).map(toThreadSummary),
      };
    case "project.updated":
      return { kind: "project", project: toProjectSummary(item.project) };
    case "project.removed":
      return { kind: "project-removed", projectId: item.projectId };
    case "thread.updated":
      return item.location === "archive" || item.thread.deletedAt ? { kind: "thread-removed", threadId: item.thread.id } : { kind: "thread", thread: toThreadSummary(item.thread) };
    case "thread.removed":
      return { kind: "thread-removed", threadId: item.threadId };
    case "synchronized":
      return { kind: "synchronized" };
    default:
      return { kind: "unknown" };
  }
}

const NO_SHELL = Atom.make<ShellView>(EMPTY_SHELL);
const NO_ARCHIVE = Atom.make<ArchivedShellView>({ status: "idle", threads: [] });
const NO_OLDER: OlderChatsView = { status: "idle", count: 0, threads: [] };
const NO_OLDER_ATOM = Atom.make<OlderChatsView>(NO_OLDER);

/** T3 reads older settled threads 25 to a page; a Bot's chats past 8 pages (200) stay unread. */
export const OLDER_CHATS_PAGE_SIZE = 25;
export const OLDER_CHATS_MAX_PAGES = 8;

/** How many pages to read for a project the shell left `count` settled threads of. */
export function olderChatPages(count: number): number {
  return Math.min(OLDER_CHATS_MAX_PAGES, Math.ceil(Math.max(0, count) / OLDER_CHATS_PAGE_SIZE));
}

/** One project's older settled threads from client-runtime's pages (`pagesAtom`), as plain summaries. */
export function toOlderChatsView(
  count: number,
  pages: { readonly reads: ReadonlyArray<OrchestrationV2ThreadFamily>; readonly status: "ready" | "pending" | "failed" },
  projectId: string,
): OlderChatsView {
  if (count <= 0) return NO_OLDER;
  const rows = pages.reads.flatMap((page) => page.threads).filter((thread) => thread.projectId === projectId);
  const threads = threadList(rows.filter((thread, index) => rows.findIndex((other) => other.id === thread.id) === index));
  return { status: pages.status === "ready" ? "ready" : pages.status === "failed" ? "error" : "loading", count, threads };
}

export function makeShell(rt: T3Runtime) {
  const { shell, orchestration } = rt.core;
  const family = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => toShellView(get(shell.stateValueAtom(environmentId)))).pipe(
      Atom.withLabel(`t3-adapter:shell:${environmentId}`),
    ),
  );
  // T3 keeps archived threads out of the shell stream: they are their own query (T3 web's archive page).
  const archivedQuery = (environmentId: EnvironmentId) => orchestration.archivedShellSnapshot({ environmentId, input: {} });
  const archivedFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): ArchivedShellView => {
      const result = get(archivedQuery(environmentId));
      const snapshot = Option.getOrNull(AsyncResult.value(result));
      if (snapshot !== null) return { status: "ready", threads: threadList(snapshot.threads) };
      return { status: result._tag === "Failure" ? "error" : "loading", threads: [] };
    }).pipe(Atom.withLabel(`t3-adapter:shell:archived:${environmentId}`)),
  );
  const { olderSettled } = rt.core;
  const olderFamily = Atom.family((key: string) => {
    const [environmentId, projectId] = JSON.parse(key) as [EnvironmentId, ProjectId];
    return Atom.make((get): OlderChatsView => {
      const older = get(olderSettled.olderSettledAtom(environmentId));
      const count = older?.counts.get(projectId) ?? 0;
      if (count === 0) return NO_OLDER;
      return toOlderChatsView(count, get(olderSettled.pagesAtom({ environmentId, projectIds: [projectId] }, olderChatPages(count))), projectId);
    }).pipe(Atom.withLabel(`t3-adapter:shell:older:${key}`));
  });
  return {
    /** Projects and threads of a server; EMPTY_SHELL for `null`. */
    atom: (environmentId: EnvironmentId | null) => (environmentId === null ? NO_SHELL : family(environmentId)),
    /** The server's archived threads, read once (refresh `archivedQuery` after an archive or unarchive); idle for `null`. */
    archivedAtom: (environmentId: EnvironmentId | null) => (environmentId === null ? NO_ARCHIVE : archivedFamily(environmentId)),
    /** One project's settled threads older than the shell's cut, read only when the shell counts some; idle for `null`. */
    olderChatsAtom: (environmentId: EnvironmentId | null, projectId: string | null) =>
      environmentId === null || projectId === null ? NO_OLDER_ATOM : olderFamily(JSON.stringify([environmentId, projectId])),
    archivedQuery,
  };
}

export type Shell = ReturnType<typeof makeShell>;
