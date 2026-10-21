/**
 * One throwaway model turn for the launcher's "Describe a Bot" (`POST /v1/drafts`, research 23
 * §3(c)): a project on a fresh folder, ONE Supervised chat on the given model with the prompt as
 * its first message, every approval declined and every question or secret request turned down as
 * it appears, the final assistant reply read once the run is final; then the chat and the project
 * go, whatever happened. Never a Bot's own chat. Pure over `DraftTurnOps` (plain promises), so it
 * runs under Node's type stripping and tests with a stand-in; script.ts wires it to the client.
 */
import { TERMINAL_RUN_STATUSES, type ThreadView } from "./threadView.ts";
import type { ApprovalDecision, ModelRef } from "./types.ts";

export interface DraftTurnInput {
  /** A fresh, empty folder of the launcher's own (never a Bot folder): the project's root. */
  readonly workspaceRoot: string;
  readonly title: string;
  readonly model: ModelRef;
  readonly prompt: string;
  /** How long the run may take before it is interrupted and the turn fails. */
  readonly timeoutMs: number;
  /** How often the thread is read while the run goes on (default 400 ms). */
  readonly pollMs?: number;
}

/** What one draft turn ran, for the caller's cleanup of transcripts (also on a failure: `DraftTurnError.draft`). */
export interface DraftTurnIds {
  readonly projectId: string | null;
  readonly threadId: string | null;
  /** The native session ids of the chat's runs, read before it was deleted (empty when they couldn't be). */
  readonly nativeIds: ReadonlyArray<string>;
}

export interface DraftTurnResult extends DraftTurnIds {
  readonly reply: string;
  readonly threadId: string;
}

/** A draft turn that didn't give a reply: why (short, plain), and what it ran. */
export class DraftTurnError extends Error {
  readonly draft: DraftTurnIds;
  constructor(message: string, draft: DraftTurnIds, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = "DraftTurnError";
    this.draft = draft;
  }
}

export interface DraftTurnOps {
  readonly ensureProject: (input: { readonly workspaceRoot: string; readonly title: string }) => Promise<string>;
  readonly launchThread: (input: { readonly projectId: string; readonly title: string; readonly model: ModelRef; readonly text: string }) => Promise<string>;
  readonly thread: (threadId: string) => Promise<ThreadView>;
  readonly respond: (threadId: string, requestId: string, decision: ApprovalDecision) => Promise<void>;
  readonly declineSecret: (threadId: string, turnItemId: string) => Promise<void>;
  readonly interrupt: (threadId: string) => Promise<void>;
  readonly nativeIds: (threadId: string) => Promise<ReadonlyArray<string>>;
  readonly deleteThread: (threadId: string) => Promise<void>;
  readonly deleteProject: (projectId: string) => Promise<void>;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

const short = (error: unknown) => String((error as { message?: unknown } | null)?.message ?? error).replace(/\s+/g, " ").trim().slice(0, 200);

/** The run's final reply: its last assistant message with text. */
function lastReply(view: ThreadView): string | null {
  for (let index = view.messages.length - 1; index >= 0; index -= 1) {
    const message = view.messages[index]!;
    if (message.role === "assistant" && message.text.trim() !== "") return message.text;
  }
  return null;
}

export async function runDraftTurn(ops: DraftTurnOps, input: DraftTurnInput): Promise<DraftTurnResult> {
  const sleep = ops.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = ops.now ?? Date.now;
  const pollMs = input.pollMs ?? 400;
  // What ran so far (a holder: the turn below fills it in, the cleanup reads it).
  const ran: { projectId: string | null; threadId: string | null; nativeIds: ReadonlyArray<string> } = { projectId: null, threadId: null, nativeIds: [] };
  const ids = (): DraftTurnIds => ({ ...ran });
  const turn = async (): Promise<string> => {
    try {
      const projectId = await ops.ensureProject({ workspaceRoot: input.workspaceRoot, title: input.title });
      ran.projectId = projectId;
      ran.threadId = await ops.launchThread({ projectId, title: input.title, model: input.model, text: input.prompt });
    } catch (error) {
      throw new DraftTurnError(`the server didn't start the chat (${short(error)})`, ids(), { cause: error });
    }
    const chat = ran.threadId;
    const deadline = now() + input.timeoutMs;
    const answered = new Set<string>();
    let view: ThreadView;
    for (;;) {
      try {
        view = await ops.thread(chat);
      } catch (error) {
        throw new DraftTurnError(`the server didn't show the chat (${short(error)})`, ids(), { cause: error });
      }
      // Nothing is allowed: a tool asks and is declined, a question or a secret is turned down.
      for (const request of view.requests) {
        if (request.status !== "pending" || answered.has(request.id)) continue;
        answered.add(request.id);
        await ops.respond(chat, request.id, request.kind === "user_input" ? "cancel" : "decline").catch(() => undefined);
      }
      for (const item of view.items) {
        if (item.type !== "secret_request" || item.secretStatus !== "pending" || answered.has(item.id)) continue;
        answered.add(item.id);
        await ops.declineSecret(chat, item.id).catch(() => undefined);
      }
      if (view.runStatus !== null && TERMINAL_RUN_STATUSES.has(view.runStatus)) break;
      if (now() >= deadline) {
        await ops.interrupt(chat).catch(() => undefined);
        throw new DraftTurnError(`it took longer than ${Math.round(input.timeoutMs / 1000)} s`, ids());
      }
      await sleep(pollMs);
    }
    if (view.runStatus !== "completed") throw new DraftTurnError(`the turn ${view.runStatus}`, ids());
    const reply = lastReply(view);
    if (reply === null) throw new DraftTurnError("the reply was empty", ids());
    return reply;
  };
  let outcome: { readonly reply: string } | { readonly error: unknown };
  try {
    outcome = { reply: await turn() };
  } catch (error) {
    outcome = { error };
  }
  // Whatever happened: the session ids are read first (the caller removes their transcripts), then
  // the chat and the project go, best effort; the caller's folder and transcript cleanup follow.
  const { threadId, projectId } = ran;
  if (threadId !== null) {
    ran.nativeIds = await ops.nativeIds(threadId).catch(() => ran.nativeIds);
    await ops.deleteThread(threadId).catch(() => undefined);
  }
  if (projectId !== null) await ops.deleteProject(projectId).catch(() => undefined);
  if ("error" in outcome) {
    const error = outcome.error;
    throw error instanceof DraftTurnError ? new DraftTurnError(error.message, ids(), { cause: error.cause }) : new DraftTurnError(short(error), ids(), { cause: error });
  }
  if (threadId === null) throw new DraftTurnError("the server didn't start the chat", ids());
  return { reply: outcome.reply, projectId, threadId, nativeIds: ran.nativeIds };
}
