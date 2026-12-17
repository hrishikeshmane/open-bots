/**
 * What a failed reply's Try again does (bot-web FailureCard). A run a routine started is tried again
 * by running that routine now (its own prompt, as the routine, on its own model); any other run by
 * sending the person's newest message again. Sending the person's message for a routine's run would
 * answer a question they had already had answered, and never run the routine.
 */
export type TryAgain = { readonly kind: "routine"; readonly routineId: string } | { readonly kind: "message" };

/** `runId`'s Try again in `chat` (its runs and items as T3 records them). Pure. */
export function tryAgainOf(
  chat: {
    readonly runs: ReadonlyArray<{ readonly id: string; readonly userMessageId?: string; readonly scheduledTaskId?: string | null }>;
    readonly items: ReadonlyArray<{ readonly kind: string; readonly runId?: string | null; readonly messageId?: string; readonly scheduledTaskId?: string | null }>;
  },
  runId: string | null,
): TryAgain {
  if (runId === null) return { kind: "message" };
  const run = chat.runs.find((candidate) => candidate.id === runId);
  const routineId = run?.scheduledTaskId ?? chat.items.find((item) => item.kind === "user" && (item.runId === runId || (run !== undefined && item.messageId === run.userMessageId)))?.scheduledTaskId ?? null;
  return routineId ? { kind: "routine", routineId } : { kind: "message" };
}
