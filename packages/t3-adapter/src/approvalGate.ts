/**
 * The approval gate every answer goes through, the app's (thread.ts) and every script's
 * (script.ts `respond`: the launcher's rules answerer, `openbots answer`) alike, so no caller
 * can skip it: the shared check (`checkApprovalDecision`), then for a codex-bots card the
 * launcher's verdict on what accepting it would run (`checkCodexApproval`, codexBots.ts;
 * docs/hld/codex-bots.md §6.2). Pure: no client-runtime module (scripts run it under Node).
 */
import * as Effect from "effect/Effect";

import { linkApprovalTool, sessionAllowRefusal } from "./policy.ts";
import { CODEX_BOTS_INSTANCE_ID, CODEX_NO_VIEW, codexDecisionRefusal, type CodexApprovalCheck, type CodexApprovalCheckResult } from "./codexBots.ts";
import type { ApprovalDecision, ThreadChatView } from "./types.ts";

/** What the gate reads of an answer (thread.ts `ApprovalResponseInput`, a script's respond). */
export interface GateInput {
  readonly requestId: string;
  readonly decision: ApprovalDecision;
  readonly connector?: boolean;
  readonly attended?: boolean;
}

/** Decisions the UI may send. `acceptAlways` is absent on purpose (Claude reads it as deny). */
export const SENDABLE_DECISIONS: ReadonlySet<string> = new Set<ApprovalDecision>(["accept", "acceptForSession", "decline", "cancel"]);

/**
 * Why a decision may not be sent, or null. "Allow this session" goes through the shared policy
 * (`policy.ts` sessionAllowRefusal) against the thread's own state: only a native-linked call
 * known not to be a connector that says what it runs passes; an unknown request, a guess, an MCP
 * or dynamic tool, or a placeholder command all refuse (fail closed). Exported for tests.
 */
export function checkApprovalDecision(
  input: GateInput,
  chat: Pick<ThreadChatView, "items" | "pending" | "model"> | null,
): string | null {
  if (!SENDABLE_DECISIONS.has(input.decision)) return `"${input.decision}" is not an approval the app sends`;
  if (input.decision !== "acceptForSession") return null;
  if (input.attended !== true) return "Asked during a handoff: this card is answered one at a time";
  const pending = chat?.pending.approvals.find((approval) => approval.requestId === input.requestId) ?? null;
  if (chat === null || pending === null) return "Only a recognized tool call can be allowed for the session";
  if (input.connector === true) return "Connector tools are approved one call at a time";
  const approvalItem = chat.items.find((item) => item.kind === "approval" && item.requestId === input.requestId) ?? null;
  const link = linkApprovalTool(pending, chat.items, approvalItem);
  return sessionAllowRefusal({ instanceId: chat.model.instanceId, requestKind: pending.requestKind, link, prompt: pending.prompt });
}

/**
 * The launcher's verdict for a codex-bots call, asked again for a moment while the call is not
 * in the rollout yet (Codex writes it before it asks, so this is a guard, not the usual path).
 */
async function checkWithRetry(check: CodexApprovalCheck, callId: string, kind: "command" | "file-change", folder: string, prepare = false): Promise<CodexApprovalCheckResult> {
  let last: CodexApprovalCheckResult = { verdict: "unknown", reason: "the launcher did not answer" };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      last = await check({ callId, kind, folder, ...(prepare ? { prepare: true } : {}) });
    } catch (error) {
      last = { verdict: "unknown", reason: error instanceof Error ? error.message : "the launcher did not answer" };
    }
    if (last.verdict !== "unknown" || !/no such call/.test(last.reason)) return last;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return last;
}

/**
 * The codex-bots gate (codexBots.ts), after the shared check: a Codex Bot's command is accepted
 * only when the launcher says it runs in the sandbox, a file change only when its files stay out
 * of the persona, nothing else at all; a second request for one call, and a second accept of one
 * request, are refused. `accepted` collects what passed. Exported for tests.
 */
export async function checkCodexApproval(
  input: GateInput,
  chat: Pick<ThreadChatView, "items" | "pending" | "requests" | "model"> | null,
  check: CodexApprovalCheck | undefined,
  accepted: Set<string>,
  /** The thread's Bot folder (its project's workspace root); null when unknown (fail closed). */
  folder: string | null,
): Promise<string | null> {
  const shared = checkApprovalDecision(input, chat);
  if (shared !== null) return shared;
  if (input.decision === "decline" || input.decision === "cancel") return null;
  // Fail closed: without the view that produced the requestId nothing says which instance (or
  // call) it is, so the codex gate couldn't run (Fable round 2, change 3).
  if (chat === null) return CODEX_NO_VIEW;
  if (chat.model.instanceId !== CODEX_BOTS_INSTANCE_ID) return null;
  const pending = chat.pending.approvals.find((approval) => approval.requestId === input.requestId) ?? null;
  if (pending === null) return "This request is not waiting for an answer";
  const kind = pending.requestKind;
  const repeated = pending.nativeId !== null && chat.requests.some((request) => request.nativeId === pending.nativeId && request.id !== input.requestId);
  let verdict: CodexApprovalCheckResult | null = null;
  if ((kind === "command" || kind === "file-change") && !repeated && check !== undefined) {
    verdict =
      pending.nativeId === null
        ? { verdict: "unknown", reason: "the request names no call" }
        : folder === null
          ? { verdict: "unknown", reason: "the chat's Bot folder is not known here" }
          : await checkWithRetry(check, pending.nativeId, kind, folder);
  }
  const refusal = codexDecisionRefusal({ decision: input.decision, requestKind: kind, verdict, repeated, answered: accepted.has(input.requestId) });
  if (refusal !== null) return refusal;
  // Only once every decision check passed: the launcher makes an allowed file change's missing
  // folders (Codex can't under the read-only turn, RC4-01), and must still allow it after.
  if (kind === "file-change" && check !== undefined && pending.nativeId !== null && folder !== null) {
    const prepared = await checkWithRetry(check, pending.nativeId, kind, folder, true);
    const after = codexDecisionRefusal({ decision: input.decision, requestKind: kind, verdict: prepared, repeated, answered: accepted.has(input.requestId) });
    if (after !== null) return after;
  }
  accepted.add(input.requestId);
  return null;
}


/**
 * The script client's respond (script.ts): an accept passes `checkCodexApproval` first (its
 * reason is the failure, from `refused`, and nothing is sent); a send that fails is no longer
 * counted as accepted. All the gate asks of an Allow once outside codex-bots is whose chat it is:
 * `instance`, the thread's own record, read then. Anything else it may let through is checked
 * against the whole `chat` (and `folder` on a codex-bots one). Exported for tests.
 */
export function gatedRespond<E>(io: {
  readonly instance: (threadId: string) => Effect.Effect<string, E>;
  readonly chat: (threadId: string) => Effect.Effect<Pick<ThreadChatView, "items" | "pending" | "requests" | "model">, E>;
  readonly folder: (threadId: string) => Effect.Effect<string | null, E>;
  readonly send: (threadId: string, requestId: string, decision: ApprovalDecision) => Effect.Effect<void, E>;
  readonly check: CodexApprovalCheck | undefined;
  readonly accepted: Set<string>;
  readonly refused: (reason: string) => E;
}) {
  return (threadId: string, requestId: string, decision: ApprovalDecision): Effect.Effect<void, E> =>
    Effect.gen(function* () {
      if (decision === "acceptForSession" || (decision === "accept" && (yield* io.instance(threadId)) === CODEX_BOTS_INSTANCE_ID)) {
        const chat = yield* io.chat(threadId);
        const folder = chat.model.instanceId === CODEX_BOTS_INSTANCE_ID ? yield* io.folder(threadId) : null;
        const refusal = yield* Effect.promise(() => checkCodexApproval({ requestId, decision }, chat, io.check, io.accepted, folder));
        if (refusal !== null) return yield* Effect.fail(io.refused(refusal));
      }
      yield* io.send(threadId, requestId, decision).pipe(Effect.tapError(() => Effect.sync(() => io.accepted.delete(requestId))));
    });
}
