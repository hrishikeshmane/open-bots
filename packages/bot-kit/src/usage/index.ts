/**
 * Plan meter logic over the adapter's usage views (`t3.usage.planAtom`):
 * which account and which quota window the account sheet's meter shows,
 * the day range for "last N days" summaries, and the Bots' share of T3's
 * usage summary (`botsUsage`). Pure.
 *
 * A per-Bot split cannot come from the summary: every Bot runs on the one
 * bots CLAUDE_CONFIG_DIR, so `sourcePath` only separates Bots from the
 * user's own sessions. It comes from the Bot's own threads instead
 * (`botWeekUsage` over the adapter's `usage.threadAtom`): runs and per-turn
 * tokens are real T3 records; the share of the plan window is an estimate
 * (FOUNDATION.md §12).
 */
import type {
  PlanAccountView,
  PlanUsageView,
  PlanWindowView,
  RunUsageView,
  ThreadRunHistoryView,
  ThreadUsageBackfillView,
  ThreadUsageView,
  TurnUsageView,
  UsageRange,
  UsageSummaryView,
  UsageTokensView,
} from "@open-bots/t3-adapter/types";

export interface PlanMeter {
  readonly account: PlanAccountView;
  /** The window the bar shows; null when the account reports none (see `note`). */
  readonly window: PlanWindowView | null;
  /** Every window, for a detailed view (session, weekly, …). */
  readonly windows: ReadonlyArray<PlanWindowView>;
  /** "Claude Max", else the instance's name, else the driver. */
  readonly label: string;
  /** Why there is no bar: Bedrock/API key logins never report windows; a failed probe may next time. */
  readonly note: string | null;
}

const KIND_PREFERENCE = ["weekly", "session", "monthly", "other"];

/** The weekly window when there is one (the mockup's "38% of this week"), else session, monthly, other. */
export function primaryWindow(windows: ReadonlyArray<PlanWindowView>): PlanWindowView | null {
  for (const kind of KIND_PREFERENCE) {
    const match = windows.find((window) => window.kind === kind);
    if (match) return match;
  }
  return windows[0] ?? null;
}

function unavailableNote(account: PlanAccountView): string | null {
  if (account.windows.length > 0) return null;
  // Bedrock bills by token, never a plan: "bedrock" for Claude, "amazonBedrock" for Codex (review R3).
  if (account.unavailable?.reason === "unsupported" || account.authType === "bedrock" || account.authType === "amazonBedrock" || account.authType === "apiKey") {
    // T3's words: the provider row above already names the login.
    return "Usage isn't reported for this account.";
  }
  if (account.unavailable?.reason === "probeFailed") return account.unavailable.message ?? "Plan usage could not be read this time.";
  return account.unavailable?.message ?? "No plan windows reported yet.";
}

const DRIVER_LABEL: Readonly<Record<string, string>> = { claudeAgent: "Claude", codex: "Codex", cursor: "Cursor", grok: "Grok" };

/**
 * The account the meter follows: the first of `preferInstanceIds` that reports windows (the bots
 * instance first), else any account with windows, else the first preferred account (to explain why
 * there is no bar), else the first account. Null when the server reports no plan usage at all.
 */
export function selectPlanMeter(
  plan: PlanUsageView | null,
  options: { readonly preferInstanceIds?: ReadonlyArray<string> } = {},
): PlanMeter | null {
  const accounts = plan?.accounts ?? [];
  if (accounts.length === 0) return null;
  const preferred = (options.preferInstanceIds ?? [])
    .map((id) => accounts.find((account) => account.instanceId === id))
    .filter((account): account is PlanAccountView => account !== undefined);
  const withWindows = (list: ReadonlyArray<PlanAccountView>) => list.find((account) => account.windows.length > 0);
  const account = withWindows(preferred) ?? withWindows(accounts) ?? preferred[0] ?? accounts[0]!;
  return {
    account,
    window: primaryWindow(account.windows),
    windows: account.windows,
    label: account.plan ?? account.displayName ?? DRIVER_LABEL[account.driver] ?? account.driver,
    note: unavailableNote(account),
  };
}

/** One instance's own meter (Settings › Models and usage, CP-08): its account, else null (T3 reports none for it). */
export function instancePlanMeter(plan: PlanUsageView | null, instanceId: string): PlanMeter | null {
  const own = plan?.accounts.filter((account) => account.instanceId === instanceId) ?? [];
  return plan === null || own.length === 0 ? null : selectPlanMeter({ ...plan, accounts: own });
}

const segments = (path: string) => path.split("/").filter(Boolean);

/**
 * `path` is `dir` or inside it. T3 reports transcript dirs by realpath, the launcher by the path it
 * was given (`/home/u/…` vs `/local/home/u/…` when /home is a symlink), so a plain prefix that
 * fails falls back to matching the dir's last two segments (`opne-bots-dev/claude-bots`).
 */
export function pathWithin(path: string, dir: string): boolean {
  const p = segments(path);
  const d = segments(dir);
  if (d.length === 0) return false;
  const startsAt = (offset: number, needle: ReadonlyArray<string>) => needle.every((part, index) => p[offset + index] === part);
  if (startsAt(0, d)) return true;
  const tail = d.slice(-2);
  if (tail.length < 2) return false;
  for (let offset = 0; offset + tail.length <= p.length; offset++) if (startsAt(offset, tail)) return true;
  return false;
}

export interface BotsUsage {
  /** Some bucket or source matched the bots config dir. */
  readonly matched: boolean;
  readonly tokens: number;
  readonly costUsd: number;
  /** Some matched bucket has a price (Codex models on Bedrock can have none: no cost to show then). */
  readonly priced: boolean;
  readonly sessions: number;
}

/**
 * The Bots' share of T3's usage summary: buckets and sources under the bots CLAUDE_CONFIG_DIR
 * (`botsDirs`: the launcher's `configDir` and T3's `homePath` for the instance). Every Bot shares
 * that dir, so this is all Bots together; the rest of the summary is the user's own sessions.
 */
export function botsUsage(summary: UsageSummaryView, botsDirs: ReadonlyArray<string | null | undefined>): BotsUsage {
  const dirs = botsDirs.filter((dir): dir is string => typeof dir === "string" && dir.trim() !== "");
  const within = (path: string | null) => path !== null && dirs.some((dir) => pathWithin(path, dir));
  const buckets = summary.buckets.filter((bucket) => within(bucket.sourcePath));
  const sources = summary.sources.filter((source) => within(source.homePath));
  return {
    matched: buckets.length > 0 || sources.length > 0,
    tokens: buckets.reduce((total, bucket) => total + bucket.tokens.uncachedInput + bucket.tokens.cachedInput + bucket.tokens.cacheCreation + bucket.tokens.output, 0),
    costUsd: buckets.reduce((total, bucket) => total + bucket.costUsd, 0),
    priced: buckets.some((bucket) => bucket.costSource !== "unpriced"),
    sessions: sources.reduce((total, source) => total + source.distinctSessions, 0),
  };
}

/**
 * The models that have completed a turn for Bots on this host, from T3's own records (no model
 * call): the models of usage-summary buckets under the bots config dir (`botsDirs`, as for
 * `botsUsage`) that wrote output. A model the host merely lists (a `modelOverrides` key) is no
 * proof it runs here (fresh-install QA FI-02); a failed turn writes no output (Claude records its
 * API error as a `<synthetic>` message, never billed). The pickers' plan wording and the
 * model-switch suggestion read it (prefs `modelCostHints`, `switchTargetModel`).
 *
 * These are T3's usage records, not the transcripts themselves: T3 keeps what it scanned in its
 * scan cache after a transcript is deleted (UsageService "retained" files), so a deleted Bot's
 * turns still count once T3 has read them. A Bot deleted before any summary scanned its
 * sessions leaves no record (RC3-07): then a model it ran reads "not tried here yet". T3's
 * thread projections are no better source: a Bot's threads go with it.
 */
export function provenModels(summary: UsageSummaryView, botsDirs: ReadonlyArray<string | null | undefined>): ReadonlySet<string> {
  const dirs = botsDirs.filter((dir): dir is string => typeof dir === "string" && dir.trim() !== "");
  const proven = new Set<string>();
  for (const bucket of summary.buckets) {
    if (bucket.records > 0 && bucket.tokens.output > 0 && bucket.sourcePath !== null && dirs.some((dir) => pathWithin(bucket.sourcePath!, dir)) && !/synthetic/i.test(bucket.model)) proven.add(bucket.model);
  }
  return proven;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** `YYYY-MM-DD` of an instant in a time zone (Intl, no Date arithmetic across DST). */
export function dayInTimeZone(epochMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(epochMs);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return `${get("year")}-${pad(get("month"))}-${pad(get("day"))}`;
}

// Days since 1970-01-01 for a proleptic Gregorian date and back (H. Hinnant's civil algorithms),
// so ranges are calendar arithmetic on the civil date, never on an instant across DST.
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
}

function civilFromDays(days: number): string {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  return `${yoe + era * 400 + (month <= 2 ? 1 : 0)}-${pad(month)}-${pad(day)}`;
}

/** The last `days` calendar days ending today in `timeZone` (inclusive), for `t3.usage.summaryAtom`. */
export function lastDaysRange(nowMs: number, timeZone: string, days = 7): UsageRange {
  const untilDay = dayInTimeZone(nowMs, timeZone);
  const [year, month, day] = untilDay.split("-").map(Number) as [number, number, number];
  return { sinceDay: civilFromDays(daysFromCivil(year, month, day) - (Math.max(1, days) - 1)), untilDay, timeZone };
}

// ---------------------------------------------------------------- per Bot (F3)

/** The span "Usage this week" counts. */
export interface UsageWeek {
  readonly startMs: number;
  readonly endMs: number;
  /** plan: the plan's own weekly window. rolling: the last 7 days (the login reports no weekly window). */
  readonly basis: "plan" | "rolling";
  /** "this week" / "the last 7 days". */
  readonly label: string;
}

const WEEK_MS = 7 * 86_400_000;

/**
 * The plan's weekly window when it reports one (start = reset − length, until the reset), else
 * the last 7 days (open-ended: `nowMs` may be rounded, a run this minute still counts).
 */
export function usageWeek(window: PlanWindowView | null, nowMs: number): UsageWeek {
  const resets = window?.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  const length = window?.windowDurationMins ? window.windowDurationMins * 60_000 : WEEK_MS;
  if (window && window.kind === "weekly" && Number.isFinite(resets)) {
    return { startMs: resets - length, endMs: resets, basis: "plan", label: "this week" };
  }
  return { startMs: nowMs - WEEK_MS, endMs: Number.POSITIVE_INFINITY, basis: "rolling", label: "the last 7 days" };
}

/**
 * Relative weights for a cost-like token mix, from Anthropic's list price ratios (input 1, cache
 * write 1.25, cache read 0.1, output 5). Only ratios matter: the same weights apply to the Bot and
 * to the whole host, so a Bot that mostly reads cache does not look as big as one that writes.
 */
export const TOKEN_WEIGHTS = Object.freeze({ uncachedInput: 1, cacheCreation: 1.25, cachedInput: 0.1, output: 5 });

export function weightedTokens(tokens: UsageTokensView): number {
  return (
    tokens.uncachedInput * TOKEN_WEIGHTS.uncachedInput +
    tokens.cacheCreation * TOKEN_WEIGHTS.cacheCreation +
    tokens.cachedInput * TOKEN_WEIGHTS.cachedInput +
    tokens.output * TOKEN_WEIGHTS.output
  );
}

/**
 * Tokens without cache reads: new input, cache writes and output. Cache reads re-send context
 * earlier calls already sent (Claude re-reads the whole conversation on every call, at about a
 * tenth of the input price), so they are most of a Bot's raw total and say little about its cost
 * (real-Claude QA RC-06: 95% of "802k tokens").
 */
export function freshTokens(tokens: Pick<UsageTokensView, "uncachedInput" | "cacheCreation" | "output">): number {
  return tokens.uncachedInput + tokens.cacheCreation + tokens.output;
}

/** Weighted tokens of one provider in T3's usage summary, from `sinceDay` on (whole days). */
export function summaryWeighted(summary: UsageSummaryView, options: { readonly provider: string; readonly sinceDay?: string }): number {
  return summary.buckets
    .filter((bucket) => bucket.provider === options.provider && (options.sinceDay === undefined || bucket.day >= options.sinceDay))
    .reduce((total, bucket) => total + weightedTokens(bucket.tokens), 0);
}

export interface BotWeekUsage {
  readonly week: UsageWeek;
  /**
   * Runs requested in the window (real: T3's records of the Bot's threads: the live window's runs
   * plus older ones paged from history). A queued message cancelled before it ran is no run.
   */
  readonly runs: number;
  /**
   * Every run of the window is counted: no thread has older history left unpaged (T3 sends a
   * bounded window; `usage.historyAtom` pages the rest). False: `runs` is a lower bound.
   */
  readonly runsComplete: boolean;
  /**
   * Counted runs whose tokens aren't known here: known only from history messages, and not in T3's
   * full thread record (`usage.backfillAtom`: not read, too large, or older than it). Tokens cover the rest.
   */
  readonly runsWithoutTokens: number;
  /** Of those, runs a routine started. */
  readonly routineRuns: number;
  /** Provider turns in the window, and how many have token usage. */
  readonly turns: number;
  readonly reportedTurns: number;
  /**
   * Of the reported turns, those whose tokens are a lower bound: stopped, failed or still running
   * (Claude reports a turn's total only at its end; T3 kept its last API call's usage), or a total
   * the provider marked partial.
   */
  readonly partialTurns: number;
  /** Of those, the turns with no total at all: stopped, failed or running, counted by their last call. */
  readonly lastCallTurns: number;
  /** Reported turns that ran subagents (their tokens are not counted). */
  readonly subagentTurns: number;
  /** Tokens of the reported turns, main agent only (real). `total` includes cache reads. */
  readonly tokens: UsageTokensView & { readonly total: number };
  /** `tokens` without cache reads (`freshTokens`): what the row shows. */
  readonly freshTokens: number;
  readonly weighted: number;
  /** The plan window's used percent (real, T3's plan probe), when there is a plan window. */
  readonly planUsedPercent: number | null;
  /**
   * ESTIMATE of this Bot's share of the plan window (percent points of the plan): the plan's used
   * percent × this Bot's weighted tokens / all weighted tokens of that provider on the host (T3's
   * transcript scan). Null when there is no plan window or nothing to compare.
   */
  readonly sharePercent: number | null;
  /** This Bot's part of what the plan used so far (0-1), for the small meter; null with no share. */
  readonly ofUsed: number | null;
}

const ZERO_TOKENS: UsageTokensView = Object.freeze({ uncachedInput: 0, cachedInput: 0, cacheCreation: 0, output: 0, reasoning: 0 });

const withinWeek = (iso: string | null, week: UsageWeek) => {
  const at = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(at) && at >= week.startMs && at <= week.endMs;
};

/** A run that never ran: a queued message cancelled before its turn (T3's history drops these too). */
const neverRan = (run: RunUsageView) => (run.status === "cancelled" || run.status === "rolled_back") && run.startedAt === null;

/**
 * Whether `history` covers everything before `thread`'s window back to the week's start: paged to
 * its `since` (or the thread's start), and that `since` is no later than the week's start.
 */
export function historyCovers(thread: Pick<ThreadUsageView, "history">, history: Pick<ThreadRunHistoryView, "complete" | "since"> | null, week: Pick<UsageWeek, "startMs">): boolean {
  if (!thread.history.hasMore) return true;
  return history !== null && history.complete && Date.parse(history.since) <= week.startMs;
}

/** Sums a Bot's thread records over the week and estimates its plan share. */
export function botWeekUsage(
  threads: ReadonlyArray<ThreadUsageView | null>,
  options: {
    readonly week: UsageWeek;
    /** The plan window the meter shows (weekly when there is one). */
    readonly plan: PlanWindowView | null;
    /** All weighted tokens of the Bot's provider on the host over the same days (`summaryWeighted`), when known. */
    readonly hostWeighted?: number | null;
    /** Each thread's older runs (`usage.historyAtom`), by thread id; missing or null: not paged (yet). */
    readonly history?: ReadonlyMap<string, ThreadRunHistoryView | null>;
    /**
     * Each thread's every run and turn with tokens (`usage.backfillAtom`, T3's full record), by
     * thread id; missing or null: not read (or too large), tokens then cover the live window.
     */
    readonly backfill?: ReadonlyMap<string, ThreadUsageBackfillView | null>;
  },
): BotWeekUsage {
  let runs = 0;
  let routineRuns = 0;
  let runsWithoutTokens = 0;
  let runsComplete = true;
  let turns = 0;
  let reportedTurns = 0;
  let partialTurns = 0;
  let lastCallTurns = 0;
  let subagentTurns = 0;
  const sum: { -readonly [K in keyof UsageTokensView]: number } = { ...ZERO_TOKENS };
  for (const thread of threads) {
    if (thread === null) continue;
    const history = options.history?.get(thread.threadId) ?? null;
    const backfill = options.backfill?.get(thread.threadId) ?? null;
    // T3's full record has every run up to when it was read; anything newer is in the live window.
    if (backfill === null && !historyCovers(thread, history, options.week)) runsComplete = false;
    // The live window's records first (the freshest), then the full record's (they carry tokens
    // too), then older runs paged from history (no tokens).
    // A run known with its turns beats one known only from a message (the chat's paged-in older
    // messages put those in the window's list too).
    const byId = new Map<string, RunUsageView>();
    const put = (run: RunUsageView) => {
      const known = byId.get(run.id);
      if (known === undefined || (!known.turnsKnown && run.turnsKnown)) byId.set(run.id, run);
    };
    for (const run of thread.runs) put(run);
    for (const run of backfill?.runs ?? []) put(run);
    for (const run of history?.runs ?? []) put(run);
    for (const run of byId.values()) {
      if (neverRan(run) || !withinWeek(run.requestedAt ?? run.startedAt, options.week)) continue;
      runs += 1;
      if (run.scheduledTaskId) routineRuns += 1;
      if (!run.turnsKnown) runsWithoutTokens += 1;
    }
    const turnsById = new Map<string, TurnUsageView>();
    for (const turn of thread.turns) if (!turnsById.has(turn.id)) turnsById.set(turn.id, turn);
    for (const turn of backfill?.turns ?? []) if (!turnsById.has(turn.id)) turnsById.set(turn.id, turn);
    // Every turn of the week, stopped and failed ones included (RC-06), each once.
    for (const turn of turnsById.values()) {
      if (!withinWeek(turn.completedAt ?? turn.startedAt, options.week)) continue;
      turns += 1;
      if (turn.tokens === null) continue;
      reportedTurns += 1;
      if (turn.tokensPartial === true) {
        partialTurns += 1;
        if (turn.usageStatus !== "partial") lastCallTurns += 1;
      }
      if (turn.hasSubagents) subagentTurns += 1;
      for (const key of Object.keys(sum) as Array<keyof UsageTokensView>) sum[key] += turn.tokens[key];
    }
  }
  const weighted = weightedTokens(sum);
  const planUsedPercent = options.plan ? options.plan.usedPercent : null;
  const host = options.hostWeighted ?? null;
  // The scan and the turn records count differently: never let this Bot exceed the whole.
  const ofUsed = planUsedPercent !== null && host !== null && host > 0 && weighted > 0 ? Math.min(1, weighted / Math.max(host, weighted)) : null;
  return {
    week: options.week,
    runs,
    runsComplete,
    runsWithoutTokens,
    routineRuns,
    turns,
    reportedTurns,
    partialTurns,
    lastCallTurns,
    subagentTurns,
    tokens: { ...sum, total: sum.uncachedInput + sum.cachedInput + sum.cacheCreation + sum.output },
    freshTokens: freshTokens(sum),
    weighted,
    planUsedPercent,
    sharePercent: ofUsed === null || planUsedPercent === null ? null : planUsedPercent * ofUsed,
    ofUsed,
  };
}

/** "61 replies", "1 reply"; "at least 12 replies" while older history isn't paged (QA-002). A run is a reply to a person ("run" is a routine's word, PLAN copy decision). */
export function runsPhrase(usage: Pick<BotWeekUsage, "runs" | "runsComplete">): string {
  const count = usage.runs === 1 ? "1 reply" : `${usage.runs} replies`;
  return usage.runsComplete ? count : `at least ${count}`;
}

/**
 * The tokens (and the share) are lower bounds: some counted runs have no tokens here (older ones
 * known only from history pages), some turns count only their last API call (stopped, failed,
 * running), or some turns reported nothing. Never for a provider that reports no tokens at all.
 */
export function tokensPartial(usage: Pick<BotWeekUsage, "runsWithoutTokens" | "reportedTurns"> & Partial<Pick<BotWeekUsage, "partialTurns" | "turns">>): boolean {
  if (usage.reportedTurns === 0) return false;
  return usage.runsWithoutTokens > 0 || (usage.partialTurns ?? 0) > 0 || (usage.turns ?? usage.reportedTurns) > usage.reportedTurns;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Why the tokens are a lower bound, one short line per reason (the breakdown's notes); empty when
 * they are T3's full count. `olderRuns` explains runs without tokens (bot-web: the full record was
 * too large, failed, or isn't read yet).
 */
export function tokenCoverageNotes(
  usage: Pick<BotWeekUsage, "runs" | "runsWithoutTokens" | "reportedTurns" | "partialTurns" | "turns"> & Partial<Pick<BotWeekUsage, "lastCallTurns">>,
  olderRuns = "the server keeps tokens per reply only for its newest replies here",
): ReadonlyArray<string> {
  if (usage.reportedTurns === 0) return [];
  const notes: Array<string> = [];
  const lastCall = usage.lastCallTurns ?? usage.partialTurns;
  if (lastCall > 0) {
    notes.push(lastCall === 1 ? "1 stopped or unfinished reply counts only its last call" : `${lastCall} stopped or unfinished replies count only their last call`);
  }
  const partialTotals = usage.partialTurns - lastCall;
  if (partialTotals > 0) {
    notes.push(partialTotals === 1 ? "1 reply has only part of its total, as the provider reported it" : `${partialTotals} replies have only part of their total, as the provider reported it`);
  }
  const silent = usage.turns - usage.reportedTurns;
  if (silent > 0) notes.push(`${count(silent, "reply", "replies")} reported no tokens`);
  if (usage.runsWithoutTokens > 0) notes.push(`${count(usage.runsWithoutTokens, "older reply", "older replies")} not in the tokens: ${olderRuns}`);
  return notes;
}

// The weekly forecast (settings-plus §1.9).
export * from "./forecast.ts";
