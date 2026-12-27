import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { fileURLToPath } from "node:url";

import { applyOrchestrationV2ProjectionEvent } from "@t3tools/client-runtime/state/orchestration-v2-projection";
import { OrchestrationV2ThreadProjection, OrchestrationV2ThreadStreamItem } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { botsProviderStatus } from "./botsInstance.ts";
import { toProviderView } from "./providers.ts";
import { toRoutineRuns } from "./routineRuns.ts";
import { scheduledTaskIdOfMessageId } from "./scheduledRuns.ts";
import { seatUsageOf } from "./threadUsage.ts";
import {
  cappedBody,
  planLabel,
  runsOfHistoryPage,
  toPlanUsage,
  toThreadUsage,
  toUsageSummaryView,
  totalTokens,
  turnTokens,
  turnTokensPartial,
  usageOfThreadRecord,
} from "./usage.ts";

const provider = (overrides: Record<string, unknown>) =>
  ({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    displayName: "Claude",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated", type: "max", label: "Claude Max Subscription", email: "me@example.com" },
    models: [],
    ...overrides,
  }) as never;

describe("planLabel", () => {
  it("drops T3's trailing Subscription", () => {
    expect(planLabel("Claude Max Subscription")).toBe("Claude Max");
    expect(planLabel("ChatGPT Pro 20x Subscription")).toBe("ChatGPT Pro 20x");
    expect(planLabel("Amazon Bedrock")).toBe("Amazon Bedrock");
    expect(planLabel("  ")).toBeNull();
    expect(planLabel(undefined)).toBeNull();
  });
});

describe("toPlanUsage", () => {
  it("maps provider windows, sorted session → weekly → other, clamped to 0-100", () => {
    const plan = toPlanUsage({
      providers: [
        provider({
          usageLimits: {
            checkedAt: "2026-10-14T09:00:00.000Z",
            windows: [
              { id: "seven_day_opus", kind: "other", label: "Opus week", usedPercent: 12 },
              { id: "seven_day", kind: "weekly", label: "Week", usedPercent: 38.2, resetsAt: "2026-10-16T09:00:00.000Z", windowDurationMins: 10080 },
              { id: "five_hour", kind: "session", label: "Session", usedPercent: 140 },
            ],
          },
        }),
      ],
    } as never);
    expect(plan.sourceErrors).toEqual([]);
    expect(plan.accounts).toHaveLength(1);
    const account = plan.accounts[0]!;
    expect(account).toMatchObject({
      key: "instance:claudeAgent",
      instanceId: "claudeAgent",
      plan: "Claude Max",
      email: "me@example.com",
      authType: "max",
      unavailable: null,
      externalUsage: null,
    });
    expect(account.windows.map((window) => window.id)).toEqual(["five_hour", "seven_day", "seven_day_opus"]);
    expect(account.windows[0]?.usedPercent).toBe(100);
    expect(account.windows[1]).toEqual({
      id: "seven_day",
      kind: "weekly",
      label: "Week",
      usedPercent: 38.2,
      resetsAt: "2026-10-16T09:00:00.000Z",
      windowDurationMins: 10080,
    });
  });

  it("keeps accounts that cannot report (Bedrock) with the reason, skips disabled and silent drivers", () => {
    const plan = toPlanUsage({
      providers: [
        provider({
          instanceId: "claude-bots",
          auth: { status: "authenticated", type: "bedrock", label: "Amazon Bedrock" },
          usageLimits: { checkedAt: "2026-10-14T09:00:00.000Z", windows: [], unavailable: { reason: "unsupported" } },
        }),
        provider({ instanceId: "off", enabled: false, usageLimits: { checkedAt: "x", windows: [] } }),
        provider({ instanceId: "gone", availability: "unavailable", usageLimits: { checkedAt: "x", windows: [] } }),
        provider({ instanceId: "fake", driver: "acpRegistry" }),
      ],
    } as never);
    expect(plan.accounts.map((account) => account.instanceId)).toEqual(["claude-bots"]);
    expect(plan.accounts[0]).toMatchObject({ plan: "Amazon Bedrock", authType: "bedrock", windows: [], unavailable: { reason: "unsupported", message: null } });
  });

  it("adds usage-limit source accounts and reports failing sources", () => {
    const plan = toPlanUsage({
      providers: [],
      usageLimitSources: [
        {
          id: "hub",
          kind: "cliproxy",
          label: "CLIProxy",
          checkedAt: "x",
          accounts: [
            { id: "codex-a.json", driver: "codex", plan: "ChatGPT Pro Subscription", usageLimits: { checkedAt: "y", windows: [{ id: "primary", kind: "weekly", label: "Week", usedPercent: 5 }] } },
            { id: "b", driver: "claudeAgent", email: "b@example.com", workspaceId: "org1", usageLimits: { checkedAt: "y", windows: [] } },
          ],
        },
        { id: "broken", kind: "cliproxy", label: "Broken hub", checkedAt: "x", accounts: [], error: "connection refused" },
      ],
    } as never);
    expect(plan.accounts.map((account) => [account.key, account.displayName, account.plan, account.sourceLabel])).toEqual([
      ["source:hub:codex-a.json", "codex-a", "ChatGPT Pro", "CLIProxy"],
      ["source:hub:b:org1", null, null, "CLIProxy"],
    ]);
    expect(plan.sourceErrors).toEqual([{ label: "Broken hub", error: "connection refused" }]);
  });

  it("is empty without a config", () => {
    expect(toPlanUsage(null)).toEqual({ accounts: [], sourceErrors: [] });
  });
});

describe("toUsageSummaryView", () => {
  const totals = (input: number, cached: number, created: number, output: number, reasoning: number) => ({
    uncachedInputTokens: input,
    cachedInputTokens: cached,
    cacheCreationTokens: created,
    outputTokens: output,
    reasoningTokens: reasoning,
  });

  it("maps buckets and sums totals without double counting reasoning or sessions", () => {
    const view = toUsageSummaryView({
      contractVersion: 6,
      readAt: "2026-10-14T10:00:00.000Z",
      timeZone: "Europe/Berlin",
      sinceDay: "2026-10-08",
      untilDay: "2026-10-14",
      buckets: [
        { day: "2026-10-13", provider: "claude", model: "claude-haiku-5-5", sourcePath: "/s/claude-bots", totals: totals(100, 1000, 50, 200, 80), costUsd: 0.25, cacheSavingsUsd: 0, costSource: "modelPriced", records: 4, unpricedRecords: 0, sessions: 2 },
        { day: "2026-10-14", provider: "codex", model: "gpt-5", totals: totals(10, 0, 0, 20, 5), costUsd: 0.05, cacheSavingsUsd: 0, costSource: "unpriced", records: 1, unpricedRecords: 1, sessions: 1 },
      ],
      sources: [
        { fingerprint: { hostId: "h", provider: "claude", resolvedHomePath: "/s/claude-bots", volumeId: "1:2" }, status: "ok", scannedFiles: 3, skippedFiles: 0, malformedRecords: 0, distinctSessions: 2, message: null },
        { fingerprint: { hostId: "h", provider: "codex", resolvedHomePath: "/h/.codex", volumeId: "" }, status: "missing", scannedFiles: 0, skippedFiles: 0, malformedRecords: 0, distinctSessions: 0, message: "No sessions" },
      ],
      pricing: { status: "cached", source: "LiteLLM", fetchedAt: "2026-10-13T00:00:00.000Z", knownModels: 900 },
      scanDurationMs: 1200,
    } as never);
    expect(view.buckets[0]).toMatchObject({
      sourcePath: "/s/claude-bots",
      hourStart: null,
      tokens: { uncachedInput: 100, cachedInput: 1000, cacheCreation: 50, output: 200, reasoning: 80 },
    });
    expect(view.buckets[1]?.sourcePath).toBeNull();
    expect(view.totals.tokens).toEqual({ uncachedInput: 110, cachedInput: 1000, cacheCreation: 50, output: 220, reasoning: 85, total: 1380 });
    expect(view.totals.costUsd).toBeCloseTo(0.3);
    expect(view.totals.records).toBe(5);
    expect(view.totals.sessions).toBe(2);
    expect(view.sources[1]).toEqual({ provider: "codex", homePath: "/h/.codex", status: "missing", message: "No sessions", distinctSessions: 0, scannedFiles: 0 });
    expect(view.pricing).toEqual({ status: "cached", source: "LiteLLM", fetchedAt: "2026-10-13T00:00:00.000Z" });
    expect(totalTokens({ uncachedInput: 1, cachedInput: 2, cacheCreation: 3, output: 4, reasoning: 4 })).toBe(10);
  });
});

describe("provider auth details", () => {
  it("carries T3's auth type into the provider view and the bots status (inherited Bedrock)", () => {
    const view = toProviderView(provider({ instanceId: "claude-bots", auth: { status: "authenticated", type: "bedrock", label: "Amazon Bedrock" } }));
    expect(view).toMatchObject({ authType: "bedrock", authLabel: "Amazon Bedrock" });
    const status = botsProviderStatus({ serverVersion: "x", providers: [view] });
    expect(status).toMatchObject({ authenticated: true, authStatus: "authenticated", authType: "bedrock", authLabel: "Amazon Bedrock" });
    expect(botsProviderStatus(null)).toMatchObject({ authStatus: null, authType: null });
  });
});

describe("per-thread usage (F3: per-Bot breakdown)", () => {
  it("reads the routine of a run from T3's scheduled message ids", () => {
    expect(scheduledTaskIdOfMessageId("scheduled-task-message:task-1:1760432400000:scheduled")).toBe("task-1");
    expect(scheduledTaskIdOfMessageId("scheduled-task-message:7c1e-uuid:1760432400000:manual")).toBe("7c1e-uuid");
    expect(scheduledTaskIdOfMessageId("scheduled-task-message:task-2:webhook:delivery-9")).toBe("task-2");
    expect(scheduledTaskIdOfMessageId("msg-123")).toBeNull();
    expect(scheduledTaskIdOfMessageId(null)).toBeNull();
  });

  it("splits T3's input (which includes cache reads and writes) into our token kinds", () => {
    expect(
      turnTokens({ usageScope: "main_agent", usageStatus: "complete", inputTokens: 1000, cachedInputTokens: 600, cacheCreationTokens: 100, outputTokens: 50, reasoningTokens: 10, hasSubagents: false }),
    ).toEqual({ uncachedInput: 300, cachedInput: 600, cacheCreation: 100, output: 50, reasoning: 10 });
    expect(turnTokens({ usageScope: "main_agent", usageStatus: "unavailable", hasSubagents: false })).toBeNull();
    expect(turnTokens({ usageScope: "main_agent", usageStatus: "partial", hasSubagents: false })).toBeNull();
    expect(turnTokens(undefined)).toBeNull();
  });

  // Claude reports a turn's total only at its end: a stopped or failed turn has none, but T3 kept
  // the last API call's usage (real-Claude QA RC-06: the accidental Opus turn showed "not reported").
  it("falls back to the last call's usage for a turn without a total, and says it's a lower bound", () => {
    const live = { usedTokens: 90_843, inputTokens: 90_000, cachedInputTokens: 60_000, outputTokens: 843, updatedAt: "2026-10-15T19:01:43.000Z" };
    const unavailable = { usageScope: "main_agent", usageStatus: "unavailable", hasSubagents: false } as const;
    expect(turnTokens(unavailable, live)).toEqual({ uncachedInput: 30_000, cachedInput: 60_000, cacheCreation: 0, output: 843, reasoning: 0 });
    expect(turnTokensPartial(unavailable, live)).toBe(true);
    expect(turnTokens(undefined, live)).toEqual(turnTokens(unavailable, live));
    // A reported total always wins; a partial one is a lower bound too.
    const complete = { usageScope: "main_agent", usageStatus: "complete", inputTokens: 1000, outputTokens: 50, hasSubagents: false } as const;
    expect(turnTokens(complete, live)?.output).toBe(50);
    expect(turnTokensPartial(complete, live)).toBe(false);
    const partial = { usageScope: "main_agent", usageStatus: "partial", inputTokens: 500, hasSubagents: false } as const;
    expect(turnTokens(partial, live)?.uncachedInput).toBe(500);
    expect(turnTokensPartial(partial, live)).toBe(true);
    // A call that wrote cache (T3 keeps its TTL only then): the rest of its input is cache writes,
    // not "Input" (RC2-05: a stopped turn's 1,105 writes read as input).
    const wrote = { usedTokens: 13_400, inputTokens: 13_200, cachedInputTokens: 12_095, outputTokens: 200, promptCacheTtlMs: 300_000, updatedAt: "2026-10-15T21:40:00.000Z" };
    expect(turnTokens(unavailable, wrote)).toEqual({ uncachedInput: 0, cachedInput: 12_095, cacheCreation: 1_105, output: 200, reasoning: 0 });
    // The total is the same either way.
    const sum = (tokens: ReturnType<typeof turnTokens>) => (tokens ? tokens.uncachedInput + tokens.cachedInput + tokens.cacheCreation + tokens.output : 0);
    const { promptCacheTtlMs: _ttl, ...noWrite } = wrote;
    expect(turnTokens(unavailable, noWrite)).toMatchObject({ uncachedInput: 1_105, cacheCreation: 0 });
    expect(sum(turnTokens(unavailable, wrote))).toBe(sum(turnTokens(unavailable, noWrite)));
    // A compaction report has only the context size: nothing to count.
    expect(turnTokens(unavailable, { usedTokens: 4000, updatedAt: "2026-10-15T19:01:43.000Z" })).toBeNull();
    expect(turnTokensPartial(unavailable, { usedTokens: 4000, updatedAt: "2026-10-15T19:01:43.000Z" })).toBe(false);
  });

  it("routine runs count a stopped turn's last call too (the cap on automatic work)", () => {
    const runs = toRoutineRuns({
      runs: [{ id: "r1", status: "interrupted", userMessageId: "scheduled-task-message:task-1:1760432400000:scheduled", requestedAt: "2026-10-14T07:30:00.000Z" }],
      attempts: [{ id: "a1", runId: "r1" }],
      messages: [],
      providerTurns: [{ id: "pt1", runAttemptId: "a1", status: "interrupted", turnTokenUsage: { usageScope: "main_agent", usageStatus: "unavailable", hasSubagents: false }, tokenUsage: { usedTokens: 120, inputTokens: 100, outputTokens: 20, updatedAt: "x" } }],
    } as never);
    expect(runs[0]?.turns).toEqual([{ tokens: { uncachedInput: 100, cachedInput: 0, cacheCreation: 0, output: 20, reasoning: 0 } }]);
  });

  it("maps runs (with their routine) and provider turns (with their run) from a projection", () => {
    const view = toThreadUsage({
      thread: { id: "t1" },
      runs: [
        { id: "r1", status: "completed", userMessageId: "m1", requestedAt: "2026-10-14T07:30:00.000Z", startedAt: "2026-10-14T07:30:01.000Z", completedAt: "2026-10-14T07:31:00.000Z", modelSelection: { instanceId: "claude-bots", model: "opus" } },
        { id: "r2", status: "waiting", userMessageId: "scheduled-task-message:task-9:1760427000000:scheduled", requestedAt: "2026-10-14T08:00:00.000Z", startedAt: null, completedAt: null, modelSelection: { instanceId: "claude-bots", model: "opus" } },
      ],
      attempts: [{ id: "a1", runId: "r1" }],
      messages: [{ id: "m1", scheduledTaskId: "task-1" }],
      providerTurns: [
        {
          id: "pt1",
          runAttemptId: "a1",
          status: "completed",
          startedAt: "2026-10-14T07:30:02.000Z",
          completedAt: "2026-10-14T07:31:00.000Z",
          turnTokenUsage: { usageScope: "main_agent", usageStatus: "complete", inputTokens: 200, outputTokens: 40, hasSubagents: true },
        },
        { id: "pt2", runAttemptId: null, status: "running", startedAt: null, completedAt: null },
      ],
    } as never);
    expect(view.threadId).toBe("t1");
    expect(view.runs.map((run) => [run.id, run.scheduledTaskId])).toEqual([
      ["r1", "task-1"],
      ["r2", "task-9"],
    ]);
    expect(view.runs[0]).toMatchObject({ requestedAt: "2026-10-14T07:30:00.000Z", model: { instanceId: "claude-bots", model: "opus" } });
    expect(view.turns[0]).toEqual({
      id: "pt1",
      runId: "r1",
      status: "completed",
      startedAt: "2026-10-14T07:30:02.000Z",
      completedAt: "2026-10-14T07:31:00.000Z",
      usageStatus: "complete",
      tokens: { uncachedInput: 200, cachedInput: 0, cacheCreation: 0, output: 40, reasoning: 0 },
      tokensPartial: false,
      hasSubagents: true,
    });
    expect(view.turns[1]).toMatchObject({ runId: null, tokens: null, usageStatus: null });
    expect(view.runs.every((run) => run.turnsKnown)).toBe(true);
    expect(view.history).toEqual({ cursor: null, hasMore: false });
  });

  // T3 sends runs only for the newest turns; older pages the chat loads bring messages (QA-002).
  const userMessage = (id: string, runId: string | null, startedAt: string, inputIntent = "turn_start", extra: Record<string, unknown> = {}) => ({
    id: `turn-item:message:${id}`,
    type: "user_message",
    runId,
    messageId: id,
    inputIntent,
    startedAt,
    updatedAt: startedAt,
    ...extra,
  });

  it("adds the runs it knows only from paged-in user messages, without tokens", () => {
    const view = toThreadUsage(
      {
        thread: { id: "t1" },
        runs: [{ id: "r9", status: "completed", userMessageId: "m9", requestedAt: "2026-10-14T09:00:00.000Z", startedAt: "2026-10-14T09:00:01.000Z", completedAt: null, modelSelection: { instanceId: "fake", model: "default" } }],
        attempts: [],
        messages: [],
        providerTurns: [],
        turnItems: [
          userMessage("m1", "r1", "2026-10-13T08:00:00.000Z"),
          userMessage("m2", "r1", "2026-10-13T08:00:05.000Z", "steer"),
          userMessage("m3", "r2", "2026-10-13T09:00:00.000Z", "queued_turn", { scheduledTaskId: "task-3" }),
          userMessage("m9", "r9", "2026-10-14T09:00:00.000Z"),
          { id: "turn-item:a", type: "assistant_message", runId: "r1", startedAt: "2026-10-13T08:00:09.000Z" },
        ],
      } as never,
      { cursor: "c-older", hasMore: true },
    );
    expect(view.runs.map((run) => [run.id, run.status, run.turnsKnown, run.scheduledTaskId, run.requestedAt])).toEqual([
      ["r9", "completed", true, null, "2026-10-14T09:00:00.000Z"],
      ["r1", "unknown", false, null, "2026-10-13T08:00:00.000Z"],
      ["r2", "unknown", false, "task-3", "2026-10-13T09:00:00.000Z"],
    ]);
    expect(view.history).toEqual({ cursor: "c-older", hasMore: true });
  });

  it("reads a history page's run-starting messages and its oldest time", () => {
    const page = {
      items: [
        { item: userMessage("a", "r1", "2026-10-07T08:00:00.000Z") },
        { item: userMessage("b", "r1", "2026-10-07T08:00:03.000Z", "steer") },
        { item: userMessage("c", null, "2026-10-07T07:00:00.000Z") },
        { item: userMessage("scheduled-task-message:task-1:1760000000000:scheduled", "r2", "2026-10-08T08:00:00.000Z", "queued_turn") },
        { item: { type: "assistant_message", runId: "r2" } },
      ],
    } as never;
    const { runs, oldestMs } = runsOfHistoryPage(page);
    expect(runs.map((run) => [run.id, run.scheduledTaskId, run.turnsKnown])).toEqual([
      ["r1", null, false],
      ["r2", "task-1", false],
    ]);
    expect(oldestMs).toBe(Date.parse("2026-10-07T08:00:00.000Z"));
    expect(runsOfHistoryPage({ items: [] } as never)).toEqual({ runs: [], oldestMs: null });
  });
});

describe("the full thread record (usage.backfillAtom, RC-06)", () => {
  const here = NodePath.dirname(fileURLToPath(import.meta.url));
  const decodeItem = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2ThreadStreamItem));
  const encodeProjection = Schema.encodeSync(Schema.toCodecJson(OrchestrationV2ThreadProjection));
  /** A recorded fake-agent thread folded with T3's reducer: a real projection, as T3 builds it. */
  const recorded = (name: string): OrchestrationV2ThreadProjection => {
    const fixture = JSON.parse(NodeFS.readFileSync(NodePath.join(here, "../../fake-agent/fixtures", `${name}.json`), "utf8")) as { stream: ReadonlyArray<unknown> };
    let projection: OrchestrationV2ThreadProjection | null = null;
    for (const raw of fixture.stream) {
      const item = decodeItem(raw);
      if (item.kind === "snapshot") projection = item.projection;
      else if (item.kind === "event") projection = applyOrchestrationV2ProjectionEvent(projection, item.event);
    }
    if (projection === null) throw new Error(`${name}: no snapshot`);
    return projection;
  };

  it("decodes T3's wire JSON for runs and turns only, with every turn's tokens", () => {
    const projection = recorded("slow.stop");
    expect(projection.providerTurns.length).toBeGreaterThan(0);
    // The fake agent reports no tokens: give its turns Claude's kinds of usage.
    const [first, ...rest] = projection.providerTurns;
    const withUsage = {
      ...projection,
      providerTurns: [
        { ...first!, tokenUsage: { usedTokens: 1_200, inputTokens: 1_000, cachedInputTokens: 800, outputTokens: 200, updatedAt: "2026-10-15T19:00:00.000Z" } },
        ...rest.map((turn) => ({ ...turn, turnTokenUsage: { usageScope: "main_agent" as const, usageStatus: "complete" as const, inputTokens: 10, outputTokens: 5, hasSubagents: false } })),
      ],
    };
    const text = JSON.stringify({ snapshotSequence: 42, projection: encodeProjection(withUsage) });
    const usage = Effect.runSync(usageOfThreadRecord(text));
    const expected = toThreadUsage(withUsage);
    expect(usage.runs).toEqual(expected.runs);
    expect(usage.turns).toEqual(expected.turns);
    expect(usage.runs.some((run) => run.status === "interrupted")).toBe(true);
    expect(usage.turns[0]).toMatchObject({ tokens: { uncachedInput: 200, cachedInput: 800, output: 200 }, tokensPartial: true });
    // The room host's read (script.ts threadUsage): each turn's total, a number (v0.5 QA P1: it read null for every real turn).
    const seat = seatUsageOf(usage);
    expect(seat.turns[0]).toEqual({ runId: usage.turns[0]!.runId, tokens: 1_200, partial: true });
    expect(seat.turns.slice(1).every((turn) => turn.tokens === 15 && !turn.partial)).toBe(true);
    expect(seatUsageOf({ runs: [], turns: [{ ...usage.turns[0]!, tokens: null }] }).turns[0]!.tokens).toBeNull();
  });

  it("refuses what isn't a thread record", () => {
    expect(() => Effect.runSync(usageOfThreadRecord("{"))).toThrow(/didn't decode/);
    expect(() => Effect.runSync(usageOfThreadRecord(JSON.stringify({ projection: { runs: "no" } })))).toThrow(/didn't decode/);
  });

  it("reads a body only up to its cap", () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    const small = cappedBody(10);
    expect(small.push(bytes("{\"a\":"))).toBe(true);
    expect(small.push(bytes("1}"))).toBe(true);
    expect(small.text()).toBe('{"a":1}');
    const big = cappedBody(10);
    expect(big.push(bytes("12345678"))).toBe(true);
    expect(big.push(bytes("901"))).toBe(false);
    expect(big.text()).toBeNull();
  });
});

describe("a real Codex Bot's tokens (v0.6 V5)", () => {
  const here = NodePath.dirname(fileURLToPath(import.meta.url));
  // Real Codex 0.162.1 on Amazon Bedrock through the pinned T3 (scripts/qa/codex-honesty-e2e.ts --real):
  // a reply on openai.gpt-5.6-luna, then a run Bedrock refused on openai.gpt-6-luna.
  const fixture = JSON.parse(NodeFS.readFileSync(NodePath.join(here, "testdata", "codex-real-model-404.json"), "utf8")) as { stream: ReadonlyArray<{ projection: unknown }> };
  const text = JSON.stringify({ projection: fixture.stream[0]!.projection });

  it("reads T3's per-turn record of a Codex reply as tokens, never as not reported", () => {
    const usage = Effect.runSync(usageOfThreadRecord(text));
    const [reply, refused] = usage.turns;
    // Codex counts Bedrock's cache writes inside its input: 10,283 input, 10,281 of them cache writes.
    expect(reply).toMatchObject({ status: "completed", usageStatus: "complete", tokensPartial: false, tokens: { uncachedInput: 2, cachedInput: 0, cacheCreation: 10_281, output: 5, reasoning: 0 } });
    // The refused run never reached the model: T3 says so, and it counts as no tokens.
    expect(refused).toMatchObject({ status: "failed", usageStatus: "unavailable", tokens: null });
    expect(usage.runs.map((run) => [run.status, run.model?.model])).toEqual([
      ["completed", "openai.gpt-5.6-luna"],
      ["failed", "openai.gpt-6-luna"],
    ]);
  });
});
