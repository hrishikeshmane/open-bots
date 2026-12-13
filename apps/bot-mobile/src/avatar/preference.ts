/**
 * The phone's reduced-motion setting as a store (useSyncExternalStore): iOS's Reduce Motion or
 * Android's Remove animations (React Native's AccessibilityInfo; ./runtime.ts passes it in). Pure,
 * so a test can play the setting. Until the first answer comes, motion counts as reduced: an
 * avatar starts still and comes alive once the phone has said it may.
 */
export interface ReducedMotionSource {
  /** The setting now. */
  readonly read: () => Promise<boolean>;
  /** Calls back on every change; returns the way to stop. */
  readonly listen: (onChange: (reduced: boolean) => void) => () => void;
}

export interface ReducedMotion {
  readonly get: () => boolean;
  readonly subscribe: (onChange: () => void) => () => void;
}

export function reducedMotionStore(source: ReducedMotionSource): ReducedMotion {
  let known = false;
  let reduced = true;
  const listeners = new Set<() => void>();
  const set = (next: boolean) => {
    const before = reduced;
    known = true;
    reduced = next;
    if (next !== before) for (const listener of listeners) listener();
  };
  source.listen(set);
  // A change that arrived before the first read is newer than it.
  source.read().then(
    (value) => {
      if (!known) set(value);
    },
    () => {
      if (!known) set(false);
    },
  );
  return {
    get: () => reduced,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
