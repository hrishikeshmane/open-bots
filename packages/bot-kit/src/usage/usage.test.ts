import type { PlanAccountView, PlanWindowView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import {
  botsUsage,
  botWeekUsage,
  dayInTimeZone,
  freshTokens,
  instancePlanMeter,
  historyCovers,
  lastDaysRange,
  needsFullRecord,
  pathWithin,
  primaryWindow,
  provenModels,
  runsPhrase,
  selectPlanMeter,
  summaryWeighted,
  tokenCoverageNotes,
  tokensPartial,
  usageWeek,
  weightedTokens,
} from "./index.ts";

const window = (id: string, kind: string, usedPercent: number): PlanWindowView => ({ id, kind, label: id, usedPercent, resetsAt: null, windowDurationMins: null });
const account = (overrides: Partial<PlanAccountView>): PlanAccountView => ({
  key: `instance:${overrides.instanceId ?? "claudeAgent"}`,
  instanceId: "claudeAgent",
  driver: "claudeAgent",
  displayName: "Claude",
  plan: null,
  email: null,
  authType: null,
  sourceLabel: null,
  checkedAt: "2026-10-14T10:00:00.000Z",
  windows: [],
  unavailable: null,
  externalUsage: null,
  ...overrides,
});

describe("primaryWindow", () => {
  it("prefers the weekly window, then session", () => {
    expect(primaryWindow([window("five_hour", "session", 70), window("seven_day", "weekly", 38)])?.id).toBe("seven_day");
    expect(primaryWindow([window("other", "other", 1), window("five_hour", "session", 70)])?.id).toBe("five_hour");
    expect(primaryWindow([window("x", "future-kind", 1)])?.id).toBe("x");
    expect(primaryWindow([])).toBeNull();
  });
});

describe("selectPlanMeter", () => {
  it("follows the bots instance first when it reports windows", () => {
    const plan = {
      accounts: [
        account({ instanceId: "claudeAgent", plan: "Claude Pro", windows: [window("seven_day", "weekly", 80)] }),
        account({ instanceId: "claude-bots", plan: "Claude Max", windows: [window("seven_day", "weekly", 38)] }),
      ],
      sourceErrors: [],
    };
    const meter = selectPlanMeter(plan, { preferInstanceIds: ["claude-bots"] });
    expect(meter?.label).toBe("Claude Max");
    expect(meter?.window?.usedPercent).toBe(38);
    expect(meter?.note).toBeNull();
  });

  it("uses any account with windows when the preferred one has none, else explains", () => {
    const bedrock = account({ instanceId: "claude-bots", displayName: "Bots (Claude)", plan: "Amazon Bedrock", authType: "bedrock", unavailable: { reason: "unsupported", message: null } });
    const codex = account({ instanceId: "codex", driver: "codex", displayName: null, windows: [window("primary", "weekly", 5)] });
    expect(selectPlanMeter({ accounts: [bedrock, codex], sourceErrors: [] }, { preferInstanceIds: ["claude-bots"] })?.label).toBe("Codex");
    const only = selectPlanMeter({ accounts: [bedrock], sourceErrors: [] }, { preferInstanceIds: ["claude-bots"] });
    expect(only).toMatchObject({ label: "Amazon Bedrock", window: null, note: "Usage isn't reported for this account." });
    const failed = selectPlanMeter({ accounts: [account({ unavailable: { reason: "probeFailed", message: "Usage endpoint timed out." } })], sourceErrors: [] });
    expect(failed?.note).toBe("Usage endpoint timed out.");
  });

  it("per instance (Settings › Models and usage, CP-08): only that instance's own account, never another's windows", () => {
    const bedrock = account({ instanceId: "claude-bots", displayName: "Bots (Claude)", plan: "Amazon Bedrock", authType: "bedrock", unavailable: { reason: "unsupported", message: null } });
    const codexBots = account({ instanceId: "codex-bots", driver: "codex", displayName: "Bots (Codex)", plan: "ChatGPT Plus", windows: [window("primary", "weekly", 12)] });
    const plan = { accounts: [bedrock, codexBots], sourceErrors: [] };
    expect(instancePlanMeter(plan, "codex-bots")).toMatchObject({ label: "ChatGPT Plus", window: { usedPercent: 12 } });
    expect(instancePlanMeter(plan, "claude-bots")).toMatchObject({ label: "Amazon Bedrock", window: null, note: "Usage isn't reported for this account." });
    expect(instancePlanMeter({ accounts: [bedrock], sourceErrors: [] }, "codex-bots")).toBeNull();
    expect(instancePlanMeter(null, "codex-bots")).toBeNull();
    // Codex on Bedrock (review R3): T3 says `amazonBedrock`, and its probe fails with a JSON-RPC error.
    const codexBedrock = account({ instanceId: "codex-bots", driver: "codex", displayName: "Bots (Codex)", plan: "Amazon Bedrock", authType: "amazonBedrock", unavailable: { reason: "probeFailed", message: "Codex could not read usage (JSON-RPC -32600)." } });
    expect(instancePlanMeter({ accounts: [codexBedrock], sourceErrors: [] }, "codex-bots")).toMatchObject({ window: null, note: "Usage isn't reported for this account." });
  });

  it("is null without any plan usage", () => {
    expect(selectPlanMeter(null)).toBeNull();
    expect(selectPlanMeter({ accounts: [], sourceErrors: [] })).toBeNull();
  });
});

describe("Bots' usage", () => {
  it("matches the bots dir by prefix, or by its last two segments across a symlinked /home", () => {
    expect(pathWithin("/home/u/opne-bots-dev/claude-bots/projects", "/home/u/opne-bots-dev/claude-bots")).toBe(true);
    expect(pathWithin("/local/home/u/opne-bots-dev/claude-bots/projects", "/home/u/opne-bots-dev/claude-bots/")).toBe(true);
    expect(pathWithin("/local/home/u/.claude/projects", "/home/u/opne-bots-dev/claude-bots")).toBe(false);
    expect(pathWithin("/home/u/opne-bots-dev/claude-bots-old/projects", "/home/u/opne-bots-dev/claude-bots")).toBe(false);
    expect(pathWithin("/x", "")).toBe(false);
  });

  it("counts only buckets and sources under the bots dir, never the user's own sessions", () => {
    const tokens = (n: number) => ({ uncachedInput: n, cachedInput: 0, cacheCreation: 0, output: n, reasoning: 0 });
    const bucket = (sourcePath: string | null, n: number, costUsd: number) => ({
      day: "2026-10-14",
      hourStart: null,
      provider: "claude",
      model: "claude-haiku-5-5",
      sourcePath,
      tokens: tokens(n),
      costUsd,
      costSource: "modelPriced",
      records: 1,
      sessions: 1,
    });
    const source = (homePath: string, distinctSessions: number) => ({ provider: "claude", homePath, status: "ok", message: null, distinctSessions, scannedFiles: 1 });
    const summary = {
      readAt: "t",
      timeZone: "UTC",
      sinceDay: "2026-10-08",
      untilDay: "2026-10-14",
      buckets: [bucket("/local/home/u/opne-bots-dev/claude-bots/projects", 100, 0.5), bucket("/local/home/u/.claude/projects", 1_000_000, 900), bucket(null, 7, 1)],
      sources: [source("/local/home/u/opne-bots-dev/claude-bots/projects", 3), source("/local/home/u/.claude/projects", 400)],
      pricing: { status: "fresh", source: "LiteLLM", fetchedAt: null },
      totals: { tokens: { ...tokens(0), total: 0 }, costUsd: 0, records: 0, sessions: 0 },
    };
    expect(botsUsage(summary, ["/home/u/opne-bots-dev/claude-bots", null])).toEqual({ matched: true, tokens: 200, costUsd: 0.5, priced: true, sessions: 3 });
    expect(botsUsage(summary, [])).toEqual({ matched: false, tokens: 0, costUsd: 0, priced: false, sessions: 0 });
    // codex-bots (CP-08): its CODEX_HOME's sessions, which T3's Codex reader scans; an unpriced model has no cost.
    const codex = { ...summary, buckets: [{ ...bucket("/local/home/u/opne-bots-dev/codex-bots/sessions", 50, 0), provider: "codex", model: "openai.gpt-5.6-luna", costSource: "unpriced" }], sources: [{ ...source("/local/home/u/opne-bots-dev/codex-bots/sessions", 2), provider: "codex" }] };
    expect(botsUsage(codex, ["/home/u/opne-bots-dev/codex-bots"])).toEqual({ matched: true, tokens: 100, costUsd: 0, priced: false, sessions: 2 });

    // The models Bots completed a turn on (FI-02): output under the bots dir only; the user's own
    // sessions, a turn with no output and Claude's synthetic API-error messages prove nothing.
    const bots = "/local/home/u/opne-bots-dev/claude-bots/projects";
    const withModel = (model: string, sourcePath: string | null, output: number) => ({ ...bucket(sourcePath, 1, 0), model, tokens: { ...tokens(1), output } });
    const many = {
      ...summary,
      buckets: [
        withModel("claude-haiku-5-5", bots, 40),
        withModel("claude-sonnet-5-5", "/local/home/u/.claude/projects", 900),
        withModel("claude-haiku-4-5", bots, 0),
        withModel("<synthetic>", bots, 3),
        withModel("claude-opus-5-5", null, 9),
      ],
    };
    expect([...provenModels(many, ["/home/u/opne-bots-dev/claude-bots"])]).toEqual(["claude-haiku-5-5"]);
    expect(provenModels(many, [null]).size).toBe(0);
  });
});

describe("day ranges", () => {
  // 2026-10-14T23:30Z is already the 15th in Berlin (UTC+2) and still the 14th in Los Angeles.
  const late = Date.UTC(2026, 9, 14, 23, 30);

  it("buckets days in the user's time zone", () => {
    expect(dayInTimeZone(late, "Europe/Berlin")).toBe("2026-10-15");
    expect(dayInTimeZone(late, "America/Los_Angeles")).toBe("2026-10-14");
  });

  it("spans the last N calendar days, across month ends", () => {
    expect(lastDaysRange(late, "Europe/Berlin")).toEqual({ sinceDay: "2026-10-09", untilDay: "2026-10-15", timeZone: "Europe/Berlin" });
    expect(lastDaysRange(Date.UTC(2026, 2, 2, 12), "UTC", 7)).toEqual({ sinceDay: "2026-02-24", untilDay: "2026-03-02", timeZone: "UTC" });
    expect(lastDaysRange(late, "UTC", 1)).toEqual({ sinceDay: "2026-10-14", untilDay: "2026-10-14", timeZone: "UTC" });
  });
});

describe("per-Bot usage (F3): real counts, estimated plan share", () => {
  const NOW = Date.parse("2026-10-14T16:00:00.000Z");
  const weekly: PlanWindowView = { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 38, resetsAt: "2026-10-15T16:00:00.000Z", windowDurationMins: 7 * 24 * 60 };
  const tokens = (uncachedInput: number, output: number, cachedInput = 0) => ({ uncachedInput, cachedInput, cacheCreation: 0, output, reasoning: 0 });
  const thread = {
    threadId: "t1" as never,
    history: { cursor: null, hasMore: false },
    runs: [
      { id: "r1", status: "completed", requestedAt: "2026-10-14T14:30:00.000Z", startedAt: null, completedAt: null, scheduledTaskId: "task-1", model: { instanceId: "claude-bots", model: "opus" }, turnsKnown: true },
      { id: "r2", status: "completed", requestedAt: "2026-10-13T10:00:00.000Z", startedAt: null, completedAt: null, scheduledTaskId: null, model: { instanceId: "claude-bots", model: "opus" }, turnsKnown: true },
      { id: "old", status: "completed", requestedAt: "2026-10-01T10:00:00.000Z", startedAt: null, completedAt: null, scheduledTaskId: null, model: { instanceId: "claude-bots", model: "opus" }, turnsKnown: true },
    ],
    turns: [
      { id: "p1", runId: "r1", status: "completed", startedAt: null, completedAt: "2026-10-14T14:31:00.000Z", usageStatus: "complete", tokens: tokens(1000, 200, 5000), tokensPartial: false, hasSubagents: false },
      { id: "p2", runId: "r2", status: "completed", startedAt: null, completedAt: "2026-10-13T10:01:00.000Z", usageStatus: "complete", tokens: tokens(500, 100), tokensPartial: false, hasSubagents: true },
      { id: "p3", runId: "r2", status: "completed", startedAt: null, completedAt: "2026-10-13T10:02:00.000Z", usageStatus: null, tokens: null, tokensPartial: false, hasSubagents: false },
      { id: "p0", runId: "old", status: "completed", startedAt: null, completedAt: "2026-10-01T10:01:00.000Z", usageStatus: "complete", tokens: tokens(9_000, 9_000), tokensPartial: false, hasSubagents: false },
    ],
  };

  it("uses the plan's weekly window, else the last 7 days", () => {
    expect(usageWeek(weekly, NOW)).toEqual({ startMs: Date.parse("2026-10-08T16:00:00.000Z"), endMs: Date.parse("2026-10-15T16:00:00.000Z"), basis: "plan", label: "this week" });
    expect(usageWeek(null, NOW)).toEqual({ startMs: NOW - 7 * 86_400_000, endMs: Number.POSITIVE_INFINITY, basis: "rolling", label: "the last 7 days" });
    expect(usageWeek({ ...weekly, kind: "session" }, NOW).basis).toBe("rolling");
  });

  it("counts the week's runs and reported tokens from the Bot's threads", () => {
    const usage = botWeekUsage([thread, null], { week: usageWeek(null, NOW), plan: null });
    expect(usage).toMatchObject({ runs: 2, routineRuns: 1, turns: 3, reportedTurns: 2, subagentTurns: 1, planUsedPercent: null, sharePercent: null, ofUsed: null });
    expect(usage.tokens).toEqual({ uncachedInput: 1500, cachedInput: 5000, cacheCreation: 0, output: 300, reasoning: 0, total: 6800 });
    expect(usage.weighted).toBe(1500 + 500 + 1500);
    // The row shows tokens without the cache reads (most of a Bot's raw total: RC-06).
    expect(usage.freshTokens).toBe(1800);
    expect(freshTokens({ uncachedInput: 10, cacheCreation: 5, output: 2 })).toBe(17);
  });

  // RC-06: "802k+" against 1.44M real: only the live window's 14 turns were summed.
  it("counts every turn of the week from T3's full record, once, with the live window's own first", () => {
    const week = usageWeek(null, NOW);
    const bounded = { ...thread, history: { cursor: "c1", hasMore: true } };
    const run = (id: string, requestedAt: string, scheduledTaskId: string | null = null) => ({ id, status: "completed", requestedAt, startedAt: null, completedAt: null, scheduledTaskId, model: { instanceId: "claude-bots", model: "opus" }, turnsKnown: true });
    const turn = (id: string, runId: string, completedAt: string, t: ReturnType<typeof tokens>, tokensPartial = false) => ({ id, runId, status: tokensPartial ? "interrupted" : "completed", startedAt: null, completedAt, usageStatus: tokensPartial ? "unavailable" : "complete", tokens: t, tokensPartial, hasSubagents: false });
    const backfill = {
      threadId: "t1" as never,
      runs: [run("r2", "2026-10-13T10:00:00.000Z"), run("h1", "2026-10-12T09:00:00.000Z", "task-1"), run("h2", "2026-10-09T09:00:00.000Z"), run("ancient", "2026-09-01T09:00:00.000Z")],
      turns: [
        // p2 is in the live window too (the window's copy counts, never both).
        turn("p2", "r2", "2026-10-13T10:01:00.000Z", tokens(1, 1)),
        turn("b1", "h1", "2026-10-12T09:01:00.000Z", tokens(2000, 300, 40_000)),
        turn("b2", "h2", "2026-10-09T09:01:00.000Z", tokens(3000, 0, 50_000), true),
        turn("b0", "ancient", "2026-09-01T09:01:00.000Z", tokens(9, 9)),
      ],
    };
    const usage = botWeekUsage([bounded], { week, plan: null, backfill: new Map([["t1", backfill]]) });
    expect(usage).toMatchObject({ runs: 4, routineRuns: 2, runsComplete: true, runsWithoutTokens: 0, turns: 5, reportedTurns: 4, partialTurns: 1, lastCallTurns: 1 });
    expect(usage.tokens).toMatchObject({ uncachedInput: 1500 + 2000 + 3000, cachedInput: 5000 + 40_000 + 50_000, output: 300 + 300 });
    expect(usage.freshTokens).toBe(6500 + 600);
    // Stopped turns and the turn that reported nothing make the count a lower bound, and say so.
    expect(tokensPartial(usage)).toBe(true);
    expect(tokenCoverageNotes(usage)).toEqual(["1 stopped or unfinished reply counts only its last call", "1 reply reported no tokens"]);
    // History runs the full record doesn't have (it is older than them) still count, without tokens.
    const history = { threadId: "t1" as never, since: "2026-10-07T15:00:00.000Z", complete: true, pages: 1, runs: [{ id: "h3", status: "unknown", requestedAt: "2026-10-14T15:30:00.000Z", startedAt: null, completedAt: null, scheduledTaskId: null, model: null, turnsKnown: false }] };
    const both = botWeekUsage([bounded], { week, plan: null, backfill: new Map([["t1", backfill]]), history: new Map([["t1", history]]) });
    expect(both).toMatchObject({ runs: 5, runsWithoutTokens: 1 });
    expect(tokenCoverageNotes(both, "too many to read here")).toContain("1 older reply not in the tokens: too many to read here");
    // The chat paged older messages in: the window lists h1 without turns, the full record with them.
    const scrolled = { ...bounded, runs: [...bounded.runs, { ...run("h1", "2026-10-12T09:00:00.000Z", "task-1"), status: "unknown", model: null, turnsKnown: false }] };
    expect(botWeekUsage([scrolled], { week, plan: null, backfill: new Map([["t1", backfill]]) })).toMatchObject({ runs: 4, runsWithoutTokens: 0 });
  });

  it("counts runs older than T3's bounded window from paged history, stable across reloads (QA-002)", () => {
    const week = usageWeek(null, NOW);
    const message = (id: string, requestedAt: string, scheduledTaskId: string | null = null) => ({ id, status: "unknown", requestedAt, startedAt: null, completedAt: null, scheduledTaskId, model: null, turnsKnown: false });
    // The live window has the two newest runs; older ones exist (hasMore) but aren't paged yet.
    const bounded = { ...thread, history: { cursor: "c1", hasMore: true } };
    const before = botWeekUsage([bounded], { week, plan: null });
    expect(before).toMatchObject({ runs: 2, runsComplete: false, runsWithoutTokens: 0 });
    // Paged back to the week's start: every run counts once (r2 is in both), tokens stay the window's.
    // The week starts 2026-10-07T16:00Z (NOW − 7 days); paged from an hour before it.
    expect(week.startMs).toBe(Date.parse("2026-10-07T16:00:00.000Z"));
    const since = "2026-10-07T15:00:00.000Z";
    const history = { threadId: "t1" as never, since, complete: true, pages: 2, runs: [message("r2", "2026-10-13T10:00:00.000Z"), message("h1", "2026-10-12T09:00:00.000Z", "task-1"), message("h2", "2026-10-09T09:00:00.000Z")] };
    const after = botWeekUsage([bounded], { week, plan: null, history: new Map([["t1", history]]) });
    expect(after).toMatchObject({ runs: 4, routineRuns: 2, runsComplete: true, runsWithoutTokens: 2, reportedTurns: 2 });
    expect(after.tokens.total).toBe(before.tokens.total);
    // Paging that stopped at its cap, or began after the week's start, is a lower bound.
    expect(botWeekUsage([bounded], { week, plan: null, history: new Map([["t1", { ...history, complete: false }]]) }).runsComplete).toBe(false);
    expect(historyCovers(bounded, { complete: true, since: "2026-10-07T16:01:00.000Z" }, week)).toBe(false);
    expect(historyCovers(thread, null, week)).toBe(true);
  });

  it("reads the full record when the week reaches past the window, and when the chat paged older runs in without their tokens (RC-06)", () => {
    const week = usageWeek(null, NOW);
    const message = (id: string, requestedAt: string) => ({ id, status: "unknown", requestedAt, startedAt: null, completedAt: null, scheduledTaskId: null, model: null, turnsKnown: false });
    // The window holds the week: nothing to read.
    expect(needsFullRecord(thread, week)).toBe(false);
    // Older history exists past the window's oldest run, inside the week.
    expect(needsFullRecord({ ...thread, runs: thread.runs.slice(0, 1), history: { cursor: "c1", hasMore: true } }, week)).toBe(true);
    // The chat paged the whole thread in: no more history, but a run of the week known only from its message.
    expect(needsFullRecord({ ...thread, runs: [...thread.runs.slice(0, 1), message("h1", "2026-10-12T09:00:00.000Z")] }, week)).toBe(true);
    // …and one older than the week asks for nothing.
    expect(needsFullRecord({ ...thread, runs: [...thread.runs.slice(0, 1), message("h0", "2026-10-01T09:00:00.000Z")] }, week)).toBe(false);
    // …nor does one of the week that never ran (cancelled before it started): it has no tokens to read.
    expect(needsFullRecord({ ...thread, runs: [...thread.runs.slice(0, 1), { ...message("h2", "2026-10-12T09:00:00.000Z"), status: "cancelled" }] }, week)).toBe(false);
  });

  it("says when the count and the tokens are lower bounds", () => {
    expect(runsPhrase({ runs: 61, runsComplete: true })).toBe("61 replies");
    expect(runsPhrase({ runs: 1, runsComplete: true })).toBe("1 reply");
    expect(runsPhrase({ runs: 12, runsComplete: false })).toBe("at least 12 replies");
    expect(tokensPartial({ reportedTurns: 3, runsWithoutTokens: 49 })).toBe(true);
    expect(tokensPartial({ reportedTurns: 0, runsWithoutTokens: 49 })).toBe(false);
    expect(tokensPartial({ reportedTurns: 3, runsWithoutTokens: 0 })).toBe(false);
    expect(tokensPartial({ reportedTurns: 3, runsWithoutTokens: 0, partialTurns: 1, turns: 3 })).toBe(true);
    expect(tokensPartial({ reportedTurns: 3, runsWithoutTokens: 0, partialTurns: 0, turns: 4 })).toBe(true);
    expect(tokensPartial({ reportedTurns: 3, runsWithoutTokens: 0, partialTurns: 0, turns: 3 })).toBe(false);
    expect(tokenCoverageNotes({ runs: 3, runsWithoutTokens: 0, reportedTurns: 3, partialTurns: 0, turns: 3 })).toEqual([]);
    expect(tokenCoverageNotes({ runs: 3, runsWithoutTokens: 2, reportedTurns: 0, partialTurns: 0, turns: 3 })).toEqual([]);
    expect(tokenCoverageNotes({ runs: 9, runsWithoutTokens: 2, reportedTurns: 3, partialTurns: 2, lastCallTurns: 2, turns: 3 })).toEqual([
      "2 stopped or unfinished replies count only their last call",
      "2 older replies not in the tokens: the server keeps tokens per reply only for its newest replies here",
    ]);
    // A total the provider itself marked partial is worded apart from a last-call count.
    expect(tokenCoverageNotes({ runs: 3, runsWithoutTokens: 0, reportedTurns: 3, partialTurns: 3, lastCallTurns: 1, turns: 3 })).toEqual([
      "1 stopped or unfinished reply counts only its last call",
      "2 replies have only part of their total, as the provider reported it",
    ]);
  });

  it("doesn't count a queued message cancelled before it ran", () => {
    const cancelled = { ...thread, runs: [...thread.runs, { id: "q1", status: "cancelled", requestedAt: "2026-10-14T15:00:00.000Z", startedAt: null, completedAt: "2026-10-14T15:01:00.000Z", scheduledTaskId: null, model: null, turnsKnown: true }] };
    expect(botWeekUsage([cancelled], { week: usageWeek(null, NOW), plan: null }).runs).toBe(2);
  });

  it("estimates the plan share from the host's weighted tokens, never above the plan's own use", () => {
    const usage = botWeekUsage([thread], { week: usageWeek(weekly, NOW), plan: weekly, hostWeighted: 35_000 });
    expect(usage.ofUsed).toBeCloseTo(0.1);
    expect(usage.sharePercent).toBeCloseTo(3.8);
    // The scan undercounting the Bot can't make it more than everything.
    expect(botWeekUsage([thread], { week: usageWeek(weekly, NOW), plan: weekly, hostWeighted: 10 }).sharePercent).toBe(38);
    expect(botWeekUsage([thread], { week: usageWeek(weekly, NOW), plan: weekly, hostWeighted: null }).sharePercent).toBeNull();
  });

  it("weights tokens like list prices and sums a provider's summary buckets", () => {
    expect(weightedTokens({ uncachedInput: 100, cachedInput: 1000, cacheCreation: 100, output: 10, reasoning: 5 })).toBe(100 + 100 + 125 + 50);
    const summary = {
      buckets: [
        { day: "2026-10-08", provider: "claude", tokens: tokens(100, 0) },
        { day: "2026-10-12", provider: "claude", tokens: tokens(100, 10) },
        { day: "2026-10-12", provider: "codex", tokens: tokens(999, 999) },
      ],
    } as never;
    expect(summaryWeighted(summary, { provider: "claude", sinceDay: "2026-10-09" })).toBe(150);
    expect(summaryWeighted(summary, { provider: "claude" })).toBe(250);
  });
});
