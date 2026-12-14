/**
 * @open-bots/bot-kit/rooms: rooms phase 1 (docs/hld/handoffs-rooms.md "Rooms phase 1 (v0.5)"). Pure:
 * the launcher's room host and bot-web share it.
 *
 *   mentions  the owner's @mentions, resolved against the roster (lookalikes refused)
 *   envelope  what a woken member reads: the nonce envelope and the bounded digest
 *   block     a member's handoff block, checked for this room
 *   router    the RoomRouter: who wakes, rounds, handoffs, the budget, Stop
 */
export * from "./block.ts";
// The words a route owns under /rooms (and /bots): the launcher's room slugs skip them.
export { isReservedSegment, RESERVED_SEGMENTS } from "../domain/slug.ts";
export * from "./envelope.ts";
export * from "./mentions.ts";
export * from "./router.ts";
export * from "./persona.ts";
