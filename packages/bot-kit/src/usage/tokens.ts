import type { UsageTokensView } from "@open-bots/t3-adapter/types";

const segments = (path: string) => path.split("/").filter(Boolean);

/**
 * `path` is `dir` or inside it. T3 reports transcript dirs by realpath, the launcher by the path it
 * was given (`/home/u/…` vs `/local/home/u/…` when /home is a symlink), so a plain prefix that
 * fails falls back to matching the dir's last two segments (`opne-bots-dev/claude-bots`).
 */
export function pathWithin(path: string, dir: string): boolean {
  const p = segments(path);
  const d = segments(dir);
  if (d.length === 0) return false;
  const startsAt = (offset: number, needle: ReadonlyArray<string>) => needle.every((part, index) => p[offset + index] === part);
  if (startsAt(0, d)) return true;
  const tail = d.slice(-2);
  if (tail.length < 2) return false;
  for (let offset = 0; offset + tail.length <= p.length; offset++) if (startsAt(offset, tail)) return true;
  return false;
}

/**
 * Relative weights for a cost-like token mix, from Anthropic's list price ratios (input 1, cache
 * write 1.25, cache read 0.1, output 5). Only ratios matter: the same weights apply to the Bot and
 * to the whole host, so a Bot that mostly reads cache does not look as big as one that writes.
 */
export const TOKEN_WEIGHTS = Object.freeze({ uncachedInput: 1, cacheCreation: 1.25, cachedInput: 0.1, output: 5 });

export function weightedTokens(tokens: UsageTokensView): number {
  return (
    tokens.uncachedInput * TOKEN_WEIGHTS.uncachedInput +
    tokens.cacheCreation * TOKEN_WEIGHTS.cacheCreation +
    tokens.cachedInput * TOKEN_WEIGHTS.cachedInput +
    tokens.output * TOKEN_WEIGHTS.output
  );
}
