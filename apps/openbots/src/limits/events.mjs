// The limits worker's events for other launcher modules in the same process (pushes), without
// a handle on the service: `onLimitEvent(listener)` → unsubscribe. Each event is bot-kit's
// LimitEvent plus `botId` and `text` (`limitEventText`):
//
//   { botId, key, type: "paused", at, metric: "runs" | "tokens", count, cap, routines: [titles], text }
//   { botId, key, type: "resumed", at, reason: "midnight" | "raised", cap, routines, kept, text }
//   { botId, key, type: "model-paused", at, routineId, model, text }   (models.mjs: one per routine and model)
//
// Every event is delivered once, after the ledger that records it is written.
const listeners = new Set();

export function onLimitEvent(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Called by the limits service. A failing listener never stops the others. */
export function emitLimitEvent(event, log = () => {}) {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      log(`limits event listener failed: ${error?.message ?? error}`);
    }
  }
}
