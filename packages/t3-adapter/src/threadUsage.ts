/**
 * One thread's usage records from T3's projections, pure (contracts types and Schema only, no
 * client-runtime), so Node scripts use it too (the script client's `threadRecordUsage`):
 *
 *   toThreadUsage        a projection's runs and provider turns (the live window's, or the full
 *                        record's) as RunUsageView / TurnUsageView
 *   runsOfHistoryPage    the runs a history page's user messages name (pages carry no runs)
 *   usageOfThreadRecord  every run and turn of T3's full thread record (the
 *                        `/api/orchestration/threads/:id` JSON), decoding only those
 *   cappedBody           a body read up to MAX_BACKFILL_BYTES
 *
 * usage.ts re-exports all of them.
 */
import type { OrchestrationV2ThreadHistoryPage, OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { MessageId, ScheduledTaskId, ThreadId as ThreadIdBrand } from "@t3tools/contracts/baseSchemas";
import { OrchestrationV2ThreadProjection as ThreadProjectionSchema } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { describeError } from "./commands.ts";
import { turnTokens, turnTokensPartial } from "./routineRuns.ts";
import { scheduledTaskIdOfMessageId } from "./scheduledRuns.ts";
import { isoOrNull } from "./time.ts";
import type { RunUsageView, ThreadUsageView, TurnUsageView } from "./types.ts";

/** Why older history or the full record couldn't be read for usage (the row then says "at least"). */
export class UsageHistoryError extends Schema.TaggedError<UsageHistoryError>()("UsageHistoryError", { message: Schema.String }) {}

/** User-message intents that start a run (a steer joins the running one). */
const RUN_STARTS: ReadonlySet<string> = new Set(["turn_start", "queued_turn"]);

type UserMessageItem = Extract<OrchestrationV2ThreadProjection["turnItems"][number], { readonly type: "user_message" }>;

/** A run known only from the user message that started it (history pages carry no runs). */
function runOfMessage(item: Pick<UserMessageItem, "runId" | "startedAt" | "updatedAt" | "messageId" | "scheduledTaskId">): RunUsageView | null {
  if (item.runId === null) return null;
  return {
    id: item.runId,
    status: "unknown",
    requestedAt: isoOrNull(item.startedAt) ?? isoOrNull(item.updatedAt),
    startedAt: null,
    completedAt: null,
    scheduledTaskId: item.scheduledTaskId ?? scheduledTaskIdOfMessageId(item.messageId),
    model: null,
    turnsKnown: false,
  };
}

const isRunStart = (item: { readonly type: string; readonly inputIntent?: string }): item is UserMessageItem =>
  item.type === "user_message" && RUN_STARTS.has(item.inputIntent ?? "");

/**
 * One history page (chronological rows) → the runs its run-starting user messages name, and
 * the oldest message time on it (epoch ms, null when it has none).
 */
export function runsOfHistoryPage(page: Pick<OrchestrationV2ThreadHistoryPage, "items">): { readonly runs: ReadonlyArray<RunUsageView>; readonly oldestMs: number | null } {
  const runs: Array<RunUsageView> = [];
  let oldestMs: number | null = null;
  for (const row of page.items) {
    const item = row.item as { readonly type: string; readonly inputIntent?: string };
    if (!isRunStart(item)) continue;
    const run = runOfMessage(item);
    if (run === null) continue;
    runs.push(run);
    const at = run.requestedAt === null ? Number.NaN : Date.parse(run.requestedAt);
    if (Number.isFinite(at) && (oldestMs === null || at < oldestMs)) oldestMs = at;
  }
  return { runs, oldestMs };
}

type Projection = OrchestrationV2ThreadProjection;

/** What `toThreadUsage` reads of a projection (the full snapshot's backfill decodes only these). */
export interface UsageProjection {
  readonly thread: Pick<Projection["thread"], "id">;
  readonly runs: Projection["runs"];
  readonly attempts: Projection["attempts"];
  readonly providerTurns: Projection["providerTurns"];
  readonly messages: ReadonlyArray<Pick<Projection["messages"][number], "id" | "scheduledTaskId">>;
  readonly turnItems?: Projection["turnItems"];
}

/** A thread projection's runs and provider turns as plain usage records. */
export function toThreadUsage(
  projection: UsageProjection,
  history: { readonly cursor: string | null; readonly hasMore: boolean } = { cursor: null, hasMore: false },
): ThreadUsageView {
  const scheduledByMessage = new Map<string, string>();
  for (const message of projection.messages) {
    if (message.scheduledTaskId) scheduledByMessage.set(message.id, message.scheduledTaskId);
  }
  const runOfAttempt = new Map(projection.attempts.map((attempt) => [attempt.id, attempt.runId] as const));
  const runs = projection.runs.map(
    (run): RunUsageView => ({
      id: run.id,
      status: run.status,
      requestedAt: isoOrNull(run.requestedAt),
      startedAt: isoOrNull(run.startedAt),
      completedAt: isoOrNull(run.completedAt),
      scheduledTaskId: scheduledByMessage.get(run.userMessageId) ?? scheduledTaskIdOfMessageId(run.userMessageId),
      model: { instanceId: run.modelSelection.instanceId, model: run.modelSelection.model },
      turnsKnown: true,
    }),
  );
  // Older pages the chat loaded bring their user messages, not their runs.
  const known = new Set(runs.map((run) => run.id));
  for (const item of projection.turnItems ?? []) {
    if (!isRunStart(item) || item.runId === null || known.has(item.runId)) continue;
    const run = runOfMessage(item);
    if (run === null) continue;
    known.add(run.id);
    runs.push(run);
  }
  const turns = projection.providerTurns.map(
    (turn): TurnUsageView => ({
      id: turn.id,
      runId: turn.runAttemptId === null ? null : (runOfAttempt.get(turn.runAttemptId) ?? null),
      status: turn.status,
      startedAt: isoOrNull(turn.startedAt),
      completedAt: isoOrNull(turn.completedAt),
      usageStatus: turn.turnTokenUsage?.usageStatus ?? null,
      tokens: turnTokens(turn.turnTokenUsage, turn.tokenUsage),
      tokensPartial: turnTokensPartial(turn.turnTokenUsage, turn.tokenUsage),
      hasSubagents: turn.turnTokenUsage?.hasSubagents === true,
    }),
  );
  return { threadId: projection.thread.id, runs, turns, history };
}

/**
 * The part of T3's full thread snapshot usage needs: runs, attempts, provider turns and the
 * messages' routine ids, never the turn items (the transcript). Unknown keys are ignored.
 */
const UsageSnapshot = Schema.Struct({
  projection: Schema.Struct({
    thread: Schema.Struct({ id: ThreadIdBrand }),
    runs: ThreadProjectionSchema.fields.runs,
    attempts: ThreadProjectionSchema.fields.attempts,
    providerTurns: ThreadProjectionSchema.fields.providerTurns,
    messages: Schema.Array(Schema.Struct({ id: MessageId, scheduledTaskId: Schema.optional(ScheduledTaskId) })),
  }),
});
// The wire form (ISO dates, …): the same JSON codec the RPC and HTTP clients decode with.
const decodeUsageSnapshotText = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.toCodecJson(UsageSnapshot)));

/** Every run and provider turn (with tokens) of T3's full thread record: the `/api/orchestration/threads/:id` JSON. */
export const usageOfThreadRecord = (text: string) =>
  decodeUsageSnapshotText(text).pipe(
    Effect.map((snapshot) => {
      const usage = toThreadUsage(snapshot.projection);
      return { runs: usage.runs, turns: usage.turns };
    }),
    Effect.mapError((cause) => new UsageHistoryError({ message: `The server's record of this chat didn't decode: ${describeError(cause)}` })),
  );

/**
 * A thread's usage as the room host counts it (its budget): each run, and each turn's total tokens
 * (input of every kind plus output: `usage.ts` `totalTokens`), null for a turn T3 has no usage for.
 * The turns' tokens are UsageTokensView objects, never numbers (v0.5 QA P1: the seam kept only
 * numbers, so every real turn read as unreadable and counted at the estimate).
 */
export function seatUsageOf(usage: Pick<ThreadUsageView, "runs" | "turns">): { readonly runs: ReadonlyArray<{ readonly id: string }>; readonly turns: ReadonlyArray<{ readonly runId: string | null; readonly tokens: number | null; readonly partial: boolean }> } {
  return {
    runs: usage.runs.map((run) => ({ id: String(run.id) })),
    turns: usage.turns.map((turn) => ({
      runId: turn.runId === null ? null : String(turn.runId),
      tokens: turn.tokens === null ? null : turn.tokens.uncachedInput + turn.tokens.cachedInput + turn.tokens.cacheCreation + turn.tokens.output,
      // A lower bound (a stopped, failed or still-running turn: the last call's usage only): never the turn's total (round-4 review).
      partial: turn.tokensPartial,
    })),
  };
}

/** The largest full snapshot `backfillAtom` reads (decompressed JSON); past it, tokens cover the live window only. */
export const MAX_BACKFILL_BYTES = 8 * 1024 * 1024;

/**
 * Collects a body's chunks up to `maxBytes`: `push` says whether to keep reading (false once the
 * body is longer: the rest is never downloaded), `text` decodes what was kept, null when over.
 */
export function cappedBody(maxBytes: number) {
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  let over = false;
  return {
    push(chunk: Uint8Array): boolean {
      total += chunk.byteLength;
      if (total > maxBytes) over = true;
      else chunks.push(chunk);
      return !over;
    },
    text(): string | null {
      if (over) return null;
      const all = new Uint8Array(total);
      let at = 0;
      for (const chunk of chunks) {
        all.set(chunk, at);
        at += chunk.byteLength;
      }
      return new TextDecoder().decode(all);
    },
  };
}
