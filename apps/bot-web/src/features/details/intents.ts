/**
 * Small app-local signals for the details feature:
 *   - routine dialog intents: the palette ("New routine…", "Edit Morning scan…") asks the Routines
 *     section to open its dialog, after opening the details pane;
 *   - jump to a card: scroll the chat to a pending approval or question (routine runs that wait
 *     on you), via the feed rows' `data-row-key` (`request:<id>`).
 */
import type { RoutineDraft } from "@open-bots/bot-kit/routines";
import { useSyncExternalStore } from "react";

/**
 * Open the routine dialog: a routine, or a new one; a new one may come filled in (a proposal
 * card's Edit first: its draft, the card as its source, and the zone its times are in).
 */
export type RoutineIntent = {
  readonly slug: string;
  readonly routineId: string | "new";
  readonly draft?: RoutineDraft;
  readonly source?: string;
  readonly zone?: string;
};

let intent: RoutineIntent | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function requestRoutineDialog(next: RoutineIntent): void {
  intent = next;
  for (const listener of listeners) listener();
}

/** The pending intent for this Bot (take it, then `clearRoutineIntent`). */
export function useRoutineIntent(slug: string): RoutineIntent | null {
  const current = useSyncExternalStore(subscribe, () => intent, () => intent);
  return current && current.slug === slug ? current : null;
}

export function clearRoutineIntent(): void {
  intent = null;
  for (const listener of listeners) listener();
}

// The jump itself is shared with the chat's card links (a push that opened `?card=<id>`): ~/lib/cards.
export { scrollToRequest } from "../../lib/cards";
