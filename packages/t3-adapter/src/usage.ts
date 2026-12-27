/**
 * Usage: plan windows (the subscription quota each provider login reports,
 * plus accounts from configured usage-limit sources) and T3's usage summary
 * (token and API-equivalent cost buckets from a scan of native transcripts).
 *
 * Plan windows ride the server config stream (`providers[].usageLimits`,
 * `usageLimitSources`), so `planAtom` is live. The summary is a query
 * (`server.getUsageSummary`, `diagnostics:read`): a cold scan takes seconds,
 * so client-runtime keeps it for a minute and shows a cached result while slow
 * sources refresh. It scans every provider home on the host, the user's own
 * `~/.claude` included.
 *
 * Buckets carry `sourcePath`, the realpath of one provider instance's
 * transcript dir. All Bots share the bots instance's CLAUDE_CONFIG_DIR, so
 * `sourcePath` tells Bots from the user's own sessions (bot-kit `botsUsage`)
 * but not one Bot from another. A per-Bot breakdown (F3) needs per-thread or
 * per-project data, e.g. the token usage T3 records on each turn of a Bot's
 * threads (context-window / turn usage in the thread projection), summed per
 * Bot; T3's summary has no project dimension today.
 *
 * That per-thread record is `threadAtom(env, thread)`: the runs and provider turns in the
 * thread's live projection, with the main agent's `turnTokenUsage` per turn and, per run, the
 * routine that started it. T3 sends a BOUNDED window (QA-002): runs and turns only for the newest
 * turns (`THREAD_HISTORY_PAGE_POLICY`: 10 user turns), and older history pages carry turn items,
 * never runs or turns. So `threadAtom` also lists runs it knows only from user messages the chat
 * paged in (`turnsKnown: false`), and `historyAtom(env, thread, cursor, since)` pages the older
 * history over HTTP (conversation view: messages, not tool output) back to `since`, one run per
 * run-starting user message. T3 pages no provider turns: the only record of an older turn's tokens
 * is T3's full thread snapshot (`/api/orchestration/threads/:id`, the whole transcript), which
 * `backfillAtom(env, thread, enabled)` reads, at most every 10 minutes, keeping only the runs and
 * turns, and gives up past MAX_BACKFILL_BYTES (`too-large`: then tokens cover the window only).
 * bot-kit's `botWeekUsage` merges them per Bot (F3 details pane; FOUNDATION.md §12, real-Claude QA
 * RC-06).
 *
 * The mappers (`toPlanUsage`, `toUsageSummaryView`, and threadUsage.ts's `toThreadUsage`,
 * `runsOfHistoryPage`, `usageOfThreadRecord`) are pure (contracts types only) and tested in
 * usage.test.ts.
 */
import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { executeEnvironmentHttpRequest, makeEnvironmentHttpApiGroupClient } from "@t3tools/client-runtime/rpc";
import { createEnvironmentQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { ORCHESTRATION_PROTOCOL_HEADER, ORCHESTRATION_PROTOCOL_VERSION_TEXT } from "@t3tools/contracts/environment";
import { ThreadId as ThreadIdBrand } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadHistoryPage } from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig, ServerProvider } from "@t3tools/contracts/server";
import type { ServerProviderUsageLimits } from "@t3tools/contracts/providerUsageLimits";
import type { UsageSummary, UsageTokenTotals } from "@t3tools/contracts/usage";
import { UsageDay } from "@t3tools/contracts/usage";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient } from "effect/http";
import { AsyncResult, Atom } from "effect/reactivity";

import { describeError } from "./commands.ts";
import { cappedBody, MAX_BACKFILL_BYTES, runsOfHistoryPage, toThreadUsage, UsageHistoryError, usageOfThreadRecord } from "./threadUsage.ts";
import type { T3Runtime } from "./runtime.ts";
import { shareStructure } from "./structural.ts";
import type {
  PlanAccountView,
  PlanUsageView,
  PlanWindowView,
  RunUsageView,
  ThreadRunHistoryState,
  ThreadRunHistoryView,
  ThreadUsageBackfillState,
  ThreadUsageView,
  UsageRange,
  UsageSummaryState,
  UsageSummaryView,
  UsageTokensView,
} from "./types.ts";

const WINDOW_ORDER: Readonly<Record<string, number>> = { session: 0, weekly: 1, monthly: 2, other: 3 };

/** "Claude Max Subscription" → "Claude Max"; T3 appends "Subscription" to subscription labels. */
export function planLabel(label: string | null | undefined): string | null {
  const trimmed = label?.trim() ?? "";
  if (!trimmed) return null;
  return trimmed.replace(/\s+subscription$/i, "").trim() || trimmed;
}

export function toPlanWindows(limits: ServerProviderUsageLimits): ReadonlyArray<PlanWindowView> {
  return limits.windows
    .map(
      (window): PlanWindowView => ({
        id: window.id,
        kind: window.kind,
        label: window.label,
        usedPercent: Math.min(100, Math.max(0, window.usedPercent)),
        resetsAt: window.resetsAt ?? null,
        windowDurationMins: window.windowDurationMins ?? null,
      }),
    )
    .toSorted((a, b) => (WINDOW_ORDER[a.kind] ?? 9) - (WINDOW_ORDER[b.kind] ?? 9));
}

function limitsFields(limits: ServerProviderUsageLimits) {
  return {
    checkedAt: limits.checkedAt,
    windows: toPlanWindows(limits),
    unavailable: limits.unavailable ? { reason: limits.unavailable.reason, message: limits.unavailable.message ?? null } : null,
    externalUsage: limits.externalUsage ? { label: limits.externalUsage.label, url: limits.externalUsage.url } : null,
  };
}

/** Same filter as T3's Limits view: enabled, installed, available, and a driver that reports usage at all. */
function reportsLimits(provider: ServerProvider): provider is ServerProvider & { readonly usageLimits: ServerProviderUsageLimits } {
  return provider.enabled && provider.installed && provider.availability !== "unavailable" && provider.usageLimits !== undefined;
}

/** Every account with plan usage on one server: provider logins first, then usage-limit source accounts. */
export function toPlanUsage(config: Pick<ServerConfig, "providers" | "usageLimitSources"> | null): PlanUsageView {
  if (config === null) return { accounts: [], sourceErrors: [] };
  const accounts: Array<PlanAccountView> = config.providers.filter(reportsLimits).map((provider) => ({
    key: `instance:${provider.instanceId}`,
    instanceId: provider.instanceId,
    driver: provider.driver,
    displayName: provider.displayName?.trim() || null,
    plan: planLabel(provider.auth.label),
    email: provider.auth.email ?? null,
    authType: provider.auth.type ?? null,
    sourceLabel: null,
    ...limitsFields(provider.usageLimits),
  }));
  const sourceErrors: Array<{ label: string; error: string }> = [];
  for (const source of config.usageLimitSources ?? []) {
    if (source.error) sourceErrors.push({ label: source.label, error: source.error });
    for (const account of source.accounts) {
      accounts.push({
        key: `source:${source.id}:${account.id}${account.workspaceId ? `:${account.workspaceId}` : ""}`,
        instanceId: null,
        driver: account.driver,
        displayName: account.email ? null : account.id.replace(/\.json$/i, ""),
        plan: planLabel(account.plan),
        email: account.email ?? null,
        authType: null,
        sourceLabel: source.label,
        ...limitsFields(account.usageLimits),
      });
    }
  }
  return { accounts, sourceErrors };
}

function tokens(totals: UsageTokenTotals): UsageTokensView {
  return {
    uncachedInput: totals.uncachedInputTokens,
    cachedInput: totals.cachedInputTokens,
    cacheCreation: totals.cacheCreationTokens,
    output: totals.outputTokens,
    reasoning: totals.reasoningTokens,
  };
}

/** Input (all three kinds) plus output; reasoning is already inside output. */
export function totalTokens(view: UsageTokensView): number {
  return view.uncachedInput + view.cachedInput + view.cacheCreation + view.output;
}

export function toUsageSummaryView(summary: UsageSummary): UsageSummaryView {
  const buckets = summary.buckets.map((bucket) => ({
    day: bucket.day,
    hourStart: bucket.hourStart ?? null,
    provider: bucket.provider,
    model: bucket.model,
    sourcePath: bucket.sourcePath ?? null,
    tokens: tokens(bucket.totals),
    costUsd: bucket.costUsd,
    costSource: bucket.costSource,
    records: bucket.records,
    sessions: bucket.sessions,
  }));
  const sum: { -readonly [K in keyof UsageTokensView]: number } = { uncachedInput: 0, cachedInput: 0, cacheCreation: 0, output: 0, reasoning: 0 };
  let costUsd = 0;
  let records = 0;
  for (const bucket of buckets) {
    for (const key of Object.keys(sum) as Array<keyof UsageTokensView>) sum[key] += bucket.tokens[key];
    costUsd += bucket.costUsd;
    records += bucket.records;
  }
  const sources = summary.sources.map((source) => ({
    provider: source.fingerprint.provider,
    homePath: source.fingerprint.resolvedHomePath,
    status: source.status,
    message: source.message,
    distinctSessions: source.distinctSessions,
    scannedFiles: source.scannedFiles,
  }));
  return {
    readAt: summary.readAt,
    timeZone: summary.timeZone,
    sinceDay: summary.sinceDay,
    untilDay: summary.untilDay,
    buckets,
    sources,
    pricing: { status: summary.pricing.status, source: summary.pricing.source, fetchedAt: summary.pricing.fetchedAt },
    totals: {
      tokens: { ...sum, total: totalTokens(sum) },
      costUsd,
      records,
      sessions: sources.reduce((total, source) => total + source.distinctSessions, 0),
    },
  };
}

export { toRoutineRuns, turnTokens, turnTokensPartial } from "./routineRuns.ts";
export { cappedBody, MAX_BACKFILL_BYTES, runsOfHistoryPage, toThreadUsage, UsageHistoryError, usageOfThreadRecord, type UsageProjection } from "./threadUsage.ts";

const BACKFILL_TIMEOUT_MS = 30_000;

const USAGE_DAY = /^\d{4}-\d{2}-\d{2}$/;
const NO_PLAN = Atom.make<PlanUsageView>({ accounts: [], sourceErrors: [] });
const SUMMARY_LOADING: UsageSummaryState = Object.freeze({ status: "loading", refreshing: false, error: null, summary: null });
const NO_SUMMARY = Atom.make<UsageSummaryState>(SUMMARY_LOADING);
const NO_THREAD_USAGE = Atom.make<ThreadUsageView | null>(null);

const NO_HISTORY = Atom.make<ThreadRunHistoryState>({ status: "idle", error: null, history: null });
const NO_BACKFILL = Atom.make<ThreadUsageBackfillState>({ status: "idle", error: null, backfill: null });
const TOO_LARGE = Atom.make<ThreadUsageBackfillState>({ status: "too-large", error: null, backfill: null });
/** Pages one history query may read (each holds up to 20 user turns): ~1,000 runs back. */
export const MAX_HISTORY_PAGES = 50;
const HISTORY_PAGE_TIMEOUT_MS = 15_000;

export function makeUsage(rt: T3Runtime) {
  const { server, threadState, atomRuntime } = rt.core;

  /**
   * Pages a thread's history back from `cursor` (the live window's: everything newer is in the
   * projection) until a page starts before `since`, the thread starts, or MAX_HISTORY_PAGES.
   * HTTP like T3's own "load earlier", with the connection's bearer (bot-web pairs with one).
   */
  const historyQuery = createEnvironmentQueryAtomFamily(atomRuntime, {
    label: "t3-adapter:usage:history",
    staleTimeMs: 10 * 60_000,
    idleTtlMs: 10 * 60_000,
    execute: Effect.fn("execute")(function* (input: { readonly threadId: string; readonly cursor: string; readonly since: string }, emit: (value: ThreadRunHistoryView) => Effect.Effect<void>) {
        const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
        const prepared = Option.getOrNull(yield* SubscriptionRef.get(supervisor.prepared));
        if (prepared === null) return yield* new UsageHistoryError({ message: "The server connection isn't ready." });
        const authorization = prepared.httpAuthorization;
        if (authorization !== null && authorization._tag !== "Bearer") return yield* new UsageHistoryError({ message: "This connection can't page history for usage." });
        const client = yield* makeEnvironmentHttpApiGroupClient(prepared.httpBaseUrl, "orchestration");
        const headers = {
          ...(authorization === null ? {} : { authorization: `Bearer ${authorization.token}` }),
          [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT,
        } as const;
        const sinceMs = Date.parse(input.since);
        const threadId = ThreadIdBrand.make(input.threadId);
        const byId = new Map<string, RunUsageView>();
        let cursor: string | null = input.cursor;
        let pages = 0;
        let reached = false;
        while (cursor !== null && pages < MAX_HISTORY_PAGES) {
          const query = { cursor, view: "conversation" as const };
          const page: OrchestrationV2ThreadHistoryPage = yield* executeEnvironmentHttpRequest(
            `${prepared.httpBaseUrl}/api/orchestration/threads/${input.threadId}/history`,
            HISTORY_PAGE_TIMEOUT_MS,
            client.threadHistoryPage({ params: { threadId }, query, headers }),
          );
          pages += 1;
          const { runs, oldestMs } = runsOfHistoryPage(page);
          for (const run of runs) if (!byId.has(run.id)) byId.set(run.id, run);
          if (!page.hasMoreHistory || page.nextCursor === null) {
            cursor = null;
            reached = true;
          } else if (oldestMs !== null && oldestMs < sinceMs) {
            cursor = null;
            reached = true;
          } else {
            cursor = page.nextCursor;
            yield* emit({ threadId, since: input.since, runs: [...byId.values()], complete: false, pages });
          }
        }
        const inWindow = [...byId.values()].filter((run) => run.requestedAt !== null && Date.parse(run.requestedAt) >= sinceMs);
        return { threadId, since: input.since, runs: inWindow, complete: reached, pages } satisfies ThreadRunHistoryView;
      }),
  });

  /**
   * T3's full record of a thread's runs and provider turns (every turn's tokens, not just the
   * live window's): the full snapshot over HTTP, decoded for runs and turns only, refused past
   * MAX_BACKFILL_BYTES. Same bearer as the history pages. Cached 10 minutes.
   */
  const backfillQuery = createEnvironmentQueryAtomFamily(atomRuntime, {
    label: "t3-adapter:usage:backfill",
    staleTimeMs: 10 * 60_000,
    idleTtlMs: 10 * 60_000,
    execute: Effect.fn("execute")(function* (input: { readonly threadId: string }) {
        const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
        const prepared = Option.getOrNull(yield* SubscriptionRef.get(supervisor.prepared));
        if (prepared === null) return yield* new UsageHistoryError({ message: "The server connection isn't ready." });
        const authorization = prepared.httpAuthorization;
        if (authorization !== null && authorization._tag !== "Bearer") return yield* new UsageHistoryError({ message: "This connection can't read a chat's full record." });
        const headers: Record<string, string> = {
          ...(authorization === null ? {} : { authorization: `Bearer ${authorization.token}` }),
          [ORCHESTRATION_PROTOCOL_HEADER]: ORCHESTRATION_PROTOCOL_VERSION_TEXT,
        };
        const failure = (cause: unknown) => new UsageHistoryError({ message: describeError(cause) });
        const http = yield* HttpClient.HttpClient;
        const url = new URL(`/api/orchestration/threads/${encodeURIComponent(input.threadId)}`, prepared.httpBaseUrl).toString();
        const read = Effect.gen(function* () {
          const response = yield* http.get(url, { headers });
          if (response.status !== 200) return yield* new UsageHistoryError({ message: `The server answered ${response.status} for the chat's record.` });
          // A declared length (compressed or not) past the cap: the JSON is longer still.
          const declared = Number(response.headers["content-length"] ?? "");
          if (Number.isFinite(declared) && declared > MAX_BACKFILL_BYTES) return null;
          const body = cappedBody(MAX_BACKFILL_BYTES);
          yield* Stream.runForEachWhile(response.stream, (chunk) => Effect.sync(() => body.push(chunk)));
          return body.text();
        });
        const text = yield* read.pipe(
          Effect.mapError(failure),
          Effect.timeoutOrElse({
            duration: BACKFILL_TIMEOUT_MS,
            orElse: () => Effect.fail(new UsageHistoryError({ message: "The server took too long to send the chat's record." })),
          }),
        );
        if (text === null) return { status: "too-large" as const, runs: [], turns: [] };
        const usage = yield* usageOfThreadRecord(text);
        return { status: "ready" as const, ...usage };
      }),
  });

  // Threads whose full record was past the cap: it only grows, so it is not built and refused again.
  const tooLarge = new Set<string>();
  const backfillFamily = Atom.family((key: string) => {
    const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, string];
    const query = backfillQuery({ environmentId, input: { threadId } });
    return Atom.make((get): ThreadUsageBackfillState => {
      const result = get(query);
      if (AsyncResult.isSuccess(result)) {
        if (result.value.status === "too-large") {
          tooLarge.add(key);
          return { status: "too-large", error: null, backfill: null };
        }
        const backfill = { threadId: threadId as ThreadId, runs: result.value.runs, turns: result.value.turns };
        return { status: result.waiting ? "loading" : "ready", error: null, backfill };
      }
      if (AsyncResult.isFailure(result)) return { status: "error", error: describeError(Cause.squash(result.cause)), backfill: null };
      return { status: "loading", error: null, backfill: null };
    }).pipe(Atom.withLabel(`t3-adapter:usage:backfill:${key}`));
  });

  const historyFamily = Atom.family((key: string) => {
    const [environmentId, threadId, cursor, since] = JSON.parse(key) as [EnvironmentId, string, string, string];
    const query = historyQuery({ environmentId, input: { threadId, cursor, since } });
    return Atom.make((get): ThreadRunHistoryState => {
      const result = get(query);
      if (AsyncResult.isSuccess(result)) return { status: result.waiting ? "loading" : "ready", error: null, history: result.value };
      if (AsyncResult.isFailure(result)) return { status: "error", error: describeError(Cause.squash(result.cause)), history: null };
      return { status: "loading", error: null, history: null };
    }).pipe(Atom.withLabel(`t3-adapter:usage:history:${key}`));
  });

  // Reads the same thread state family as the chat, so it shares that subscription.
  const threadFamily = Atom.family((key: string) => {
    const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
    let previous: { readonly runs: unknown; readonly turns: unknown; readonly items: unknown; readonly view: ThreadUsageView } | null = null;
    return Atom.make((get): ThreadUsageView | null => {
      const state = Option.getOrNull(AsyncResult.value(get(threadState.stateAtom(environmentId, threadId))));
      const projection = state === null ? null : Option.getOrNull(state.data);
      if (projection === null) return null;
      // Only runs, turns, user messages and the paging cursor matter: keep the view while
      // streaming text changes other rows.
      const history = { cursor: state!.history.historyCursor, hasMore: state!.history.hasMoreHistory };
      if (
        previous &&
        previous.runs === projection.runs &&
        previous.turns === projection.providerTurns &&
        previous.items === projection.turnItems &&
        previous.view.history.cursor === history.cursor &&
        previous.view.history.hasMore === history.hasMore
      ) {
        return previous.view;
      }
      // turnItems changes with every streamed token: an equal view stays the same object.
      previous = { runs: projection.runs, turns: projection.providerTurns, items: projection.turnItems, view: shareStructure(previous?.view ?? null, toThreadUsage(projection, history)) };
      return previous.view;
    }).pipe(Atom.withLabel(`t3-adapter:usage:thread:${key}`));
  });

  const planFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): PlanUsageView => toPlanUsage(get(server.configValueAtom(environmentId)))).pipe(
      Atom.withLabel(`t3-adapter:usage:plan:${environmentId}`),
    ),
  );

  // Keyed by JSON so equal ranges share one query (client-runtime keys its family the same way).
  const summaryFamily = Atom.family((key: string) => {
    const [environmentId, range] = JSON.parse(key) as [EnvironmentId, UsageRange];
    const days = USAGE_DAY.test(range.sinceDay) && USAGE_DAY.test(range.untilDay) ? { since: UsageDay.make(range.sinceDay), until: UsageDay.make(range.untilDay) } : null;
    return Atom.make((get): UsageSummaryState => {
      if (days === null || !range.timeZone.trim()) {
        return { status: "error", refreshing: false, error: `Invalid usage range ${range.sinceDay}..${range.untilDay}`, summary: null };
      }
      const result = get(
        server.usageSummary({
          environmentId,
          input: { sinceDay: days.since, untilDay: days.until, timeZone: range.timeZone, resolution: "day" },
        }),
      );
      if (AsyncResult.isSuccess(result)) {
        return { status: "ready", refreshing: result.waiting, error: null, summary: toUsageSummaryView(result.value) };
      }
      if (AsyncResult.isFailure(result)) {
        return { status: "error", refreshing: false, error: describeError(Cause.squash(result.cause)), summary: null };
      }
      return SUMMARY_LOADING;
    }).pipe(Atom.withLabel(`t3-adapter:usage:summary:${key}`));
  });

  return {
    /**
     * One thread's runs and per-turn token usage (live, from its projection; null until it
     * loads). Subscribes to the thread like the chat does; mount it only while shown.
     */
    threadAtom: (environmentId: EnvironmentId | null, threadId: string | null) =>
      environmentId === null || threadId === null ? NO_THREAD_USAGE : threadFamily(JSON.stringify([environmentId, threadId])),
    /**
     * A thread's runs older than its live window (`ThreadUsageView.history.cursor`), sent at or
     * after `since` (ISO; pass a stable value, e.g. floored to the hour: each is a new query).
     * Idle without a cursor. Reads T3's history pages over HTTP; kept 10 minutes.
     */
    historyAtom: (environmentId: EnvironmentId | null, threadId: string | null, cursor: string | null, since: string) =>
      environmentId === null || threadId === null || cursor === null ? NO_HISTORY : historyFamily(JSON.stringify([environmentId, threadId, cursor, since])),
    /**
     * Every run and provider turn of a thread, with tokens, from T3's full record (the live
     * window only has the newest): read when `enabled` (the window doesn't reach back far enough),
     * at most every 10 minutes; `too-large` past MAX_BACKFILL_BYTES (then never read again by
     * this client: the record only grows). Idle when not enabled.
     */
    backfillAtom: (environmentId: EnvironmentId | null, threadId: string | null, enabled: boolean) => {
      if (environmentId === null || threadId === null || !enabled) return NO_BACKFILL;
      const key = JSON.stringify([environmentId, threadId]);
      return tooLarge.has(key) ? TOO_LARGE : backfillFamily(key);
    },
    /** Plan windows of every account on the server (live, from the config stream). */
    planAtom: (environmentId: EnvironmentId | null) => (environmentId === null ? NO_PLAN : planFamily(environmentId)),
    /**
     * T3's usage summary for a day range (daily buckets), e.g. the last 7 days. Starts a
     * transcript scan on the server when nothing is cached; keep it mounted only while shown.
     */
    summaryAtom: (environmentId: EnvironmentId | null, range: UsageRange) =>
      environmentId === null
        ? NO_SUMMARY
        : summaryFamily(JSON.stringify([environmentId, { sinceDay: range.sinceDay, untilDay: range.untilDay, timeZone: range.timeZone }])),
  };
}

export type Usage = ReturnType<typeof makeUsage>;
