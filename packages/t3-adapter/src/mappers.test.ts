import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { botsInstanceUpsert, codexInstanceUpsert, hasBotsProviderInstance } from "./bots.ts";
import { botsInstanceEnvironment, botsProviderInstanceConfig, botsProviderStatus, cheapestClaudeModel } from "./botsInstance.ts";
import { toRoutineSchedule, toRoutineView, toUpsertInput } from "./routines.ts";
import { toT3ProviderInstance, toT3RuntimeMode } from "./modes.ts";
import { EMPTY_SHELL, isoOrNull, olderChatPages, OLDER_CHATS_MAX_PAGES, serverVisitMark, shellRequestEndedWithRun, toOlderChatsView, toShellItemView, toShellView, toThreadSummary } from "./shell.ts";
import { helperParentOf, TERMINAL_RUN_STATUSES, toThreadView } from "./threadView.ts";
import { RUNTIME_MODES } from "./types.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

const threadShell = {
  id: "t1",
  projectId: "p1",
  lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "t1" },
  title: "Chief",
  providerInstanceId: "claude-bots",
  modelSelection: { instanceId: "claude-bots", model: "claude-haiku-5-5" },
  runtimeMode: "approval-required",
  interactionMode: "default",
  activeRunId: null,
  status: "running",
  lastError: null,
  pendingRuntimeRequest: { id: "r1", kind: "command", createdAt: at("2026-10-14T09:59:00Z") },
  latestVisibleMessage: { id: "m1", role: "assistant", text: "hi", updatedAt: at("2026-10-14T09:59:00Z") },
  latestRunCompletedAt: at("2026-10-14T10:00:00Z"),
  latestRunStartedAt: at("2026-10-14T09:58:00Z"),
  latestUserMessageAt: at("2026-10-14T09:57:00Z"),
  lastVisitedAt: null,
  activityRunStatus: "running",
  createdAt: at("2026-10-14T08:00:00Z"),
  updatedAt: at("2026-10-14T10:00:00Z"),
  pinnedAt: at("2026-10-14T08:00:01Z"),
  settledAt: null,
  archivedAt: null,
  autoSettleDisabledAt: at("2026-10-14T08:00:02Z"),
  deletedAt: null,
} as never;

describe("a Bot's older settled chats (research 29 R6, T3 #24723)", () => {
  const row = (id: string, projectId: string) => ({ ...(threadShell as object), id, projectId, pinnedAt: null, settledAt: at("2026-10-01T00:00:00Z") }) as never;

  it("reads one page per 25 the shell left out, at most 8", () => {
    expect([0, 1, 25, 26, 30, 200, 900].map(olderChatPages)).toEqual([0, 1, 1, 2, 2, 8, OLDER_CHATS_MAX_PAGES]);
  });

  it("keeps the project's own rows once each, and says how the pages stand", () => {
    const pages = { reads: [{ snapshotSequence: 1, threads: [row("a", "p1"), row("x", "p2")] }, { snapshotSequence: 1, threads: [row("a", "p1"), row("b", "p1")] }], status: "ready" as const };
    const view = toOlderChatsView(5, pages as never, "p1");
    expect(view).toMatchObject({ status: "ready", count: 5 });
    expect(view.threads.map((thread) => thread.id)).toEqual(["a", "b"]);
    expect(toOlderChatsView(5, { reads: [], status: "pending" }, "p1")).toMatchObject({ status: "loading", threads: [] });
    expect(toOlderChatsView(5, { reads: [], status: "failed" }, "p1").status).toBe("error");
    // Nothing left out: idle, nothing read.
    expect(toOlderChatsView(0, pages as never, "p1")).toEqual({ status: "idle", count: 0, threads: [] });
  });
});

describe("shell mapping", () => {
  it("copies a thread shell into a plain ThreadSummary with ISO timestamps", () => {
    const summary = toThreadSummary(threadShell);
    expect(summary).toMatchObject({
      id: "t1",
      model: { instanceId: "claude-bots", model: "claude-haiku-5-5" },
      runtimeMode: "approval-required",
      pendingRuntimeRequest: { id: "r1", kind: "command", createdAt: "2026-10-14T09:59:00.000Z" },
      lastMessage: { role: "assistant", text: "hi" },
      latestRunCompletedAt: "2026-10-14T10:00:00.000Z",
      // Activity times for the roster (T3's updatedAt also moves when it reaps an idle agent).
      latestRunStartedAt: "2026-10-14T09:58:00.000Z",
      latestUserMessageAt: "2026-10-14T09:57:00.000Z",
      pinnedAt: "2026-10-14T08:00:01.000Z",
      autoSettleDisabledAt: "2026-10-14T08:00:02.000Z",
      snoozedUntil: null,
    });
    expect(JSON.parse(JSON.stringify(summary))).toEqual(summary);
    // Background work the agent left running (a session restart waits for it to end).
    expect(summary.backgroundTasks).toBe(0);
    expect(toThreadSummary({ ...(threadShell as object), pendingBackgroundTasks: [{ taskId: "b1", kind: "command" }, { taskId: "b2", kind: "subagent" }] } as never).backgroundTasks).toBe(2);
    // The helpers among them that have a chat of their own, by its id.
    expect(toThreadSummary({ ...(threadShell as object), pendingBackgroundTasks: [{ taskId: "b1", kind: "command" }, { taskId: "b2", kind: "subagent" }, { taskId: "b3", kind: "subagent", childThreadId: "t9" }] } as never)).toMatchObject({ backgroundTasks: 3, backgroundHelpers: ["t9"] });
  });

  it("keeps T3's class and code for the latest failure, so a sign-in is known by its code", () => {
    const failed = toThreadSummary({ ...(threadShell as object), status: "failed", lastError: "Claude gave up after its retries.", lastErrorClass: "provider_error", lastErrorCode: "api_error_401" } as never);
    expect(failed).toMatchObject({ lastError: "Claude gave up after its retries.", lastErrorClass: "provider_error", lastErrorCode: "api_error_401" });
    // An older server that sends neither: null, never undefined.
    expect(toThreadSummary(threadShell)).toMatchObject({ lastErrorClass: null, lastErrorCode: null });
  });

  it("names a helper's parent chat (a T3 subagent), never a fork's or a top-level chat's", () => {
    const lineage = (relationshipToParent: string | null, parentThreadId: string | null) => ({ ...(threadShell as object), lineage: { parentThreadId, relationshipToParent, rootThreadId: "t0" } }) as never;
    expect(toThreadSummary(lineage("subagent", "t0")).helperOf).toBe("t0");
    expect(toThreadSummary(lineage("fork", "t0")).helperOf).toBeNull();
    expect(toThreadSummary(lineage(null, null)).helperOf).toBeNull();
    expect(helperParentOf({ lineage: { parentThreadId: "t0", relationshipToParent: "subagent" } })).toBe("t0");
  });

  it("drops an approval T3 left pending on a run that already ended (RC-05)", () => {
    // Never seen asked here (the app loaded after the run): only an ended latest run tells.
    const stopped = { ...(threadShell as object), status: "interrupted", activityRunStatus: null } as never;
    expect(toThreadSummary(stopped).pendingRuntimeRequest).toBeNull();
    expect(toThreadSummary({ ...(stopped as object), status: "failed" } as never).pendingRuntimeRequest).toBeNull();
    expect(toThreadSummary({ ...(stopped as object), status: "completed" } as never).pendingRuntimeRequest).toBeNull();
    // Still open: background work, an idle thread, a request asked after the end.
    expect(toThreadSummary({ ...(stopped as object), status: "waiting" } as never).pendingRuntimeRequest).not.toBeNull();
    expect(toThreadSummary({ ...(stopped as object), status: "idle" } as never).pendingRuntimeRequest).not.toBeNull();
    expect(
      toThreadSummary({ ...(stopped as object), pendingRuntimeRequest: { id: "r2", kind: "command", createdAt: at("2026-10-14T10:00:01Z") } } as never).pendingRuntimeRequest,
    ).not.toBeNull();
    // A question may be one answered by message, which outlives its run: the shell can't tell.
    expect(
      toThreadSummary({ ...(stopped as object), pendingRuntimeRequest: { id: "r3", kind: "user_input", createdAt: at("2026-10-14T09:59:00Z") } } as never).pendingRuntimeRequest,
    ).toMatchObject({ id: "r3" });
  });

  it("decides by the run the request was first seen asked in, never by start times", () => {
    const request = { id: "rq-runs", kind: "file-change", createdAt: at("2026-10-14T09:59:00Z") };
    const row = (fields: object) => ({ ...(threadShell as object), pendingRuntimeRequest: request, ...fields }) as never;
    expect(toThreadSummary(row({ status: "running", activeRunId: "run-1", latestRunId: "run-1" })).pendingRuntimeRequest).toMatchObject({ id: "rq-runs" });
    // A steer restart moves the run's start past the request: the same run, still open.
    expect(toThreadSummary(row({ status: "running", activeRunId: "run-1", latestRunId: "run-1", latestRunStartedAt: at("2026-10-14T10:05:00Z") })).pendingRuntimeRequest).not.toBeNull();
    // Its run waits on background work: open. Stopped, or a later run works or ran: closed.
    expect(toThreadSummary(row({ status: "waiting", activeRunId: null, latestRunId: "run-1" })).pendingRuntimeRequest).not.toBeNull();
    expect(toThreadSummary(row({ status: "interrupted", activeRunId: null, latestRunId: "run-1" })).pendingRuntimeRequest).toBeNull();
    expect(toThreadSummary(row({ status: "running", activeRunId: "run-2", latestRunId: "run-2" })).pendingRuntimeRequest).toBeNull();
    expect(toThreadSummary(row({ status: "idle", activeRunId: null, latestRunId: "run-2" })).pendingRuntimeRequest).toBeNull();
    // The rule itself, without the memory.
    const shell = (fields: object) => ({ pendingRuntimeRequest: request, activeRunId: null, latestRunId: null, status: "running", latestRunCompletedAt: null, ...fields }) as never;
    expect(shellRequestEndedWithRun(shell({ activeRunId: "run-1" }), "run-1")).toBe(false);
    expect(shellRequestEndedWithRun(shell({ activeRunId: "run-2" }), "run-1")).toBe(true);
    // Never seen asked while a run works: it can't be told apart (the chat view closes it in T3).
    expect(shellRequestEndedWithRun(shell({ activeRunId: "run-2", latestRunId: "run-2" }))).toBe(false);
    // A queued run is latest while the one that asked still finishes: not dead yet.
    expect(shellRequestEndedWithRun(shell({ status: "queued", latestRunId: "run-2" }), "run-1")).toBe(false);
    // …but while another run is active, the asking run is over, queued or not.
    expect(shellRequestEndedWithRun(shell({ status: "queued", activeRunId: "run-2", latestRunId: "run-3" }), "run-1")).toBe(true);
    expect(shellRequestEndedWithRun(shell({ status: "queued", latestRunId: "run-2", latestRunCompletedAt: at("2026-10-14T10:00:00Z") }))).toBe(false);
    expect(toThreadSummary(row({ status: "queued", activeRunId: null, latestRunId: "run-3" })).pendingRuntimeRequest).not.toBeNull();
  });

  it("maps the live shell stream for Node watchers: latest run id, removals, enrichment", () => {
    const project = { id: "p1", title: "Chief", workspaceRoot: "/b/chief", defaultModelSelection: null, createdAt: "2026-10-14T08:00:00Z", updatedAt: "2026-10-14T08:00:00Z" };
    const withRun = { ...(threadShell as object), latestRunId: "run-9" } as never;
    const snapshot = toShellItemView({ kind: "snapshot", snapshot: { projects: [project], threads: [withRun, { ...(threadShell as object), id: "t2", deletedAt: at("2026-10-14T11:00:00Z") }], archivedThreads: [] } } as never);
    expect(snapshot.kind).toBe("snapshot");
    if (snapshot.kind !== "snapshot") return;
    expect(snapshot.threads.map((thread) => [thread.id, thread.latestRunId])).toEqual([["t1", "run-9"]]);
    expect(snapshot.projects[0]).toMatchObject({ id: "p1", workspaceRoot: "/b/chief" });
    // T3's metadata-only refresh carries no threads and must not replace a watcher's.
    expect(toShellItemView({ kind: "snapshot", snapshot: { projects: [project], threads: [], archivedThreads: [] }, resolvedRepositoryIdentityRoots: ["/b/chief"] } as never)).toEqual({ kind: "enrichment" });
    expect(toShellItemView({ kind: "thread.updated", sequence: 3, location: "active", thread: withRun } as never)).toMatchObject({ kind: "thread", thread: { id: "t1", latestRunId: "run-9" } });
    expect(toShellItemView({ kind: "thread.updated", sequence: 4, location: "archive", thread: withRun } as never)).toEqual({ kind: "thread-removed", threadId: "t1" });
    expect(toShellItemView({ kind: "thread.removed", sequence: 5, location: "active", threadId: "t1" } as never)).toEqual({ kind: "thread-removed", threadId: "t1" });
    expect(toShellItemView({ kind: "project.removed", sequence: 6, projectId: "p1" } as never)).toEqual({ kind: "project-removed", projectId: "p1" });
    expect(toShellItemView({ kind: "synchronized" } as never)).toEqual({ kind: "synchronized" });
    expect(toShellItemView({ kind: "something.new" } as never)).toEqual({ kind: "unknown" });
  });

  it("drops deleted threads and keeps archived ones apart", () => {
    const view = toShellView({
      status: "live",
      error: Option.none(),
      snapshot: Option.some({
        projects: [{ id: "p1", title: "Chief", workspaceRoot: "/b/chief", defaultModelSelection: null, createdAt: "2026-10-14T08:00:00Z", updatedAt: "2026-10-14T08:00:00Z" }],
        threads: [threadShell, { ...(threadShell as object), id: "t2", deletedAt: at("2026-10-14T11:00:00Z") }],
        archivedThreads: [{ ...(threadShell as object), id: "t3", archivedAt: at("2026-10-14T11:00:00Z") }],
      }),
    } as never);
    expect(view.loaded).toBe(true);
    expect(view.threads.map((thread) => thread.id)).toEqual(["t1"]);
    expect(view.archivedThreads.map((thread) => thread.id)).toEqual(["t3"]);
    expect(view.projects[0]).toMatchObject({ id: "p1", workspaceRoot: "/b/chief", defaultModel: null });
  });

  it("keeps the summaries and lists of rows an update didn't touch (as T3's reducer keeps the rows)", () => {
    const projects = [{ id: "p1", title: "Chief", workspaceRoot: "/b/chief", defaultModelSelection: null, createdAt: "2026-10-14T08:00:00Z", updatedAt: "2026-10-14T08:00:00Z" }];
    const other = { ...(threadShell as object), id: "t2" };
    const state = (threads: ReadonlyArray<unknown>) => ({ status: "live", error: Option.none(), snapshot: Option.some({ projects, threads, archivedThreads: [] }) }) as never;
    const before = toShellView(state([threadShell, other]));
    // T3 replaced one row (a new threads array, the projects array as it was).
    const after = toShellView(state([{ ...(threadShell as object), title: "Renamed" }, other]));
    expect(after.projects).toBe(before.projects);
    expect(after.threads).not.toBe(before.threads);
    expect(after.threads[1]).toBe(before.threads[1]);
    expect(after.threads[0]).not.toBe(before.threads[0]);
    expect(after.threads[0]?.title).toBe("Renamed");
  });

  it("reads when you last looked only from a live shell, never from this browser's cache", () => {
    const state = (status: string, lastVisitedAt: unknown) => ({ status, error: Option.none(), snapshot: Option.some({ projects: [], threads: [{ ...(threadShell as object), lastVisitedAt }], archivedThreads: [] }) }) as never;
    const mark = at("2026-10-14T10:00:00Z");
    // A reload paints the cache first, and the cache is written at most every 10 s: its mark may be from before your last visit.
    expect(serverVisitMark(toShellView(state("cached", mark)), "t1")).toBeUndefined();
    expect(serverVisitMark(toShellView(state("synchronizing", mark)), "t1")).toBeUndefined();
    expect(serverVisitMark(toShellView(state("live", mark)), "t1")).toBe("2026-10-14T10:00:00.000Z");
    // Never opened: known, and null. A thread the shell doesn't have: not known.
    expect(serverVisitMark(toShellView(state("live", null)), "t1")).toBeNull();
    expect(serverVisitMark(toShellView(state("live", mark)), "t9")).toBeUndefined();
    expect(serverVisitMark(EMPTY_SHELL, "t1")).toBeUndefined();
  });

  it("normalizes any timestamp shape", () => {
    expect(isoOrNull(null)).toBeNull();
    expect(isoOrNull("2026-10-14T10:00:00Z")).toBe("2026-10-14T10:00:00Z");
    expect(isoOrNull({ epochMilliseconds: 0 })).toBe("1970-01-01T00:00:00.000Z");
  });
});

describe("routines mapping", () => {
  it("maps schedules, with an unknown fallback for new trigger types", () => {
    expect(toRoutineSchedule({ type: "interval", everyMs: 60_000 } as never)).toEqual({ type: "interval", everyMs: 60_000 });
    expect(toRoutineSchedule({ type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2] } as never)).toEqual({
      type: "daily",
      timeOfDay: "07:30",
      weekdays: [1, 2],
    });
    expect(toRoutineSchedule({ type: "once", runAt: "2026-10-17T07:00:00.000Z" } as never)).toEqual({ type: "once", runAt: "2026-10-17T07:00:00.000Z" });
    expect(toRoutineSchedule({ type: "cron", expr: "* * * * *" } as never)).toMatchObject({ type: "unknown" });
  });

  it("upserts a once routine as T3's one-time schedule, and says where each run goes", () => {
    const base = { environmentId: "e" as never, title: "Dentist", prompt: "Remind me", enabled: true, projectId: "p1" as never, model: { instanceId: "claude-bots", model: "claude-haiku-5-5" } };
    expect(toUpsertInput({ ...base, schedule: { type: "once", runAt: "2026-10-17T07:00:00.000Z" }, threadId: "t1" as never })).toMatchObject({ schedule: { type: "once", runAt: "2026-10-17T07:00:00.000Z" }, threadId: "t1", threadMode: "continue" });
    expect(toUpsertInput({ ...base, schedule: { type: "interval", everyMs: 3_600_000 }, threadId: "t1" as never, freshSession: true })).toMatchObject({ threadId: "t1", threadMode: "fresh_session" });
    expect(toUpsertInput({ ...base, schedule: { type: "interval", everyMs: 3_600_000 }, threadId: null, freshSession: true })).toMatchObject({ threadId: null, threadMode: "new_thread" });
  });

  it("always upserts Supervised, on the thread's root workspace", () => {
    const input = toUpsertInput({
      environmentId: "e" as never,
      id: "task-1",
      title: "Morning brief",
      prompt: "Summarize my inbox",
      enabled: true,
      schedule: { type: "daily", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
      projectId: "p1" as never,
      threadId: "t1" as never,
      model: { instanceId: "claude-bots", model: "claude-haiku-5-5" },
    });
    expect(input).toMatchObject({
      id: "task-1",
      requireExisting: true,
      runtimeMode: "approval-required",
      workspaceStrategy: { type: "root" },
      schedule: { type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 2, 3, 4, 5] },
    });
  });

  it("copies a scheduled task into a RoutineView", () => {
    const view = toRoutineView({
      id: "task-1",
      title: "Brief",
      prompt: "p",
      enabled: false,
      schedule: { type: "interval", everyMs: 3_600_000 },
      projectId: "p1",
      threadId: null,
      modelSelection: { instanceId: "claude-bots", model: "m" },
      runtimeMode: "approval-required",
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: "never",
      lastRunError: null,
      runCount: 0,
      createdBy: "user",
      creationSource: "web",
      createdAt: "2026-10-14T09:00:00.000Z",
      updatedAt: "2026-10-14T09:05:00.000Z",
    } as never);
    expect(view).toMatchObject({
      id: "task-1",
      enabled: false,
      schedule: { type: "interval" },
      // A server from before thread modes: a thread-less task makes a new chat per run.
      threadMode: "new_thread",
      model: { instanceId: "claude-bots" },
      createdAt: "2026-10-14T09:00:00.000Z",
      createdBy: "user",
      creationSource: "web",
    });
  });
});

describe("thread view", () => {
  it("flattens visible items with native ids, questions, secret status and tool source", () => {
    const base = { threadId: "t1", runId: "run1", nodeId: null, providerThreadId: null, providerTurnId: "pt1", parentItemId: null, ordinal: 0, title: null, startedAt: null, completedAt: null, updatedAt: at("2026-10-14T10:00:00Z") };
    const projection = {
      thread: { id: "t1", title: "Chief", lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "t1" }, modelSelection: { instanceId: "claude-bots", model: "m" }, runtimeMode: "approval-required" },
      runs: [{ id: "run1", status: "rolled_back" }],
      messages: [{ id: "m1", role: "user", text: "hi" }],
      runtimeRequests: [{ id: "r1", kind: "user_input", status: "pending" }],
      turnItems: [],
      visibleTurnItems: [
        { item: { ...base, id: "a", type: "user_input_request", status: "waiting", requestId: "r1", nativeItemRef: { driver: "claudeAgent", nativeId: "toolu_1", strength: "strong" }, questions: [{ id: "q1", header: "City", question: "Where?", options: [{ label: "Lisbon", description: "PT" }] }] } },
        { item: { ...base, id: "b", type: "secret_request", status: "waiting", nativeItemRef: null, label: "API key", reason: "r", secretStatus: "pending" } },
        { item: { ...base, id: "c", type: "dynamic_tool", status: "completed", nativeItemRef: null, toolName: "mcp__x__y", input: { q: 1 }, toolSource: { key: "k", name: "Browser", kind: "browser" } } },
      ],
    } as never;
    const view = toThreadView(projection);
    expect(view.helperOf).toBeNull();
    expect(view.running).toBe(false);
    expect(view.items.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(view.items[0]).toMatchObject({ nativeId: "toolu_1", providerTurnId: "pt1", requestId: "r1", questions: [{ id: "q1", options: [{ label: "Lisbon", value: null }] }] });
    expect(view.items[1]?.secretStatus).toBe("pending");
    expect(view.items[2]).toMatchObject({ toolName: "mcp__x__y", input: '{"q":1}', toolSource: { kind: "browser" } });
    expect(TERMINAL_RUN_STATUSES.has("rolled_back")).toBe(true);
  });
});

describe("plain inputs to T3", () => {
  it("refuses unknown runtime modes and maps provider instances", () => {
    expect(toT3RuntimeMode(RUNTIME_MODES.supervised)).toBe("approval-required");
    expect(() => toT3RuntimeMode("yolo")).toThrow(/unknown runtime mode/);
    expect(toT3ProviderInstance({ driver: "acpRegistry", environment: [{ name: "A", value: "1" }] })).toEqual({
      driver: "acpRegistry",
      environment: [{ name: "A", value: "1", sensitive: false }],
    });
  });

  it("keeps T3's runtime out of the package API", async () => {
    const api = await import("./index.ts");
    expect("makeT3Runtime" in api).toBe(false);
    expect("wrapCommand" in api).toBe(false);
  });
});

describe("bots provider instance", () => {
  it("points the claudeAgent instance at the launcher's config dir", () => {
    expect(botsProviderInstanceConfig("/s/claude-bots")).toEqual({
      driver: "claudeAgent",
      displayName: "Bots (Claude)",
      enabled: true,
      config: { homePath: "/s/claude-bots", idleCompaction: "beforeCacheExpires", launchArgs: '--settings "/s/control/bots-gate/gate.json"' },
    });
    const settings = { providerInstances: { "claude-bots": botsProviderInstanceConfig("/s/claude-bots") } } as never;
    expect(hasBotsProviderInstance(settings, "claude-bots", "/s/claude-bots")).toBe(true);
    expect(hasBotsProviderInstance(settings, "claude-bots", "/elsewhere")).toBe(false);
    expect(hasBotsProviderInstance(null, "claude-bots", "/s/claude-bots")).toBe(false);
  });

  it("pins claude-bots' launch args and binary: one of its own is replaced by the managed instance (the T3 guard's hook)", () => {
    const managed = botsProviderInstanceConfig("/s/claude-bots");
    const withConfig = (config: Record<string, unknown>) => ({ providerInstances: { "claude-bots": { ...managed, config: { ...managed.config, ...config } } } }) as never;
    expect(hasBotsProviderInstance(withConfig({ binaryPath: "claude" }), "claude-bots", "/s/claude-bots")).toBe(true);
    // Without the Bots' gate (an install from before it, or taken out by hand): not the managed one.
    for (const launchArgs of ["", undefined]) expect(hasBotsProviderInstance(withConfig({ launchArgs }), "claude-bots", "/s/claude-bots")).toBe(false);
    expect(hasBotsProviderInstance(withConfig({ launchArgs: '--settings {"disableAllHooks":true}' }), "claude-bots", "/s/claude-bots")).toBe(false);
    expect(hasBotsProviderInstance(withConfig({ launchArgs: "--settings /tmp/hooks-off.json" }), "claude-bots", "/s/claude-bots")).toBe(false);
    expect(hasBotsProviderInstance(withConfig({ binaryPath: "/tmp/claude-without-hooks" }), "claude-bots", "/s/claude-bots")).toBe(false);
    expect(hasBotsProviderInstance(withConfig({ launchArgs: 7 }), "claude-bots", "/s/claude-bots")).toBe(false);
    const upsert = botsInstanceUpsert(withConfig({ launchArgs: '--settings {"disableAllHooks":true}', binaryPath: "/tmp/claude" }), { instanceId: "claude-bots", configDir: "/s/claude-bots" });
    expect(upsert?.config).toEqual({ homePath: "/s/claude-bots", idleCompaction: "beforeCacheExpires", launchArgs: '--settings "/s/control/bots-gate/gate.json"' });
  });

  it("registers it off when asked (a dev launcher without --with-claude), and never counts an off instance as on or the other way", () => {
    expect(botsProviderInstanceConfig("/s/claude-bots", [], false)).toMatchObject({ enabled: false, config: { homePath: "/s/claude-bots" } });
    const off = { providerInstances: { "claude-bots": botsProviderInstanceConfig("/s/claude-bots", [], false) } } as never;
    const on = { providerInstances: { "claude-bots": botsProviderInstanceConfig("/s/claude-bots") } } as never;
    expect(hasBotsProviderInstance(off, "claude-bots", "/s/claude-bots", [], false)).toBe(true);
    expect(hasBotsProviderInstance(on, "claude-bots", "/s/claude-bots", [], false)).toBe(false);
    expect(hasBotsProviderInstance(off, "claude-bots", "/s/claude-bots")).toBe(false);
  });

  it("carries the launcher's managed PATH and keeps the instance's own variables", () => {
    const path = [{ name: "PATH", value: "/s/tools/bin:/usr/bin" }];
    expect(botsProviderInstanceConfig("/s/claude-bots", path)).toMatchObject({ environment: path, config: { homePath: "/s/claude-bots" } });
    const bare = { providerInstances: { "claude-bots": botsProviderInstanceConfig("/s/claude-bots") } } as never;
    // Tools appeared (or PATH changed): the instance needs the upsert.
    expect(hasBotsProviderInstance(bare, "claude-bots", "/s/claude-bots", path)).toBe(false);
    const own = [
      { name: "AWS_PROFILE", value: "bots" },
      { name: "API_TOKEN", value: "", sensitive: true, valueRedacted: true },
      { name: "PATH", value: "/old/tools:/usr/bin" },
    ];
    const merged = botsInstanceEnvironment(own, path);
    expect(merged).toEqual([own[0], own[1], { name: "PATH", value: "/s/tools/bin:/usr/bin" }]);
    const current = { providerInstances: { "claude-bots": botsProviderInstanceConfig("/s/claude-bots", merged) } } as never;
    expect(hasBotsProviderInstance(current, "claude-bots", "/s/claude-bots", path)).toBe(true);
    // No tools any more: a managed PATH left on the instance is removed by the next upsert.
    expect(hasBotsProviderInstance(current, "claude-bots", "/s/claude-bots", [])).toBe(false);
    expect(botsInstanceEnvironment(merged, [])).toEqual([own[0], own[1]]);
  });

  it("registers the launcher's home pointers and provider env as claude-bots' managed environment (the pointer gap)", () => {
    const launcher = [
      { name: "PATH", value: "/s/tools/bin:/usr/bin" },
      { name: "AWS_CONFIG_FILE", value: "/home/u/.aws/config" },
      { name: "TOOLS_HOME", value: "/home/u/.tools" },
      { name: "WRAPPER_SKIP_SETUP", value: "1" },
      { name: "TMPDIR", value: "/s/bot-tmp" },
      { name: "CLAUDE_CODE_TMPDIR", value: "/s/bot-tmp" },
    ];
    const own = [{ name: "AWS_PROFILE", value: "bots" }, { name: "TOOLS_HOME", value: "/stale" }];
    const environment = botsInstanceEnvironment(own, launcher);
    expect(environment).toEqual([own[0], ...launcher]);
    const settings = { providerInstances: { "claude-bots": botsProviderInstanceConfig("/s/claude-bots", environment) } } as never;
    expect(hasBotsProviderInstance(settings, "claude-bots", "/s/claude-bots", launcher)).toBe(true);
    // Without the pointer (what Set up wrote before): not the managed instance, so Set up rewrites it.
    const before = { providerInstances: { "claude-bots": botsProviderInstanceConfig("/s/claude-bots", environment.filter((entry) => entry.name !== "TOOLS_HOME")) } } as never;
    expect(hasBotsProviderInstance(before, "claude-bots", "/s/claude-bots", launcher)).toBe(false);
  });

  it("reports status from the server's providers and picks a Haiku", () => {
    expect(botsProviderStatus(null)).toMatchObject({ configured: false, authenticated: false });
    const info = {
      serverVersion: "x",
      providers: [
        {
          instanceId: "claude-bots",
          driver: "claudeAgent",
          displayName: null,
          enabled: true,
          installed: true,
          status: "ready",
          authStatus: "authenticated",
          authLabel: "me@example.com",
          message: null,
          homePath: "/s/claude-bots",
          models: [],
          imageAttachments: true,
        },
      ],
    };
    expect(botsProviderStatus(info)).toMatchObject({ configured: true, authenticated: true, homePath: "/s/claude-bots" });
    expect(cheapestClaudeModel([{ slug: "claude-opus-5-5" }, { slug: "claude-haiku-5-5" }])).toBe("claude-haiku-5-5");
    expect(cheapestClaudeModel([{ slug: "claude-opus-5-5" }])).toBeNull();
  });
});

describe("Set up's ensure decisions (input → the registered instance)", () => {
  const launcher = [
    { name: "PATH", value: "/s/tools/bin:/usr/bin" },
    { name: "AWS_CONFIG_FILE", value: "/home/u/.aws/config" },
    { name: "TOOLS_HOME", value: "/home/u/.tools" },
    { name: "TMPDIR", value: "/s/tmp" },
  ];
  it("claude-bots: registers every launcher name and value, then is a no-op", () => {
    const first = botsInstanceUpsert(null, { instanceId: "claude-bots", configDir: "/s/claude-bots", environment: launcher });
    expect(first).toEqual({ driver: "claudeAgent", displayName: "Bots (Claude)", enabled: true, environment: launcher, config: { homePath: "/s/claude-bots", idleCompaction: "beforeCacheExpires", launchArgs: '--settings "/s/control/bots-gate/gate.json"' } });
    const settings = { providerInstances: { "claude-bots": first } } as never;
    expect(botsInstanceUpsert(settings, { instanceId: "claude-bots", configDir: "/s/claude-bots", environment: launcher })).toBeNull();
    // Off for a dev launcher without --with-claude: still the same environment.
    expect(botsInstanceUpsert(null, { instanceId: "claude-bots", configDir: "/s/claude-bots", environment: launcher, enabled: false })).toMatchObject({ enabled: false, environment: launcher });
  });
  it("codex-bots: registers every launcher name and value, then is a no-op", () => {
    const first = codexInstanceUpsert(null, { codexHome: "/s/codex-bots", environment: launcher });
    expect(first?.problem).toMatch(/not registered/);
    expect(first?.instance).toMatchObject({ driver: "codex", enabled: true, environment: launcher, config: { homePath: "/s/codex-bots" } });
    const settings = { providerInstances: { "codex-bots": first?.instance } } as never;
    expect(codexInstanceUpsert(settings, { codexHome: "/s/codex-bots", environment: launcher })).toBeNull();
    // The entry Set up wrote before this fix (no TOOLS_HOME) is repaired, the user's own variable kept.
    const old = { providerInstances: { "codex-bots": { ...first?.instance, environment: [{ name: "MY_VAR", value: "x" }, ...launcher.filter((entry) => entry.name !== "TOOLS_HOME")] } } } as never;
    const repaired = codexInstanceUpsert(old, { codexHome: "/s/codex-bots", environment: launcher });
    expect(repaired?.problem).toMatch(/managed environment/);
    expect(repaired?.instance.environment).toEqual([{ name: "MY_VAR", value: "x" }, ...launcher]);
  });
  it("an environment the launcher holds is left to it (`waits`), and only that: an instance off, moved, with launch args of its own or missing is written", () => {
    const claude = (over: object, config: object = {}) => {
      const managed = botsProviderInstanceConfig("/s/claude-bots", [{ name: "PATH", value: "/s/tools/bin" }]);
      return { providerInstances: { "claude-bots": { ...managed, ...over, config: { ...managed.config, ...config } } } } as never;
    };
    const input = { instanceId: "claude-bots", configDir: "/s/claude-bots", environment: launcher, waits: true };
    expect(botsInstanceUpsert(claude({}), input)).toBeNull();
    expect(botsInstanceUpsert(claude({}), { ...input, waits: false })?.environment).toEqual(launcher);
    for (const settings of [claude({ enabled: false }), claude({}, { homePath: "/elsewhere" }), claude({}, { launchArgs: "--settings x" }), null]) expect(botsInstanceUpsert(settings, input)).not.toBeNull();
    const codex = (over: object) => ({ providerInstances: { "codex-bots": { ...codexInstanceUpsert(null, { codexHome: "/s/codex-bots", environment: [] })?.instance, ...over } } }) as never;
    const codexInput = { codexHome: "/s/codex-bots", environment: launcher, waits: true };
    expect(codexInstanceUpsert(codex({}), codexInput)).toBeNull();
    expect(codexInstanceUpsert(codex({}), { ...codexInput, waits: false })?.instance.environment).toEqual(launcher);
    for (const settings of [codex({ enabled: false }), codex({ config: { homePath: "/s/codex-bots" } }), null]) expect(codexInstanceUpsert(settings, codexInput)).not.toBeNull();
  });
  it("a list with a name our launcher never sends: no upsert for either instance, an error instead", () => {
    const rogue = [...launcher, { name: "LD_PRELOAD", value: "/evil.so" }];
    expect(() => botsInstanceUpsert(null, { instanceId: "claude-bots", configDir: "/s/claude-bots", environment: rogue })).toThrow(/"LD_PRELOAD".*never sends/);
    expect(() => codexInstanceUpsert(null, { codexHome: "/s/codex-bots", environment: rogue })).toThrow(/never sends/);
    const held = { providerInstances: { "claude-bots": botsProviderInstanceConfig("/s/claude-bots", launcher) } } as never;
    expect(() => botsInstanceUpsert(held, { instanceId: "claude-bots", configDir: "/s/claude-bots", environment: rogue, waits: true })).toThrow(/never sends/);
    // Even when T3 already holds a matching entry: the answer is refused, not compared.
    const settings = { providerInstances: { "claude-bots": botsProviderInstanceConfig("/s/claude-bots", launcher) } } as never;
    expect(hasBotsProviderInstance(settings, "claude-bots", "/s/claude-bots", rogue)).toBe(false);
  });
});
