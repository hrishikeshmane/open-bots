/**
 * @open-bots/bot-kit/channels: a Bot in Slack and Telegram (the owner's DM; docs/hld/channels.md). Pure:
 * the launcher's gateway and host (apps/openbots/src/channels/, through kit.mjs) and bot-web share it.
 *
 *   envelope  a platform event → InboundEnvelope; the closed list of handled event types; isOwner
 *   frame     what the Bot reads: the owner's voice in a nonce-tagged frame
 *   render    the final reply as a post: blocks as one-line notes, cards named, the cap, the disclaimer
 *   pairing   the 6-digit code, the candidate, the burn
 *   session   the channel session's clock, its limits, the continue link's signed parts
 *   queue     the stale gate, bursts, expiry, and every line OpenBots posts itself
 *   ping      needs-you pings and their privacy
 *   manifest  the two Slack app manifests
 *   telegram  Bot API updates → InboundEnvelope (its closed list), /start codes, Markdown → Telegram HTML
 *   router    `switch to <name>` / `/bot`: which reachable Bot a surface talks to
 */
export * from "./envelope.ts";
export * from "./frame.ts";
export * from "./render.ts";
export * from "./pairing.ts";
export * from "./session.ts";
export * from "./queue.ts";
export * from "./ping.ts";
export * from "./manifest.ts";
export * from "./telegram.ts";
export * from "./router.ts";
// Cards the launcher declined while nobody was there: the reply names them (host.mjs).
export { awayDeclinedLine, awayDeclines } from "../routines/away.ts";
