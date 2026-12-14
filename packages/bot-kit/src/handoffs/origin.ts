/**
 * Who started a run (Fable r1 change 6): the one question every "is this a handoff run?" check
 * asks, answered the same way for the launcher's worker (the root of a block's run), its rules
 * answerer and the tab's edit grant (they answer a card only when this says `owner` or `routine`),
 * the limits worker (handoff and unknown runs count as automatic work) and bot-web's cards (no
 * "Allow this session" unless `owner` or `routine`).
 *
 *   handoff  the run's message is one the ledger names as a delivery (a handoff, an answer, or a
 *            withdrawn attempt), or the run is in a chat the ledger names as one a delivery went
 *            into, whoever typed it (security review M1: that conversation holds another Bot's
 *            words, so the owner's own message there is no more trusted than the delivery);
 *   routine  T3's scheduled task sent it;
 *   (helper) a helper's task (T3's `delegate_task` sends it into the child chat as the agent, from
 *            the parent chat) is attributed as the parent run that delegated it, given the parent
 *            chat: a helper does what its parent's run asked, no more trusted than that run. The
 *            markers alone attribute nothing: the chat's lineage (`helperOf`, T3's own) and the
 *            parent chat's subagent item for this chat must agree. One level only: the parent's
 *            own parent is never read, so a helper's helper is unknown;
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

/** A chat as `runOrigin` reads it: its runs and items, its id, and its parent when it is a helper (`helperOf`). */
export type OriginChat = Pick<ThreadChatView, "runs" | "items"> & { readonly threadId?: string; readonly helperOf?: string | null };

/**
 * `room`: a run in a room seat's chat (rooms phase 1, R6): never `runOrigin`'s answer (it reads a
 * Bot's chat), the room view's for every seat run: handoff-class, never attended.
 */
export type RunOrigin = "owner" | "routine" | "handoff" | "room" | "unknown";

/** What the ledger says, as the caller read it: `readable` false when it is broken (or not read). */
export interface LedgerAttribution {
  readonly readable: boolean;
  /** Every message id the ledger names as a delivery into a chat (record.ts `deliveredMessages` keys). */
  readonly delivered: ReadonlySet<string>;
  /** Every chat the ledger names as one a delivery went into (record.ts `deliveryChats`). */
  readonly chats?: ReadonlySet<string>;
}

/** `parent`: the parent chat when `chat` is a helper's (its `helperOf`), so the helper's task can be attributed; null otherwise. */
export function runOrigin(chat: OriginChat | null, runId: string | null | undefined, ledger: LedgerAttribution | null, parent: OriginChat | null = null): RunOrigin {
  if (ledger === null || !ledger.readable) return "unknown";
  if (chat === null || typeof runId !== "string" || runId === "") return "unknown";
  const run = chat.runs.find((candidate) => candidate.id === runId);
  if (run === undefined) return "unknown";
  if (ledger.delivered.has(run.userMessageId)) return "handoff";
  if (typeof chat.threadId === "string" && ledger.chats?.has(chat.threadId) === true) return "handoff";
  const message = chat.items.find((item) => item.kind === "user" && item.messageId === run.userMessageId);
  // A routine a Bot saved itself: T3 sends its runs as the task's `createdBy: "agent"` (no owner's).
  const botMade = message?.kind === "user" && message.createdBy === "agent";
  if (typeof run.scheduledTaskId === "string" && run.scheduledTaskId !== "") return botMade ? "unknown" : "routine";
  if (message === undefined || message.kind !== "user") return "unknown";
  if (message.scheduledTaskId !== null) return botMade ? "unknown" : "routine";
  if (isHelperTask(chat, message)) return helperTaskOrigin(chat, parent, ledger);
  if (message.creationSource === "server" || message.senderThreadId !== null || message.createdBy === "agent") return "unknown";
  return "owner";
}

/**
 * The parts of a chat `runOrigin` reads: its runs (each one's message and routine), your messages
 * and its id and parent. `previous` itself while those are the same, so whatever is built on it
 * keeps its identity through a streamed word, a run's status or the queue.
 */
export function originView(chat: OriginChat | null, previous: OriginChat | null): OriginChat | null {
  if (chat === null) return null;
  const items = chat.items.filter((item) => item.kind === "user");
  if (
    previous !== null &&
    previous.threadId === chat.threadId &&
    previous.helperOf === chat.helperOf &&
    previous.runs.length === chat.runs.length &&
    previous.runs.every((run, index) => {
      const next = chat.runs[index]!;
      return run.id === next.id && run.userMessageId === next.userMessageId && run.scheduledTaskId === next.scheduledTaskId;
    }) &&
    previous.items.length === items.length &&
    previous.items.every((item, index) => item === items[index])
  ) {
    return previous;
  }
  return { runs: chat.runs, items, ...(chat.threadId === undefined ? {} : { threadId: chat.threadId }), helperOf: chat.helperOf ?? null };
}

/** The message T3's `delegate_task` starts a helper with: the agent's, through T3's MCP, sent from the chat the helper belongs to. */
function isHelperTask(chat: OriginChat, message: { readonly createdBy: string | null; readonly creationSource: string | null; readonly senderThreadId: string | null }): boolean {
  return typeof chat.helperOf === "string" && chat.helperOf !== "" && message.createdBy === "agent" && message.creationSource === "mcp" && message.senderThreadId === chat.helperOf;
}

/** The origin of the parent run that started this helper (the parent chat's subagent item for it names that run), or unknown. */
function helperTaskOrigin(chat: OriginChat, parent: OriginChat | null, ledger: LedgerAttribution): RunOrigin {
  if (parent === null || typeof chat.threadId !== "string" || parent.threadId !== chat.helperOf) return "unknown";
  const task = parent.items.find((item) => item.kind === "subagent" && item.childThreadId === chat.threadId);
  if (task === undefined || task.runId === null) return "unknown";
  return runOrigin(parent, task.runId, ledger);
}

/** Whether a run of this origin may have its cards answered by a saved rule, the edit grant, or "Allow this session". */
export const ownerAttended = (origin: RunOrigin): boolean => origin === "owner" || origin === "routine";
