/**
 * Deleting a Bot without waiting on it (FLOW-WALK B2): the confirm closes the dialog and lands on
 * Home at once (QA Q-16: not the next Bot in the sidebar, which read as an unrelated chat), the
 * delete runs behind it, and a toast says how it ended ("Deleted Ana", or what failed with Retry).
 * Home on a computer opens the primary Bot (home/landing.ts), never the one being deleted; on a
 * phone it is the home grid. There is no Undo: a delete removes the folder.
 */
import { useSyncExternalStore } from "react";

import type { ActionResult, DeleteReport } from "../../lib/bots";
import { errorSentence } from "../../lib/errorSentence";
import { toast, type ToastOptions } from "../../lib/toast";
import { deleteLeftoversNotice } from "./deleteCopy";

/**
 * The Bots whose delete runs now: the page you land on already counts them gone (Home never opens
 * one of them, and the last one leaves Home's "No Bots yet", not "There is no Bot called …").
 */
let leaving: ReadonlySet<string> = new Set();
const leavingListeners = new Set<() => void>();
function setLeaving(next: ReadonlySet<string>): void {
  leaving = next;
  for (const listener of leavingListeners) listener();
}

export function useLeavingBots(): ReadonlySet<string> {
  return useSyncExternalStore(
    (listener) => {
      leavingListeners.add(listener);
      return () => leavingListeners.delete(listener);
    },
    () => leaving,
  );
}

/** What a delete that threw says (a retry reads the Bot's latest record, so it finishes what is left). */
const THREW = "Something went wrong. Retry finishes what's left.";

/** Where a confirmed delete lands: Home. */
export const AFTER_DELETE = "/";

/** Confirmed: Home at once (replacing the deleted Bot's address), then the delete behind it and its toast. */
export function startDelete(input: Parameters<typeof finishDelete>[0] & { readonly navigate: (options: { readonly to: string; readonly replace: true }) => unknown }): Promise<void> {
  const { navigate, ...rest } = input;
  void navigate({ to: AFTER_DELETE, replace: true });
  return finishDelete(rest);
}

/** Runs the delete and toasts its end; a failure's Retry runs it again. `slug`: counted gone meanwhile. */
export async function finishDelete(input: {
  readonly name: string;
  readonly slug?: string;
  /** One attempt (it reads the Bot's latest record, so a retry finishes what the last one left). */
  readonly remove: () => Promise<ActionResult<DeleteReport>>;
  readonly notify?: (options: ToastOptions) => unknown;
}): Promise<void> {
  const notify = input.notify ?? toast;
  const { slug } = input;
  if (slug !== undefined) setLeaving(new Set([...leaving, slug]));
  // A delete that throws instead of answering still ends in words: never a delete that says nothing.
  const result: ActionResult<DeleteReport> = await input
    .remove()
    .catch((cause: unknown) => ({ ok: false as const, error: errorSentence(cause, THREW) }))
    .finally(() => {
      if (slug !== undefined) setLeaving(new Set([...leaving].filter((entry) => entry !== slug)));
    });
  if (!result.ok) {
    notify({ type: "error", title: `Couldn't delete ${input.name}`, description: result.error, actionProps: { children: "Retry", onClick: () => void finishDelete(input) } });
    return;
  }
  const leftovers = deleteLeftoversNotice(result.value.transcripts);
  notify(leftovers === null ? { title: `Deleted ${input.name}` } : { type: "error", title: leftovers });
}
