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
    readonly items: ReadonlyArray<{ readonly kind: string; readonly runId?: string | null; readonly messageId?: string; readonly standsForMessageId?: string | null; readonly scheduledTaskId?: string | null; readonly source?: string }>;
  },
  runId: string | null,
): TryAgain {
  if (runId === null) return { kind: "message" };
  // A turn the server started by itself for background work: a notification stands where its message would, and nobody
  // wrote in it since. What is tried again is the turn it followed. An ordinary turn can hold notifications too, and its
  // own message may not be loaded, so any other turn is its own: never a routine from an earlier one.
  const byItself = (run: { readonly id: string; readonly userMessageId?: string }) =>
    chat.items.some((item) => item.kind === "notification" && item.source !== "system" && item.runId === run.id && item.standsForMessageId != null && item.standsForMessageId === run.userMessageId) &&
    !chat.items.some((item) => item.kind === "user" && item.runId === run.id);
  const at = chat.runs.findIndex((candidate) => candidate.id === runId);
  const run = chat.runs.slice(0, at + 1).findLast((candidate) => !byItself(candidate));
  const routineId = run?.scheduledTaskId ?? chat.items.find((item) => item.kind === "user" && (item.runId === runId || (run !== undefined && item.messageId === run.userMessageId)))?.scheduledTaskId ?? null;
  return routineId ? { kind: "routine", routineId } : { kind: "message" };
}

/**
 * The one failure card in a chat that still offers its buttons (Try again, Sign in), by its row
 * key, or null. Every other failure card is history: it still says what happened, with nothing to
 * press. The rule, in one place: the newest failure card, only while nothing came after it that
 * moved on from it, that is, no message of the person's (Try again would resend that one) and no
 * reply from a later run (a Try again or a routine's next run that worked: nothing is left to do).
 * Pure, over the feed's rows in order.
 */
export function liveFailureKey(rows: ReadonlyArray<{ readonly kind: string; readonly key: string; readonly runId?: string | null; readonly streaming?: boolean }>): string | null {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (row.kind === "user") return null;
    if (row.kind === "error") {
      const answered = rows.slice(index + 1).some((later) => later.kind === "assistant" && later.streaming !== true && later.runId !== row.runId);
      return answered ? null : row.key;
    }
  }
  return null;
}
