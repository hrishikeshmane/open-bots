/**
 * Who started a run (Fable r1 change 6): the one question every "is this a handoff run?" check
 * asks, answered the same way for the launcher's worker (the root of a block's run), its rules
 * answerer and the tab's edit grant (they answer a card only when this says `owner` or `routine`),
 * the limits worker (handoff and unknown runs count as automatic work) and bot-web's cards (no
 * "Allow this session" unless `owner` or `routine`).
 *
 *   handoff  the run's message is one the ledger names as a delivery (a handoff, an answer, or a
 *            withdrawn attempt);
 *   routine  T3's scheduled task sent it;
 *   owner    a person's message: no ledger delivery, no routine, and none of the server-made
 *            or agent-made markers (`creationSource: "server"`, `senderThreadId`, `createdBy:
 *            "agent"`), which any paired client can send and the UI never trusts for
 *            provenance, but which here only ever restrict;
 *   unknown  anything else: the ledger can't be read, the run or its message isn't in view, or a
 *            server-made or agent-made message the ledger doesn't name. Fail closed: unknown is
 *            treated as a handoff run everywhere.
 * Pure (plain adapter types).
 */
import type { ThreadChatView } from "@open-bots/t3-adapter/types";

export type RunOrigin = "owner" | "routine" | "handoff" | "unknown";

/** What the ledger says, as the caller read it: `readable` false when it is broken (or not read). */
export interface LedgerAttribution {
  readonly readable: boolean;
  /** Every message id the ledger names as a delivery into a chat (record.ts `deliveredMessages` keys). */
  readonly delivered: ReadonlySet<string>;
}

export function runOrigin(chat: Pick<ThreadChatView, "runs" | "items"> | null, runId: string | null | undefined, ledger: LedgerAttribution | null): RunOrigin {
  if (ledger === null || !ledger.readable) return "unknown";
  if (chat === null || typeof runId !== "string" || runId === "") return "unknown";
  const run = chat.runs.find((candidate) => candidate.id === runId);
  if (run === undefined) return "unknown";
  if (ledger.delivered.has(run.userMessageId)) return "handoff";
  if (typeof run.scheduledTaskId === "string" && run.scheduledTaskId !== "") return "routine";
  const message = chat.items.find((item) => item.kind === "user" && item.messageId === run.userMessageId);
  if (message === undefined || message.kind !== "user") return "unknown";
  if (message.scheduledTaskId !== null) return "routine";
  if (message.creationSource === "server" || message.senderThreadId !== null || message.createdBy === "agent") return "unknown";
  return "owner";
}

/** Whether a run of this origin may have its cards answered by a saved rule, the edit grant, or "Allow this session". */
export const ownerAttended = (origin: RunOrigin): boolean => origin === "owner" || origin === "routine";
