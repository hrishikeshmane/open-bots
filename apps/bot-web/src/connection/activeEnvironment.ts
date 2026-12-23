/** Which saved server is the active one: a leaf (storage only), read by both control.ts and hooks.ts. */
import type { EnvironmentId } from "@open-bots/t3-adapter";

const ACTIVE_KEY = "openbots:active-environment";
const activeListeners = new Set<() => void>();

/** The server the user picked last (outside React); null when none is stored. */
export function readActiveEnvironmentPreference(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

/** Notifies when the active server changes. */
export function subscribeActiveEnvironment(listener: () => void): () => void {
  activeListeners.add(listener);
  return () => activeListeners.delete(listener);
}

export function setActiveEnvironment(environmentId: EnvironmentId | null): void {
  try {
    if (environmentId === null) window.localStorage.removeItem(ACTIVE_KEY);
    else window.localStorage.setItem(ACTIVE_KEY, environmentId);
  } catch {
    // ignore
  }
  for (const listener of activeListeners) listener();
}
