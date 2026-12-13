/**
 * Which avatars a list has in view, as a store (bot-ui player.ts `watchVisibility`, for React
 * Native's lists): the Bots list reports its viewable rows (FlatList `onViewableItemsChanged`) by
 * each row's key, the Bot's slug, which is the avatar's `seed`. An avatar out of view holds its
 * pose and leaves the clock. Without a viewport (a chat's title) an avatar counts as in view.
 */
export interface Viewport {
  readonly inView: (seed: string) => boolean;
  readonly subscribe: (onChange: () => void) => () => void;
}

export interface ViewportControl extends Viewport {
  /** The seeds in view, or every seed (`"all"`). */
  readonly set: (seeds: ReadonlySet<string> | "all") => void;
}

export function viewportStore(initial: ReadonlySet<string> | "all" = "all"): ViewportControl {
  let shown: ReadonlySet<string> | "all" = initial;
  const listeners = new Set<() => void>();
  const same = (a: ReadonlySet<string> | "all", b: ReadonlySet<string> | "all") => a === b || (a !== "all" && b !== "all" && a.size === b.size && [...a].every((seed) => b.has(seed)));
  return {
    inView: (seed) => shown === "all" || shown.has(seed),
    set: (seeds) => {
      if (same(seeds, shown)) return;
      shown = seeds;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
