/**
 * Deleting a Bot without waiting on it (FLOW-WALK B2): the confirm closes the dialog and lands on
 * the next Bot at once, the delete runs behind it, and a toast says how it ended ("Deleted Ana", or
 * what failed with Retry). There is no Undo: a delete removes the folder.
 */
import { useSyncExternalStore } from "react";

import type { ActionResult, DeleteReport } from "../../lib/bots";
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

/**
 * The Bot to open once `slug` is gone: the one that takes its place in the sidebar (the next, or
 * the one before when it was last), the top one when it wasn't listed (a hidden Bot), else none.
 */
export function botAfterDelete(order: ReadonlyArray<{ readonly slug: string }>, slug: string): string | null {
  const index = order.findIndex((row) => row.slug === slug);
  const rest = order.filter((row) => row.slug !== slug);
  if (rest.length === 0) return null;
  return rest[index === -1 ? 0 : Math.min(index, rest.length - 1)]!.slug;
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
  const result = await input.remove().finally(() => {
    if (slug !== undefined) setLeaving(new Set([...leaving].filter((entry) => entry !== slug)));
  });
  if (!result.ok) {
    notify({ type: "error", title: `Couldn't delete ${input.name}`, description: result.error, actionProps: { children: "Retry", onClick: () => void finishDelete(input) } });
    return;
  }
  const leftovers = deleteLeftoversNotice(result.value.transcripts);
  notify(leftovers === null ? { title: `Deleted ${input.name}` } : { type: "error", title: leftovers });
}
