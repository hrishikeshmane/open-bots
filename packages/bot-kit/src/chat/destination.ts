/**
 * Where an outbound draft goes, resolved from the tool input (research 16 §6 #4, the Grok "CFO"
 * fix: a Bot posted bank balances to a channel that shared a name with a private group). Pure.
 *
 *   const where = extractDestination(tool, input);        // what the input names, no context
 *   const view = assessDestination(where, tool.app, {     // plus who you are and where it went before
 *     account: "pat@example.com",
 *     known: knownDestinationCheck(state.knownDestinations, installSalt),
 *   });
 *   view.rows        From / To / Cc / Bcc / Channel / Repo / Guests, for the card's header
 *   view.flags       external, many, public, private-name, new, unnamed, unknown, loading
 *   view.sendLabel   "Post to #team-ops" (the app's own verb; sendTitle and sending match)
 *   view.needsConfirm  a risky case: one tap on the destination before Send works
 *   view.needsReview   the app doesn't say where: open "View full request" first
 *   view.keys        what this send adds to the Bot's known destinations once it is sent
 *
 * Inputs follow the shapes the apps' own APIs use (Gmail's `raw` MIME, Outlook's
 * `toRecipients`, SendGrid's `personalizations`, Slack's `channel`, GitHub's `owner`/`repo`,
 * Google Calendar's `attendees`), matched case- and separator-insensitively. Nothing here
 * decides whether a call asks: that is the launcher's rules; this only shows where it goes.
 *
 * The parts, each re-exported here (the launcher's kit loads this file by name): destinationInput.ts
 * (the shapes, read from the input), rawMessage.ts, safeText.ts, destinationView.ts (assessing it)
 * and knownDestinations.ts.
 */
export { type DestinationKind, type DestinationRecipient, type DestinationChannel, type DestinationRepo, type DraftDestination, extractDestination } from "./destinationInput.ts";
export * from "./rawMessage.ts";
export * from "./safeText.ts";
export * from "./destinationView.ts";
export * from "./knownDestinations.ts";
