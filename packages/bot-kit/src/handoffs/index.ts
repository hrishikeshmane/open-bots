/**
 * @open-bots/bot-kit/handoffs: a Bot hands a request to another of the owner's Bots (phase 1,
 * docs/hld/handoffs-rooms.md; Fable r1). Pure: the launcher's worker and bot-web share it.
 *
 *   block     the strict `openbots-handoff` block: split, parse, resolve `to`
 *   envelope  what the receiver (and, for an answer, the sender) reads: nonce tags, stripped text
 *   record    the ledger record, its states, the delivered message ids and handoff runs
 *   origin    who started a run: owner, routine, handoff, or unknown (fail closed)
 *   policy    admission (depth 1, caps, the loop guard, the pair rule), the answer, expiry, the card's view
 *   roster    a Bot's roster lines (a tap the owner owes, an answer it waits for) and the needs-you Bots
 */
export * from "./block.ts";
export * from "./envelope.ts";
export * from "./record.ts";
export * from "./origin.ts";
export * from "./policy.ts";
export * from "./peerMarkdown.ts";
export * from "./roster.ts";
// A helper's task is held to a handoff's rule (the launcher's T3 guard, t3Guard/helpers.mjs).
export { handoffTaskProblem } from "../chat/maintenance.ts";
// A run a restart cut, as a handoff's or a group chat's end says it.
export { isServerCutNotice } from "../chat/serverCut.ts";
