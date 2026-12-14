import type { PlanUsageView } from "@open-bots/t3-adapter/types";
import { describe, expect, it } from "vite-plus/test";

import {
  acknowledgePause,
  botLimitsStatus,
  dayCounts,
  DEFAULT_RUNS_PER_DAY,
  EMPTY_BOT_LEDGER,
  EMPTY_LIMITS_CONFIG,
  effectiveLimits,
  limitCard,
  limitDecision,
  limitEventText,
  limitFeedEvents,
  localDay,
  newLimitEvents,
  nextLocalMidnight,
  observeBot,
  parseLimitsConfig,
  parseLimitsLedger,
  patchBotLimits,
  patchDefaults,
  planNotice,
  planWarningEvent,
  pruneLedger,
  recordCatchUp,
  recordClockRun,
  recordPause,
  recordResume,
  resumable,
  runWeightedTokens,
  sameBot,
  stampLimitsConfig,
  suggestedRaise,
  usageLine,
  usageLineShown,
  type BotLedger,
  type ObservedRun,
  type RoutineRow,
} from "./index.ts";

const LA = "America/Los_Angeles";
const at = (iso: string) => Date.parse(iso);
const iso = (ms: number) => {
  const value = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(ms);
  const get = (type: string) => value.find((part) => part.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}Z`;
};

describe("the launcher's local day", () => {
  it("ends at local midnight", () => {
    // Wed Oct 14 2026, 9:00 AM PDT → Thu 00:00 PDT = 07:00Z.
    expect(iso(nextLocalMidnight(at("2026-10-14T16:00:00Z"), LA))).toBe("2026-10-15T07:00:00Z");
    expect(iso(nextLocalMidnight(at("2026-10-15T06:59:59Z"), LA))).toBe("2026-10-15T07:00:00Z");
    expect(iso(nextLocalMidnight(at("2026-10-15T07:00:00Z"), LA))).toBe("2026-10-16T07:00:00Z");
    expect(iso(nextLocalMidnight(at("2026-10-14T16:00:00Z"), "UTC"))).toBe("2026-10-15T00:00:00Z");
  });

  it("is 25 hours on the fall-back day and 23 on the spring-forward day", () => {
    // Sun Nov 1 2026: PDT until 2:00, then PST. The next midnight is 08:00Z.
    const sundayStart = at("2026-11-01T07:00:00Z");
    expect(iso(nextLocalMidnight(sundayStart, LA))).toBe("2026-11-02T08:00:00Z");
    expect(nextLocalMidnight(sundayStart, LA) - sundayStart).toBe(25 * 3_600_000);
    // Sun Mar 8 2026: PST until 2:00, then PDT.
    const marchStart = at("2026-03-08T08:00:00Z");
    expect(nextLocalMidnight(marchStart, LA) - marchStart).toBe(23 * 3_600_000);
  });

  it("starts at 1:00 where clocks jump at midnight", () => {
    // Chile starts DST at 00:00 on Sep 6 2026: the day begins at 01:00 −03 (04:00Z).
    const start = nextLocalMidnight(at("2026-09-05T20:00:00Z"), "America/Santiago");
    expect(iso(start)).toBe("2026-09-06T04:00:00Z");
    expect(localDay(start, "America/Santiago")).toBe("2026-09-06");
    expect(localDay(start - 1, "America/Santiago")).toBe("2026-09-05");
  });
});

const routine = (overrides: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "task-1",
  title: "Morning scan",
  enabled: true,
  schedule: { type: "interval", everyMs: 1_800_000 },
  runCount: 10,
  lastRunAt: "2026-10-14T15:30:00.000Z",
  nextRunAt: "2026-10-14T16:00:00.000Z",
  updatedAt: "2026-10-14T15:30:01.000Z",
  ...overrides,
});
const observed = (overrides: Partial<ObservedRun> = {}): ObservedRun => ({
  runId: "run-1",
  routineId: "task-1",
  trigger: "scheduled",
  firedAt: "2026-10-14T15:30:00.000Z",
  settled: true,
  weighted: 1_000,
  ...overrides,
});
const NOW = at("2026-10-14T16:00:30Z");
const look = (bot: BotLedger, routines: ReadonlyArray<RoutineRow>, runs: ReadonlyArray<ObservedRun>, nowMs = NOW) => observeBot(bot, { routines, runs, nowMs, timeZone: LA });

describe("counting automatic runs", () => {
  it("counts a catch-up as automatic work, though T3 says manual, and once", () => {
    const first = look(EMPTY_BOT_LEDGER, [routine()], []);
    const caught = recordCatchUp(first, { routineId: "task-1", at: "2026-10-14T16:00:10.000Z" });
    expect(dayCounts(caught, { nowMs: NOW, timeZone: LA })).toMatchObject({ automaticRuns: 1, manualRuns: 0 });
    // The window's look at it (T3's message id says manual) keeps it a catch-up and adds its tokens.
    const later = at("2026-10-14T16:01:00Z");
    const seen = look(caught, [routine({ runCount: 11, lastRunAt: "2026-10-14T16:00:10.000Z" })], [observed({ runId: "run-c", trigger: "manual", firedAt: "2026-10-14T16:00:10.000Z", weighted: 700 })], later);
    expect(dayCounts(seen, { nowMs: later, timeZone: LA })).toMatchObject({ automaticRuns: 1, manualRuns: 0, weightedTokens: 700 });
    expect(botLimitsStatus("ada", EMPTY_LIMITS_CONFIG, seen, { nowMs: later, timeZone: LA }).caughtUp).toEqual({ "task-1": "2026-10-14T16:00:10.000Z" });
    // It survives the ledger's own check.
    expect(parseLimitsLedger({ version: 1, bots: { ada: seen } }).bots.ada!.runs.some((run) => run.trigger === "catch-up")).toBe(true);
  });

  it("counts the routine clock's own run (an occurrence no server time names) as automatic work, never as a catch-up", () => {
    const first = look(EMPTY_BOT_LEDGER, [routine()], []);
    const ran = recordClockRun(first, { routineId: "task-1", at: "2026-10-14T16:00:10.000Z" });
    expect(dayCounts(ran, { nowMs: NOW, timeZone: LA })).toMatchObject({ automaticRuns: 1, manualRuns: 0 });
    const later = at("2026-10-14T16:01:00Z");
    const seen = look(ran, [routine({ runCount: 11, lastRunAt: "2026-10-14T16:00:10.000Z" })], [observed({ runId: "run-c", trigger: "manual", firedAt: "2026-10-14T16:00:10.000Z", weighted: 700 })], later);
    expect(dayCounts(seen, { nowMs: later, timeZone: LA })).toMatchObject({ automaticRuns: 1, manualRuns: 0, weightedTokens: 700 });
    expect(botLimitsStatus("ada", EMPTY_LIMITS_CONFIG, seen, { nowMs: later, timeZone: LA }).caughtUp).toEqual({});
    expect(parseLimitsLedger({ version: 1, bots: { ada: seen } }).bots.ada!.runs.map((run) => run.trigger)).toContain("clock");
  });

  it("records the window's runs exactly and leaves your Run now out", () => {
    const bot = look(EMPTY_BOT_LEDGER, [routine()], [
      observed(),
      observed({ runId: "run-2", firedAt: "2026-10-14T15:00:00.000Z", weighted: 500 }),
      observed({ runId: "run-3", firedAt: "2026-10-14T15:10:00.000Z", trigger: "manual", weighted: 9_999 }),
    ]);
    expect(dayCounts(bot, { nowMs: NOW, timeZone: LA })).toEqual({ day: "2026-10-14", automaticRuns: 2, manualRuns: 1, weightedTokens: 1_500, runsWithoutTokens: 0 });
    // Seeing them again changes nothing (keyed by fire, not by look).
    expect(dayCounts(look(bot, [routine()], [observed()]), { nowMs: NOW, timeZone: LA }).automaticRuns).toBe(2);
  });

  it("doesn't back-fill a routine's old run count at first sight", () => {
    const bot = look(EMPTY_BOT_LEDGER, [routine({ runCount: 500 })], []);
    expect(dayCounts(bot, { nowMs: NOW, timeZone: LA }).automaticRuns).toBe(0);
    // Enabled at first sight: armed from now on, as far as the launcher knows (no earlier slot is "missed").
    expect(bot.seen["task-1"]).toMatchObject({ runCount: 500, armedSince: "2026-10-14T16:00:30.000Z" });
    expect(look(EMPTY_BOT_LEDGER, [routine({ enabled: false })], []).seen["task-1"]!.armedSince).toBeNull();
  });

  it("counts fires the window no longer shows from the row's run count", () => {
    const first = look(EMPTY_BOT_LEDGER, [routine()], []);
    // Three fires later; the window shows only the newest.
    const later = at("2026-10-14T17:00:30Z");
    const bot = look(
      first,
      [routine({ runCount: 13, lastRunAt: "2026-10-14T17:00:00.000Z", nextRunAt: "2026-10-14T17:30:00.000Z" })],
      [observed({ runId: "run-13", firedAt: "2026-10-14T17:00:00.000Z", settled: false, weighted: null })],
      later,
    );
    const counts = dayCounts(bot, { nowMs: later, timeZone: LA });
    expect(counts.automaticRuns).toBe(3);
    expect(counts.runsWithoutTokens).toBe(3);
    // With no window at all, the newest fire is at lastRunAt, scheduled (it fired at the old next run).
    const rowOnly = look(first, [routine({ runCount: 11, lastRunAt: "2026-10-14T16:00:05.000Z" })], [], later);
    expect(rowOnly.runs.at(-1)).toMatchObject({ key: `task-1:${at("2026-10-14T16:00:05.000Z")}`, trigger: "scheduled" });
  });

  it("puts uncounted fires on an unknown day when the looks span days", () => {
    const yesterday = look(EMPTY_BOT_LEDGER, [routine({ lastRunAt: "2026-10-13T20:00:00.000Z" })], [], at("2026-10-13T20:00:30Z"));
    const bot = look(yesterday, [routine({ runCount: 14, lastRunAt: "2026-10-14T15:30:00.000Z" })], [], NOW);
    // The newest is today; three others happened at times nobody recorded: not counted today.
    expect(dayCounts(bot, { nowMs: NOW, timeZone: LA }).automaticRuns).toBe(1);
    expect(bot.runs.filter((run) => run.at === null)).toHaveLength(3);
  });

  it("splits days at local midnight", () => {
    const bot = look(EMPTY_BOT_LEDGER, [routine()], [
      observed({ runId: "late", firedAt: "2026-10-15T06:59:59.000Z" }),
      observed({ runId: "early", firedAt: "2026-10-15T07:00:00.000Z" }),
    ], at("2026-10-15T07:30:00Z"));
    expect(dayCounts(bot, { nowMs: at("2026-10-15T07:30:00Z"), timeZone: LA }).automaticRuns).toBe(1);
    expect(dayCounts(bot, { nowMs: at("2026-10-15T06:59:59Z"), timeZone: LA }).automaticRuns).toBe(1);
  });

  it("counts both 1:30 AMs on the fall-back day", () => {
    const sunday = at("2026-11-01T20:00:00Z");
    const bot = look(EMPTY_BOT_LEDGER, [routine()], [
      observed({ runId: "pdt", firedAt: "2026-11-01T08:30:00.000Z" }),
      observed({ runId: "pst", firedAt: "2026-11-01T09:30:00.000Z" }),
    ], sunday);
    expect(dayCounts(bot, { nowMs: sunday, timeZone: LA }).automaticRuns).toBe(2);
  });

  it("notes when a routine is armed again", () => {
    const first = look(EMPTY_BOT_LEDGER, [routine({ enabled: false })], [], NOW);
    const resumed = look(first, [routine()], [], NOW + 60_000);
    expect(resumed.seen["task-1"]!.armedSince).toBe("2026-10-14T16:01:30.000Z");
    const rescheduled = look(resumed, [routine({ schedule: { type: "interval", everyMs: 3_600_000 } })], [], NOW + 120_000);
    expect(rescheduled.seen["task-1"]!.armedSince).toBe("2026-10-14T16:02:30.000Z");
  });

  it("weighs a run's tokens like the usage pane", () => {
    expect(runWeightedTokens([{ tokens: { uncachedInput: 100, cachedInput: 1_000, cacheCreation: 40, output: 20, reasoning: 0 } }, { tokens: null }])).toBe(100 + 100 + 50 + 100);
    expect(runWeightedTokens([{ tokens: null }])).toBeNull();
  });
});

/** `count` scheduled fires today (Oct 14, from 1:00 AM PDT, every 10 minutes). */
const ledgerWith = (count: number, nowMs = NOW): BotLedger =>
  look(
    EMPTY_BOT_LEDGER,
    [routine()],
    Array.from({ length: count }, (_, index) => observed({ runId: `run-${index}`, firedAt: `2026-10-14T${String(8 + Math.floor(index / 6)).padStart(2, "0")}:${String((index % 6) * 10).padStart(2, "0")}:00.000Z` })),
    nowMs,
  );
const options = { nowMs: NOW, timeZone: LA };
const limits = { runsPerDay: 3, weightedTokensPerDay: null };

describe("pausing and resuming", () => {
  it("pauses the Bot's enabled routines once the cap is reached", () => {
    expect(limitDecision(ledgerWith(2), limits, [routine()], options)).toBeNull();
    expect(limitDecision(ledgerWith(3), limits, [routine(), routine({ id: "task-2", enabled: false })], options)).toEqual({ type: "pause", metric: "runs", count: 3, cap: 3, routineIds: ["task-1"] });
    expect(limitDecision(ledgerWith(3), limits, [routine({ enabled: false })], options)).toBeNull();
    // A token cap, when set.
    expect(limitDecision(ledgerWith(2), { runsPerDay: 48, weightedTokensPerDay: 2_000 }, [routine()], options)).toMatchObject({ type: "pause", metric: "tokens", count: 2_000, cap: 2_000 });
  });

  it("re-pauses a routine someone resumed only after it fires again", () => {
    const decision = limitDecision(ledgerWith(3), limits, [routine()], options)!;
    const paused = recordPause(ledgerWith(3), decision as never, [{ id: "task-1", title: "Morning scan", updatedAt: "2026-10-14T16:00:31.000Z" }], options);
    expect(paused.pause).toMatchObject({ day: "2026-10-14", count: 3, cap: 3, acknowledgedAt: null });
    expect(limitDecision(paused, limits, [routine()], options)).toBeNull();
    const fired = look(paused, [routine()], [observed({ runId: "run-x", firedAt: "2026-10-14T16:30:00.000Z" })], at("2026-10-14T16:31:00Z"));
    const later = { ...options, nowMs: at("2026-10-14T16:31:00Z") };
    const extend = limitDecision(fired, limits, [routine()], later);
    expect(extend).toEqual({ type: "extend", routineIds: ["task-1"], metric: "runs", count: 4, cap: 3 });
    // R3-010: the re-pause, its event and the card count today's 4 runs, and offer a cap above them.
    const again = recordPause(fired, extend as never, [{ id: "task-1", title: "Morning scan", updatedAt: "2026-10-14T16:31:00.000Z" }], later);
    expect(again.pause).toMatchObject({ count: 4, cap: 3 });
    expect(again.events.at(-1)).toMatchObject({ type: "paused", count: 4, cap: 3 });
    const card = limitCard(botLimitsStatus("ada", { ...EMPTY_LIMITS_CONFIG, bots: { ada: { runsPerDay: 3 } } }, again, later), () => "12:00 AM");
    expect(card).toMatchObject({ title: "Paused automatic work: 4 runs today", raiseLabel: "Raise to 28 and resume", raise: { runsPerDay: 28, resume: true } });
  });

  it("offers a cap above TODAY's count even when the pause recorded fewer (a ledger from before)", () => {
    const stale = recordPause(ledgerWith(3), { type: "pause", metric: "runs", count: 2, cap: 2, routineIds: ["task-1"] }, [{ id: "task-1", title: "Morning scan", updatedAt: "u" }], options);
    const card = limitCard(botLimitsStatus("ada", { ...EMPTY_LIMITS_CONFIG, bots: { ada: { runsPerDay: 2 } } }, stale, options), () => "12:00 AM");
    expect(card).toMatchObject({ title: "Paused automatic work: 3 runs today", raise: { runsPerDay: 27, resume: true } });
    // A cap already raised above today's count: just resume.
    expect(limitCard(botLimitsStatus("ada", { ...EMPTY_LIMITS_CONFIG, bots: { ada: { runsPerDay: 5 } } }, stale, options), () => "")?.raise).toEqual({ resume: true });
    expect(limitCard(botLimitsStatus("ada", { ...EMPTY_LIMITS_CONFIG, bots: { ada: { runsPerDay: 3 } } }, stale, options), () => "")?.raise).toEqual({ runsPerDay: 27, resume: true });
  });

  it("resumes at midnight only what it paused and nobody touched", () => {
    const decision = limitDecision(ledgerWith(3), limits, [routine(), routine({ id: "task-2" }), routine({ id: "task-3" })], options)!;
    const paused = recordPause(ledgerWith(3), decision as never, [
      { id: "task-1", title: "Morning scan", updatedAt: "2026-10-14T16:00:31.000Z" },
      { id: "task-2", title: "Inbox sweep", updatedAt: "2026-10-14T16:00:31.000Z" },
      { id: "task-3", title: "Recap", updatedAt: "2026-10-14T16:00:31.000Z" },
    ], options);
    const afterMidnight = { nowMs: at("2026-10-15T07:00:05Z"), timeZone: LA };
    const rows = [
      routine({ enabled: false, updatedAt: "2026-10-14T16:00:31.000Z" }),
      // Edited while paused: it stays paused.
      routine({ id: "task-2", enabled: false, updatedAt: "2026-10-14T18:00:00.000Z" }),
      // Resumed by hand already.
      routine({ id: "task-3", enabled: true }),
      // Paused by you before the limit: never touched by it.
      routine({ id: "task-4", enabled: false }),
    ];
    const resume = limitDecision(paused, limits, rows, afterMidnight);
    expect(resume).toEqual({ type: "resume", reason: "midnight", resume: ["task-1"], kept: ["task-2"] });
    const resumed = recordResume(paused, { reason: "midnight", cap: null, resumed: ["task-1"], kept: ["task-2"] }, afterMidnight.nowMs);
    expect(resumed.pause).toBeNull();
    expect(resumed.events.at(-1)).toMatchObject({ type: "resumed", reason: "midnight", routines: ["Morning scan"], kept: ["Inbox sweep"] });
    expect(limitEventText(resumed.events.at(-1)!)).toBe("Resumed automatic work: a new day; Inbox sweep stayed paused (changed while paused)");
    // The owner's Raise and resume brings back every one still paused.
    expect(resumable(paused.pause!, rows, { owner: true })).toEqual({ resume: ["task-1", "task-2"], kept: [] });
  });

  it("acknowledges, reports new events once, and drops gone Bots", () => {
    const paused = recordPause(ledgerWith(3), { type: "pause", metric: "runs", count: 3, cap: 3, routineIds: ["task-1"] }, [{ id: "task-1", title: "Morning scan", updatedAt: "u" }], options);
    expect(acknowledgePause(paused, NOW).pause?.acknowledgedAt).toBe("2026-10-14T16:00:30.000Z");
    expect(newLimitEvents(ledgerWith(3), paused).map((event) => event.type)).toEqual(["paused"]);
    expect(newLimitEvents(paused, paused)).toEqual([]);
    expect(limitEventText(paused.events[0]!)).toBe("Paused automatic work: 3 runs today (Morning scan)");
    const ledger = { version: 1 as const, bots: { a: paused, b: EMPTY_BOT_LEDGER } };
    expect(Object.keys(pruneLedger(ledger, new Set(["a"])).bots)).toEqual(["a"]);
    expect(parseLimitsLedger(JSON.parse(JSON.stringify(ledger)))).toEqual(ledger);
    expect(parseLimitsLedger({ version: 2 })).toEqual({ version: 1, bots: {} });
  });
});

describe("settings", () => {
  it("default to 48 runs a day and no token cap", () => {
    expect(effectiveLimits(EMPTY_LIMITS_CONFIG, "x")).toEqual({ runsPerDay: DEFAULT_RUNS_PER_DAY, weightedTokensPerDay: null });
    expect(parseLimitsConfig({ version: 1, defaults: { runsPerDay: -4 }, bots: { a: { runsPerDay: 72 }, b: "nope" } })).toEqual({ version: 1, defaults: { runsPerDay: 48, weightedTokensPerDay: null }, bots: { a: { runsPerDay: 72 } } });
  });

  it("patch per Bot and globally, refusing bad values", () => {
    const raised = patchBotLimits(EMPTY_LIMITS_CONFIG, "ada", { runsPerDay: 72, resume: true });
    expect(raised).toEqual({ ok: true, value: { config: { version: 1, defaults: { runsPerDay: 48, weightedTokensPerDay: null }, bots: { ada: { runsPerDay: 72 } } }, resume: true, acknowledge: false } });
    const back = patchBotLimits(raised.ok ? raised.value.config : EMPTY_LIMITS_CONFIG, "ada", { runsPerDay: null });
    expect(back.ok && back.value.config.bots).toEqual({});
    expect(patchBotLimits(EMPTY_LIMITS_CONFIG, "ada", { weightedTokensPerDay: 50_000 }).ok).toBe(true);
    expect(patchBotLimits(EMPTY_LIMITS_CONFIG, "ada", { runsPerDay: 0 })).toMatchObject({ ok: false });
    expect(patchBotLimits(EMPTY_LIMITS_CONFIG, "ada", { runsPerDay: 2.5 })).toMatchObject({ ok: false });
    expect(patchBotLimits(EMPTY_LIMITS_CONFIG, "ada", { bogus: 1 })).toMatchObject({ ok: false, error: "unknown field bogus" });
    expect(patchBotLimits(EMPTY_LIMITS_CONFIG, "ada", { resume: true, acknowledge: true })).toMatchObject({ ok: false });
    const defaults = patchDefaults(EMPTY_LIMITS_CONFIG, { defaults: { runsPerDay: 24, weightedTokensPerDay: 1_000_000 } });
    expect(defaults.ok && defaults.value.defaults).toEqual({ runsPerDay: 24, weightedTokensPerDay: 1_000_000 });
    expect(patchDefaults(EMPTY_LIMITS_CONFIG, { runsPerDay: 24 })).toMatchObject({ ok: false });
  });

  it("keep the install's away wait for routine cards (0 = off), refusing anything else", () => {
    const set = patchDefaults(EMPTY_LIMITS_CONFIG, { defaults: { awayDeclineMinutes: 0 } });
    expect(set.ok && set.value.defaults).toEqual({ runsPerDay: 48, weightedTokensPerDay: null, awayDeclineMinutes: 0 });
    expect(parseLimitsConfig({ version: 1, defaults: { awayDeclineMinutes: 30 } }).defaults.awayDeclineMinutes).toBe(30);
    expect(parseLimitsConfig({ version: 1, defaults: { awayDeclineMinutes: 3000 } }).defaults).toEqual({ runsPerDay: 48, weightedTokensPerDay: null });
    for (const value of [-1, 2.5, 24 * 60 + 1, "10"]) expect(patchDefaults(EMPTY_LIMITS_CONFIG, { defaults: { awayDeclineMinutes: value } })).toMatchObject({ ok: false });
  });
});

describe("caps and counts belong to one Bot, not a slug (R3-015)", () => {
  const OLD = "aaaaaaaaaaaa";
  const NEW = "bbbbbbbbbbbb";
  const config = parseLimitsConfig({ version: 1, defaults: { runsPerDay: 48 }, bots: { ada: { runsPerDay: 3, identity: OLD }, bea: { runsPerDay: 5 }, cid: { runsPerDay: 6, identity: "not-a-hash" } } });

  it("keep the identity they were set for (a malformed one is dropped)", () => {
    expect(config.bots).toEqual({ ada: { runsPerDay: 3, identity: OLD }, bea: { runsPerDay: 5 }, cid: { runsPerDay: 6 } });
    expect(parseLimitsConfig({ version: 1, bots: { ada: { identity: OLD } } }).bots).toEqual({}); // an identity alone is no cap
    expect(parseLimitsLedger({ version: 1, bots: { ada: { ...EMPTY_BOT_LEDGER, identity: OLD } } }).bots.ada?.identity).toBe(OLD);
  });

  it("apply only to that Bot; one from before identities goes with the slug", () => {
    expect(sameBot({ identity: OLD }, OLD)).toBe(true);
    expect(sameBot({ identity: OLD }, NEW)).toBe(false);
    expect(sameBot({ identity: OLD }, null)).toBe(false);
    expect(sameBot({}, NEW)).toBe(true);
    expect(sameBot(undefined, OLD)).toBe(false);
    expect(effectiveLimits(config, "ada", OLD).runsPerDay).toBe(3);
    expect(effectiveLimits(config, "ada", NEW).runsPerDay).toBe(48);
    expect(effectiveLimits(config, "bea", NEW).runsPerDay).toBe(5);
    const ledger: BotLedger = { ...EMPTY_BOT_LEDGER, identity: OLD, pause: { at: "2026-10-14T16:00:00.000Z", day: "2026-10-14", metric: "runs", count: 3, cap: 3, routines: [], enforcedAt: "2026-10-14T16:00:00.000Z", acknowledgedAt: null } };
    const options = { nowMs: at("2026-10-14T17:00:00Z"), timeZone: LA };
    expect(botLimitsStatus("ada", config, ledger, options, OLD)).toMatchObject({ override: { runsPerDay: 3 }, pause: { count: 3 } });
    expect(botLimitsStatus("ada", config, ledger, options, NEW)).toMatchObject({ limits: { runsPerDay: 48 }, override: null, pause: null });
  });

  it("are patched from the Bot's own entry, never another Bot's, and keyed to it", () => {
    const mine = patchBotLimits(config, "ada", { weightedTokensPerDay: 10_000 }, OLD);
    expect(mine.ok && mine.value.config.bots.ada).toEqual({ runsPerDay: 3, weightedTokensPerDay: 10_000, identity: OLD });
    const theirs = patchBotLimits(config, "ada", { weightedTokensPerDay: 10_000 }, NEW);
    expect(theirs.ok && theirs.value.config.bots.ada).toEqual({ weightedTokensPerDay: 10_000, identity: NEW });
    const cleared = patchBotLimits(config, "ada", { runsPerDay: null }, OLD);
    expect(cleared.ok && "ada" in cleared.value.config.bots).toBe(false);
  });

  it("from before identities are stamped with the Bot on the slug, or dropped when none has it", () => {
    const stamped = stampLimitsConfig(config, new Map([["ada", NEW], ["bea", NEW]]));
    expect(stamped.bots).toEqual({ ada: { runsPerDay: 3, identity: OLD }, bea: { runsPerDay: 5, identity: NEW } });
    expect(stampLimitsConfig(stamped, new Map([["bea", NEW]]))).toBe(stamped);
    // A Bot with no identity (no stored state) leaves its legacy entry as it is.
    const kept = parseLimitsConfig({ version: 1, bots: { bea: { runsPerDay: 5 } } });
    expect(stampLimitsConfig(kept, new Map([["bea", null]]))).toBe(kept);
  });
});

describe("what the owner sees", () => {
  const paused = recordPause(ledgerWith(48), { type: "pause", metric: "runs", count: 48, cap: 48, routineIds: ["task-1"] }, [{ id: "task-1", title: "Morning scan", updatedAt: "u" }], options);
  const status = botLimitsStatus("ada", EMPTY_LIMITS_CONFIG, paused, options);

  it("serves today's counts, the pause and the next reset", () => {
    expect(status).toMatchObject({ botId: "ada", limits: { runsPerDay: 48 }, override: null, today: { automaticRuns: 48 }, resetsAt: "2026-10-15T07:00:00.000Z", armedSince: { "task-1": "2026-10-14T16:00:30.000Z" } });
    expect(status.pause?.count).toBe(48);
    // Yesterday's pause is not today's.
    expect(botLimitsStatus("ada", EMPTY_LIMITS_CONFIG, paused, { nowMs: at("2026-10-15T08:00:00Z"), timeZone: LA }).pause).toBeNull();
  });

  it("offers Keep paused / Raise to 72 and resume", () => {
    expect(suggestedRaise({ metric: "runs", count: 48, cap: 48 })).toBe(72);
    expect(suggestedRaise({ metric: "runs", count: 80, cap: 48 })).toBe(104);
    expect(suggestedRaise({ metric: "runs", count: 48, cap: 48 }, 49)).toBe(73);
    expect(suggestedRaise({ metric: "tokens", count: 1_000, cap: 1_000 }, 1_200)).toBe(1_800);
    expect(limitCard(status, () => "12:00 AM")).toEqual({
      title: "Paused automatic work: 48 runs today",
      body: "Morning scan is paused until 12:00 AM, when the count starts again. Your own messages still go through.",
      keepLabel: "Keep paused",
      raiseLabel: "Raise to 72 and resume",
      raise: { runsPerDay: 72, resume: true },
    });
    expect(limitCard({ ...status, pause: { ...status.pause!, acknowledgedAt: "x" } }, () => "")).toBeNull();
    // Raised elsewhere above today's count: resuming is all it takes (never offer a lower cap).
    expect(limitCard({ ...status, limits: { runsPerDay: 100, weightedTokensPerDay: null } }, () => "12:00 AM")).toMatchObject({ raiseLabel: "Resume (the cap is 100 now)", raise: { resume: true } });
    expect(usageLine(status)).toBe("48 of 48 automatic runs today");
  });

  it("says the day's count only from 75% of a cap, or while the counting is off (simplify-v04 change 2)", () => {
    const at = (runs: number, tokens = 0, tokenCap: number | null = null) => ({ ...status, today: { ...status.today, automaticRuns: runs, weightedTokens: tokens }, limits: { runsPerDay: 48, weightedTokensPerDay: tokenCap } });
    const fine = { problem: false, running: true };
    expect(usageLineShown(at(0), fine)).toBe(false);
    expect(usageLineShown(at(35), fine)).toBe(false);
    expect(usageLineShown(at(36), fine)).toBe(true);
    expect(usageLineShown(at(48), fine)).toBe(true);
    expect(usageLineShown(at(1, 800, 1_000), fine)).toBe(true);
    expect(usageLineShown(at(1, 700, 1_000), fine)).toBe(false);
    expect(usageLineShown(at(0), { problem: true, running: true })).toBe(true);
    expect(usageLineShown(at(0), { problem: false, running: false })).toBe(true);
  });

  it("chips in the chat", () => {
    const [chip] = limitFeedEvents(paused.events);
    expect(chip).toMatchObject({ icon: "limit", text: "Paused automatic work:", strong: "48 runs today", detail: "Morning scan", tone: "warn" });
  });
});

const plan = (windows: PlanUsageView["accounts"][number]["windows"], authType = "subscription"): PlanUsageView => ({
  accounts: [
    {
      key: "instance:claude-bots",
      instanceId: "claude-bots",
      driver: "claudeAgent",
      displayName: null,
      plan: authType === "subscription" ? "Claude Max" : null,
      email: null,
      authType,
      sourceLabel: null,
      checkedAt: "2026-10-14T16:00:00.000Z",
      windows,
      unavailable: windows.length === 0 && authType === "bedrock" ? { reason: "unsupported", message: null } : null,
      externalUsage: null,
    },
  ],
  sourceErrors: [],
});

describe("the 80% plan-window warning", () => {
  const session = { id: "five_hour", kind: "session", label: "5-hour", usedPercent: 84, resetsAt: "2026-10-14T19:00:00.000Z", windowDurationMins: 300 };
  const weekly = { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 41, resetsAt: "2026-10-16T16:00:00.000Z", windowDurationMins: 10_080 };

  it("warns on the hottest window at 80% or more", () => {
    const notice = planNotice(plan([session, weekly]), { formatTime: () => "12:00 PM" });
    expect(notice).toMatchObject({ state: "warn", label: "Claude Max", text: "84% of this session's plan used" });
    expect(notice.detail).toBe("Resets 12:00 PM. At the limit, routines stop with a plan-limit notice, and so do your own messages.");
    expect(planWarningEvent(notice, "2026-10-14T16:00:00.000Z")).toMatchObject({ key: "plan:five_hour:2026-10-14T19:00:00.000Z", tone: "warn", strong: "84% of this session's plan used" });
  });

  it("stays quiet below 80% and says not reported without windows", () => {
    expect(planNotice(plan([{ ...session, usedPercent: 79 }, weekly])).state).toBe("ok");
    expect(planNotice(plan([], "bedrock"))).toMatchObject({ state: "not-reported", text: "Plan usage: not reported", detail: "Usage isn't reported for this account." });
    expect(planNotice(null)).toMatchObject({ state: "none", text: "Plan usage: not reported" });
    expect(planWarningEvent(planNotice(plan([weekly])), "x")).toBeNull();
  });
});
