/**
 * A Codex turn the pinned T3 never hears end. Codex 0.165 (openai/codex #56445) ends a turn on a
 * model the account can't use with `codexErrorInfo: "modelNotFound"`, a value the Codex schema in
 * T3's `effect-codex-app-server` doesn't list. Its client decodes each notification against that
 * schema and drops one that fails (client.ts `Effect.ignore`), so both the `error` and the
 * `turn/completed` notification are lost and the run reads "Working" for good.
 *
 * Codex still writes the turn's end to its rollout. The launcher reads it there for a codex-bots run
 * that is still running (control/codexTurnFailures.mjs) and stops the run with
 * `codexTurnFailureReason`; T3 keeps that reason as the run's interrupt request. The chat view reads
 * it back (`withCodexTurnFailures`): a failed run with T3's own error item, the state T3 records for
 * the same refusal on Codex 0.164, so the chat shows the model card. Remove once T3's schema knows the
 * value (FOUNDATION "Upstream asks").
 *
 * The same way for a chat whose agent can't start: the server starts such a turn again by itself, for
 * ever (control/startLoops.mjs). The launcher stops that with `startFailureReason`, which carries what
 * the turns before it failed on, so the chat ends on that failure and not on a stop nobody made.
 */
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";

import { GATE_STOP_CODE } from "./gateStop.ts";
import type { ThreadChatView } from "./types.ts";

type Projection = OrchestrationV2ThreadProjection;
type Run = Projection["runs"][number];
type TurnItem = Projection["turnItems"][number];

/** Codex's rollout spelling (`codex_error_info`) → its app-server one, for the codes read back. */
export const CODEX_TURN_FAILURE_CODES: Readonly<Record<string, string>> = Object.freeze({ model_not_found: "modelNotFound" });

/** The most of Codex's message a reason carries. */
export const CODEX_TURN_FAILURE_MESSAGE_CHARS = 2000;

const REASON = /^Codex ended this turn \((\w+)\): ([\s\S]+)$/;

export interface CodexTurnFailure {
  /** The app-server code (`modelNotFound`). */
  readonly code: string;
  readonly message: string;
}

/** The stop reason that carries `failure` (a code `CODEX_TURN_FAILURE_CODES` names). */
export function codexTurnFailureReason(failure: CodexTurnFailure): string {
  const message = failure.message.trim().slice(0, CODEX_TURN_FAILURE_MESSAGE_CHARS);
  return `Codex ended this turn (${failure.code}): ${message === "" ? "no message" : message}`;
}

/** The failure a stop reason carries, or null for any other reason (a person's Stop, T3's own). */
export function parseCodexTurnFailureReason(reason: string | null | undefined): CodexTurnFailure | null {
  const match = typeof reason === "string" ? REASON.exec(reason) : null;
  if (match === null || !Object.values(CODEX_TURN_FAILURE_CODES).includes(match[1]!)) return null;
  return { code: match[1]!, message: match[2]! };
}

const START_REASON = /^The agent did not start: ([\s\S]+)$/;
/** The code of the error item a `startFailureReason` is read back as. */
export const START_FAILURE_CODE = "agent_not_started";

/** The stop reason for a turn the server keeps starting: `message` is what the turns before it failed on. */
export const startFailureReason = (message: string): string => `The agent did not start: ${message.trim().slice(0, CODEX_TURN_FAILURE_MESSAGE_CHARS)}`;

/** The failure any of the launcher's own stops carries, or null. A turn that didn't start may once the cause is fixed: `retryable` isn't known. */
function parseLauncherStop(reason: string | null | undefined): (CodexTurnFailure & { readonly retryable: boolean | null }) | null {
  const codex = parseCodexTurnFailureReason(reason);
  if (codex !== null) return { ...codex, retryable: false };
  const start = typeof reason === "string" ? START_REASON.exec(reason) : null;
  return start === null ? null : { code: START_FAILURE_CODE, message: start[1]!, retryable: null };
}

/** Codex's own ids for a run's turns (each provider turn's native ref), oldest first. */
export function runNativeTurnIds(projection: Pick<Projection, "attempts" | "providerTurns">, runId: string): ReadonlyArray<string> {
  const attempts = new Set(projection.attempts.flatMap((attempt) => (attempt.runId === runId ? [attempt.id as string] : [])));
  const ids: Array<string> = [];
  for (const turn of projection.providerTurns) {
    const nativeId = turn.nativeTurnRef?.nativeId;
    if (turn.runAttemptId === null || !attempts.has(turn.runAttemptId) || typeof nativeId !== "string" || ids.includes(nativeId)) continue;
    ids.push(nativeId);
  }
  return ids;
}

/** The run's interrupt request read as an error item: the same item, T3's error shape. */
function errorItemOf(item: Extract<TurnItem, { type: "run_interrupt_request" }>, failure: NonNullable<ReturnType<typeof parseLauncherStop>>): TurnItem {
  const { message: _reason, ...base } = item;
  return {
    ...base,
    type: "error",
    status: "failed",
    title: "Provider error",
    failure: { class: "provider_error", message: failure.message, code: failure.code, retryable: failure.retryable },
  } as TurnItem;
}

type Rewritten = Pick<Projection, "runs" | "turnItems" | "visibleTurnItems">;

/**
 * `withCodexTurnFailures` with memory: the same projection back while none of its runs is such a
 * stop, and the same rewritten runs, items and rows while T3's are unchanged (the chat view's row
 * cache keys on row identity).
 */
export function createCodexTurnFailureOverlay(): (projection: Projection) => Projection {
  const caches: Caches = { runs: new WeakMap(), items: new WeakMap(), rows: new WeakMap() };
  let last: { readonly input: Rewritten; readonly out: Rewritten | null } | null = null;
  return (projection) => {
    if (last === null || last.input.runs !== projection.runs || last.input.turnItems !== projection.turnItems || last.input.visibleTurnItems !== projection.visibleTurnItems) {
      last = { input: { runs: projection.runs, turnItems: projection.turnItems, visibleTurnItems: projection.visibleTurnItems }, out: overlay(projection, caches) };
    }
    return last.out === null ? projection : { ...projection, ...last.out };
  };
}

type Row = Projection["visibleTurnItems"][number];
interface Caches {
  readonly runs: WeakMap<Run, Run>;
  readonly items: WeakMap<TurnItem, TurnItem>;
  readonly rows: WeakMap<Row, Row>;
}

function once<K extends object>(cache: WeakMap<K, K>, key: K, make: () => K): K {
  let value = cache.get(key);
  if (value === undefined) {
    value = make();
    cache.set(key, value);
  }
  return value;
}

function overlay(projection: Rewritten, caches: Caches): Rewritten | null {
  const failed = new Set<string>();
  for (const item of [...projection.turnItems, ...projection.visibleTurnItems.map((row) => row.item)]) {
    if (item.type === "run_interrupt_request" && item.runId !== null && parseLauncherStop(item.message) !== null) failed.add(item.runId);
  }
  // Only a run T3 settled as interrupted: one still stopping stays as T3 has it until it is.
  const settled = new Set(projection.runs.flatMap((run) => (run.status === "interrupted" && failed.has(run.id) ? [run.id as string] : [])));
  if (settled.size === 0) return null;
  /** The item as the failed run shows it: null to leave it out. */
  const rewrite = (item: TurnItem): TurnItem | null => {
    if (item.runId === null || !settled.has(item.runId)) return item;
    // T3's "Stopped" for the stop the launcher made: the run failed, nobody stopped it.
    if (item.type === "run_interrupt_result") return null;
    if (item.type !== "run_interrupt_request") return item;
    const failure = parseLauncherStop(item.message);
    return failure === null ? item : once(caches.items, item, () => errorItemOf(item, failure));
  };
  return {
    runs: projection.runs.map((run) => (settled.has(run.id) ? once(caches.runs, run, () => ({ ...run, status: "failed" }) as Run) : run)),
    turnItems: projection.turnItems.flatMap((item) => rewrite(item) ?? []),
    visibleTurnItems: projection.visibleTurnItems.flatMap((row): ReadonlyArray<Row> => {
      const item = rewrite(row.item);
      if (item === null) return [];
      return [item === row.item ? row : once(caches.rows, row, () => ({ ...row, item }))];
    }),
  };
}

/**
 * A run that failed though the shell row says otherwise, with what it failed on: one the launcher
 * stopped for a Codex failure or a start that kept failing (the row: `interrupted`), or one the Bots' gate stopped (gateStop.ts; `completed`).
 */
export interface RunFailure {
  readonly runId: string;
  readonly message: string;
  /** Set when the row should carry it (the gate's: its line is its own). */
  readonly code?: string;
}

/**
 * The thread's latest run (by ordinal), when it is such a stop: what the shell can't say (its row
 * has the status `interrupted` and the provider session's error, never the stop's reason).
 */
export function latestRunCodexFailure(projection: Pick<Projection, "runs" | "turnItems">): RunFailure | null {
  const latest = projection.runs.filter((run) => run.status !== "queued").reduce<Run | null>((best, run) => (best === null || run.ordinal > best.ordinal ? run : best), null);
  if (latest === null || latest.status !== "interrupted") return null;
  for (const item of projection.turnItems) {
    if (item.type !== "run_interrupt_request" || item.runId !== latest.id) continue;
    const failure = parseLauncherStop(item.message);
    if (failure !== null) return { runId: latest.id, message: failure.message };
  }
  return null;
}

/** The same from a chat view (the overlay made the run failed, with the error item it reads back). */
export function runFailureOfChat(chat: Pick<ThreadChatView, "runs" | "items">): RunFailure | null {
  const latest = chat.runs.filter((run) => run.status !== "queued").reduce<ThreadChatView["runs"][number] | null>((best, run) => (best === null || run.ordinal > best.ordinal ? run : best), null);
  if (latest === null || latest.status !== "failed") return null;
  const codes = [...Object.values(CODEX_TURN_FAILURE_CODES), START_FAILURE_CODE, GATE_STOP_CODE];
  const item = chat.items.findLast((candidate) => candidate.kind === "error" && candidate.runId === latest.id);
  if (item?.kind !== "error" || item.code === null || !codes.includes(item.code)) return null;
  return { runId: latest.id, message: item.message, ...(item.code === GATE_STOP_CODE ? { code: item.code } : {}) };
}

/**
 * A shell row (or anything shaped like one) as the failure says: its latest run failed with that
 * message as the error, the roster's "Model not available" and the digest's failed run. Unchanged
 * unless the row's latest run is that run, and over.
 */
export function withRunFailure<T extends { readonly status: string; readonly latestRunId?: string | null; readonly lastError: string | null }>(summary: T, failure: RunFailure | null | undefined): T {
  if (failure == null || (summary.status !== "interrupted" && summary.status !== "completed") || summary.latestRunId !== failure.runId) return summary;
  return { ...summary, status: "failed", lastError: failure.message, ...(failure.code === undefined ? {} : { lastErrorCode: failure.code }) };
}

/** One-shot `createCodexTurnFailureOverlay` (no memory), for scripts and tests. */
export function withCodexTurnFailures(projection: Projection): Projection {
  return createCodexTurnFailureOverlay()(projection);
}
