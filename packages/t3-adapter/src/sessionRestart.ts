/**
 * Whether a thread's provider session may be restarted now, so its next turn starts a new one.
 *
 * Claude (and Codex) load a Bot folder's CLAUDE.md / AGENTS.md, and every file CLAUDE.md imports
 * (SOUL.md, IDENTITY.md, USER.md, MEMORY.md), when a session starts, and T3 keeps a session alive
 * between turns (until 30 idle minutes or a server restart). A persona or memory edit therefore
 * reaches the Bot only once the session is replaced. T3's way to replace it is
 * `provider-session.detach` (client-runtime `stopThreadSession`): the provider process goes, the
 * thread stays, and the next turn opens a new session that resumes the native conversation and
 * reads the files again (QA real-Claude-1 RC-02).
 *
 * A detach during a run interrupts it (ProviderSessionManager.detach interrupts active turns, or
 * releases the whole process), and it would also end an approval that waits on the session and
 * any background work the agent left running. So a thread is restarted only when it is quiet:
 * no run preparing, starting, running or waiting, no queued run about to start (a held queue
 * waits for the owner, so it doesn't count), and no pending background task. Pure, so Node scripts
 * can use it.
 */
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import { BOTS_PROVIDER_INSTANCE_ID } from "./botsInstance.ts";
import type { SessionRestartOutcome } from "./types.ts";

export type { SessionRestartOutcome };

/**
 * Run statuses during which the session is in use. `waiting`: the turn ended and T3 is still
 * settling it (checkpoint capture); an approval or a question waits inside a running run.
 */
const BUSY_RUN_STATUSES: ReadonlySet<string> = new Set(["preparing", "starting", "running", "waiting"]);

export type SessionRestartPlan =
  /** Nothing is live: the next turn starts a new session anyway. */
  | { readonly kind: "none" }
  /** Busy now (why, in words); try again once it is quiet. */
  | { readonly kind: "busy"; readonly reason: "run" | "queued" | "background" }
  /** Detach these sessions now. */
  | { readonly kind: "detach"; readonly sessionIds: ReadonlyArray<string> };

export function sessionRestartPlan(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "providerSessions"> & Partial<Pick<OrchestrationV2ThreadProjection, "providerThreads">>,
): SessionRestartPlan {
  if (projection.runs.some((run) => BUSY_RUN_STATUSES.has(run.status))) return { kind: "busy", reason: "run" };
  // An unheld queued run with nothing active is about to start on the live session.
  if (projection.runs.some((run) => run.status === "queued" && run.queueHeld !== true)) return { kind: "busy", reason: "queued" };
  // A session T3 already stopped (30 idle minutes, an error) holds nothing: T3's own detaches skip them.
  const sessionIds = projection.providerSessions.filter((session) => session.status !== "stopped" && session.status !== "error").map((session) => session.id as string);
  if (sessionIds.length === 0) return { kind: "none" };
  const live = new Set(sessionIds);
  const background = (projection.providerThreads ?? []).some(
    (thread) => thread.providerSessionId !== null && live.has(thread.providerSessionId) && (thread.pendingBackgroundTasks ?? []).length > 0,
  );
  if (background) return { kind: "busy", reason: "background" };
  return { kind: "detach", sessionIds };
}

/**
 * What to do about a chat of a Claude Bot whose live session was told "Allow this session". This
 * version never sends that (policy.ts CLAUDE_SESSION_WIDE), but a page still open from before the
 * update sends it straight to the server, and Claude then goes on without asking until its process
 * ends. "none": no live session. "asks": none of the live ones was told so. "busy": one was, and
 * works. "detach": end these.
 *
 * Told so: a request answered `acceptForSession` since the session's record began (T3 keeps a
 * session's id across a restart and starts a new record), so a new process is never ended for what
 * an earlier one was told, and one that did not end is still found.
 */
export function sessionAllowsPlan(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "providerSessions" | "runtimeRequests"> & Partial<Pick<OrchestrationV2ThreadProjection, "providerThreads">>,
): SessionRestartPlan | { readonly kind: "asks" } {
  const live = projection.providerSessions.filter((session) => session.status !== "stopped" && session.status !== "error");
  if (live.length === 0) return { kind: "none" };
  const told = live.filter(
    (session) =>
      session.providerInstanceId === BOTS_PROVIDER_INSTANCE_ID &&
      projection.runtimeRequests.some(
        (request) =>
          request.decision === "acceptForSession" &&
          // Another session's card, when the server says whose it was; with no time on it, it counts.
          (request.responseCapability.type !== "live" || request.responseCapability.providerSessionId === session.id) &&
          (request.resolvedAt === null || DateTime.toEpochMillis(request.resolvedAt) >= DateTime.toEpochMillis(session.createdAt)),
      ),
  );
  return told.length === 0 ? { kind: "asks" } : sessionRestartPlan({ ...projection, providerSessions: told });
}

/** The detach reason for one of those. */
export const SESSION_ALLOWS_REASON = "OpenBots: a card was answered for the whole session; the next turn starts a new session that asks again.";

/** The detach reason T3 records (provider logs): why OpenBots restarted the session. */
export const SESSION_RESTART_REASON = "OpenBots: the Bot's instructions or memory changed; the next turn starts a new session that reads them.";
