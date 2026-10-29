// The saved rules answerer's events for other launcher modules in the same process (pushes), the
// way limits/events.mjs carries the limits worker's: `onRuleEvent(listener)` → unsubscribe.
//
//   { type: "rule-sent", botId, ruleId, threadId, requestId, at, detail }
//     a destination rule allowed a send, or a web-host rule a fetch, in a routine's run (Fable
//     round 1 change 8, step 4 review: every one is pushed); `detail` is a fixed phrase
//     (rulesAnswerer.mjs `RULE_PUSH_PHRASE`: "Sent a message"), never the card's own line.
//
// Every event is delivered once, after the rules audit that records the use is written.
const listeners = new Set();

export function onRuleEvent(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Called by the rules answerer. A failing listener never stops the others. */
export function emitRuleEvent(event, log = () => {}) {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (error) {
      log(`rules event listener failed: ${error?.message ?? error}`);
    }
  }
}
