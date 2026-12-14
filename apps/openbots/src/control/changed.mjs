// "This state changed": the one-line mark a launcher writer makes after it writes state that a
// watched topic reads (launcherEvents.mjs). `segments` is the topic's path, as a write route's
// would be (`["v1", "handoffs"]`); the control API re-reads every topic under it once and tells
// the streams that watch it. Nothing here reads or keeps state, so a mark costs nothing when no
// stream watches, and a writer in any module (a worker, the supervisor) can make one.
const listeners = new Set();

/** Every topic under `segments` may have changed. A listener's failure never stops the writer. */
export function markChanged(segments) {
  for (const listener of listeners) {
    try {
      listener(segments);
    } catch {
      // a stream's trouble is never the writer's
    }
  }
}

/** Calls `listener(segments)` on every mark; returns the function that stops it. */
export function onChanged(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
