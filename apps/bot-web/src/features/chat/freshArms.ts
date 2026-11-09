/**
 * Start fresh (T3's fresh session arms, apps/web chat/freshSessionArms.ts): a chat whose next
 * message starts a new agent conversation (`t3.thread.send` with `freshContext`). One stable home
 * chat; the earlier messages stay on screen. Keyed by thread, valued by when it was armed, in memory
 * for this tab (a reload forgets it, as T3's does).
 */
import { useSyncExternalStore } from "react";

let arms: Readonly<Record<string, number>> = {};
const listeners = new Set<() => void>();

function write(next: Readonly<Record<string, number>>): void {
  arms = next;
  for (const listener of listeners) listener();
}

export function armFresh(threadId: string): void {
  write({ ...arms, [threadId]: Date.now() });
}

/** With `arm`, clears only that arm, so a send never consumes one made while it was in flight. */
export function disarmFresh(threadId: string, arm?: number): void {
  if (arms[threadId] === undefined || (arm !== undefined && arms[threadId] !== arm)) return;
  const { [threadId]: _removed, ...rest } = arms;
  write(rest);
}

export function readFreshArm(threadId: string): number | undefined {
  return arms[threadId];
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useFreshArmed(threadId: string | null): boolean {
  return useSyncExternalStore(subscribe, () => (threadId === null ? false : arms[threadId] !== undefined));
}
