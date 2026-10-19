// Copied from T3 Code apps/web/src/hooks/useStableCallback.ts @ 88d104a35f by scripts/sync-ui.mjs.
// Do not edit: run `npm run sync-ui -- update` after a T3 bump. See ../../SYNC.md.
import { useLayoutEffect, useRef, useState } from "react";

/**
 * Only call it from event handlers and effects; during render it would see the
 * previous commit's `fn`. The forwarder is created once so its identity does not
 * depend on the React Compiler, and it keeps no render scope alive: V8 shares one
 * scope between all closures of a render.
 */
export function useStableCallback<Args extends ReadonlyArray<unknown>, Result>(
  fn: (...args: Args) => Result,
): (...args: Args) => Result {
  const latest = useRef(fn);
  useLayoutEffect(() => {
    latest.current = fn;
  });
  const [stable] = useState(
    () =>
      (...args: Args) =>
        latest.current(...args),
  );
  return stable;
}