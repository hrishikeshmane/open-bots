// Who a channel answers (docs/hld/channels.md §3.4): one owner principal per surface,
// `{ surface, kind: "owner", teamId, userId, convId, pairedAt }` (Telegram: teamId is the bot's id,
// userId the owner's numeric id, convId their private chat with the bot), set only by the app's Confirm
// (pairing.mjs) and removed only by Disconnect. Pair again replaces it atomically and tombstones
// the old identity for 24 h (its messages already in the journal are dropped, never delivered).
// Launcher state only (<state>/channels/principals.json), out of every Bot's reach. The gateway
// reads this file to label a message `owner`; the host checks it again before delivering.
import { readChannelsJson, SURFACES, writeChannelsJson } from "./config.mjs";

export const PRINCIPALS_FILE = "principals.json";
export const TOMBSTONE_MS = 24 * 60 * 60_000;

export const principalKeyOf = (principal) => (principal === null || principal === undefined ? null : `${principal.surface}:${principal.teamId}:${principal.userId}`);

export function readPrincipals(paths) {
  const stored = readChannelsJson(paths, [PRINCIPALS_FILE]);
  return { version: 1, ...Object.fromEntries(SURFACES.map((surface) => [surface, stored?.[surface] ?? null])), tombstones: Array.isArray(stored?.tombstones) ? stored.tombstones : [] };
}

/** The surface's owner, or null. */
export const ownerOf = (paths, surface = "slack") => readPrincipals(paths)[surface] ?? null;

/** Sets the owner (null removes it); the one it replaces is tombstoned. */
export function writeOwner(paths, surface, principal, nowMs = Date.now()) {
  const current = readPrincipals(paths);
  const old = current[surface];
  const tombstones = current.tombstones.filter((entry) => Date.parse(entry.until) > nowMs);
  if (old && principalKeyOf(old) !== principalKeyOf(principal)) tombstones.push({ principalKey: principalKeyOf(old), until: new Date(nowMs + TOMBSTONE_MS).toISOString() });
  writeChannelsJson(paths, [PRINCIPALS_FILE], { version: 1, ...current, [surface]: principal, tombstones });
}

/**
 * The one gate (§3.4): the envelope is the owner's when its team, user and conversation are
 * exactly the principal's (bot-kit `isOwner` adds the Slack-specific checks the gateway made).
 */
export function isOwnerEnvelope(envelope, principal) {
  if (envelope === null || typeof envelope !== "object" || principal === null || principal === undefined) return false;
  return envelope.surface === principal.surface && envelope.teamId === principal.teamId && envelope.userId === principal.userId && envelope.channel === principal.convId;
}
