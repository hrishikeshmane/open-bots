/**
 * Turn tokens and routine runs from a thread projection, without client-runtime imports (Node
 * scripts and the launcher's limits worker use them through the script client). usage.ts
 * re-exports `turnTokens`.
 */
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import { firedAtOfMessageId, scheduledTaskIdOfMessageId, scheduledTriggerOfMessageId } from "./scheduledRuns.ts";
import { TERMINAL_RUN_STATUSES } from "./threadView.ts";
import { isoOrNull } from "./time.ts";
import type { RoutineRunView, UsageTokensView } from "./types.ts";

type ProviderTurn = OrchestrationV2ThreadProjection["providerTurns"][number];
type TurnTokenUsage = NonNullable<ProviderTurn["turnTokenUsage"]>;
type LiveTokenUsage = NonNullable<ProviderTurn["tokenUsage"]>;

/** The provider's own total for the turn (complete, or partial with every count it has), else null. */
function reportedTokens(usage: TurnTokenUsage | undefined): UsageTokensView | null {
  if (usage === undefined || usage.usageStatus === "unavailable") return null;
  if (usage.inputTokens === undefined && usage.outputTokens === undefined) return null;
  const cachedInput = usage.cachedInputTokens ?? 0;
  const cacheCreation = usage.cacheCreationTokens ?? 0;
  return {
    uncachedInput: Math.max(0, (usage.inputTokens ?? 0) - cachedInput - cacheCreation),
    cachedInput,
    cacheCreation,
    output: usage.outputTokens ?? 0,
    reasoning: usage.reasoningTokens ?? 0,
  };
}

/**
 * The last API call's usage T3 kept while the turn ran (`tokenUsage`: Claude's per-message
 * report). One call of the turn, so a lower bound of the turn's total. Its input includes cache
 * reads and writes but names only the reads (T3's `claudeProviderTurnTokenUsage` sums uncached
 * input, writes and reads), so the rest is split by the one hint it keeps: `promptCacheTtlMs`, set
 * only when the call wrote cache. Claude Code marks nearly the whole prompt for caching, so a call
 * that wrote cache has only a few uncached tokens (real-Claude QA round 2: 84 uncached input
 * against 91k cache writes over 42 calls), and the rest is cache writes; one that wrote none has
 * only uncached input (RC2-05: two stopped turns' 1.2k writes read as "Input").
 */
function liveTokens(live: LiveTokenUsage | undefined): UsageTokensView | null {
  if (live === undefined || (live.inputTokens === undefined && live.outputTokens === undefined)) return null;
  const cachedInput = live.cachedInputTokens ?? 0;
  const rest = Math.max(0, (live.inputTokens ?? 0) - cachedInput);
  const wroteCache = live.promptCacheTtlMs !== undefined;
  return {
    uncachedInput: wroteCache ? 0 : rest,
    cachedInput,
    cacheCreation: wroteCache ? rest : 0,
    output: live.outputTokens ?? 0,
    reasoning: live.reasoningOutputTokens ?? 0,
  };
}

/**
 * A turn's tokens in our kinds. T3's `inputTokens` includes cache reads and writes and
 * `outputTokens` includes reasoning. The provider's total (`turnTokenUsage`) when it reported one;
 * else, for a turn that was stopped, failed or is still running (Claude reports its total only at
 * the end: real-Claude QA RC-06), the last call's usage T3 kept (`live`, a lower bound, see
 * `turnTokensPartial`); null when there is neither.
 */
export function turnTokens(usage: TurnTokenUsage | undefined, live?: LiveTokenUsage): UsageTokensView | null {
  return reportedTokens(usage) ?? liveTokens(live);
}

/** `turnTokens` is a lower bound: the provider's total is marked partial, or only the last call's usage is known. */
export function turnTokensPartial(usage: TurnTokenUsage | undefined, live?: LiveTokenUsage): boolean {
  if (reportedTokens(usage) !== null) return usage?.usageStatus !== "complete";
  return liveTokens(live) !== null;
}

/** The routine runs in a projection's window (runs a routine's message started), with their turns' tokens. */
export function toRoutineRuns(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "attempts" | "providerTurns" | "messages">,
): ReadonlyArray<RoutineRunView> {
  const scheduledByMessage = new Map<string, string>();
  for (const message of projection.messages) {
    if (message.scheduledTaskId) scheduledByMessage.set(message.id, message.scheduledTaskId);
  }
  const runOfAttempt = new Map(projection.attempts.map((attempt) => [attempt.id, attempt.runId] as const));
  const turnsByRun = new Map<string, Array<{ readonly tokens: UsageTokensView | null }>>();
  for (const turn of projection.providerTurns) {
    const runId = turn.runAttemptId === null ? null : (runOfAttempt.get(turn.runAttemptId) ?? null);
    if (runId === null) continue;
    const list = turnsByRun.get(runId) ?? [];
    list.push({ tokens: turnTokens(turn.turnTokenUsage, turn.tokenUsage) });
    turnsByRun.set(runId, list);
  }
  const runs: Array<RoutineRunView> = [];
  for (const run of projection.runs) {
    const routineId = scheduledByMessage.get(run.userMessageId) ?? scheduledTaskIdOfMessageId(run.userMessageId);
    if (!routineId) continue;
    const fired = firedAtOfMessageId(run.userMessageId);
    runs.push({
      runId: run.id,
      routineId,
      trigger: scheduledTriggerOfMessageId(run.userMessageId) ?? "unknown",
      firedAt: fired === null ? isoOrNull(run.requestedAt) : DateTime.formatIso(DateTime.makeUnsafe(fired)),
      status: run.status,
      settled: TERMINAL_RUN_STATUSES.has(run.status),
      turns: turnsByRun.get(run.id) ?? [],
    });
  }
  return runs;
}
