// The handoff worker's events for other launcher modules in the same process (pushes), the way
// ruleEvents.mjs carries the rules answerer's: `onHandoffEvent(listener)` → unsubscribe.
//
//   { type: "handoff-waiting", which: "handoff" | "answer", recordId, botId, threadId, other, at }
//     a handoff now waits for the owner's Send in the sender's chat (`botId`, `threadId` its home
//     chat; `other` the receiver's name), or its answer waits for Send back in the receiver's
//     (`other` the sender's name): the needs-you push (Fable as-built r1, "before real users").
//
// Every event is delivered once, after the ledger write that made the record wait.
const listeners = new Set();

export function onHandoffEvent(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Called by the handoff worker. A failing listener never stops the others. */
export function emitHandoffEvent(event, log = () => {}) {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      log(`handoff event listener failed: ${error?.message ?? error}`);
    }
  }
}
