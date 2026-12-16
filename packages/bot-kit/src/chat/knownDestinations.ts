/**
 * Where a Bot has sent before, kept as salted ids (never the addresses themselves): the id of a
 * destination key, the check a send's view asks, and the list after a send. Pure.
 */
import { sha256, utf8 } from "../domain/digest.ts";

// ---------------------------------------------------------------- known destinations

/** Most known destinations a Bot keeps (newest win); BotState caps the list at this. */
export const MAX_KNOWN_DESTINATIONS = 500;

const HEX = "0123456789abcdef";

/**
 * What BotState stores for a destination key: 16 hex digits of SHA-256(salt, key), so the
 * launcher keeps "sent here before" without an address book. `salt` is this install's (the
 * launcher's `GET /v1/bots` `destinationSalt`): ids made elsewhere can't be matched against a
 * hashed list of addresses.
 */
export function knownDestinationId(key: string, salt: string): string {
  const digest = sha256(utf8(`${salt}\u0000${key}`));
  let out = "";
  for (let index = 0; index < 8; index += 1) out += HEX[digest[index]! >> 4]! + HEX[digest[index]! & 15]!;
  return out;
}

/**
 * A `known` check for `assessDestination` over stored ids (BotState `knownDestinations`); null
 * when the ids or the install's salt aren't known (then every destination counts as new).
 */
export function knownDestinationCheck(ids: ReadonlyArray<string> | null | undefined, salt: string | null | undefined): ((key: string) => boolean) | null {
  if (ids === null || ids === undefined || !salt) return null;
  const set = new Set(ids);
  return (key) => set.has(knownDestinationId(key, salt));
}

/** The stored list with `keys` added (moved to the end when already there), capped at the newest `max`. */
export function rememberDestinations(ids: ReadonlyArray<string> | null | undefined, keys: ReadonlyArray<string>, salt: string, max = MAX_KNOWN_DESTINATIONS): ReadonlyArray<string> {
  const added = keys.map((key) => knownDestinationId(key, salt));
  const fresh = new Set(added);
  const kept = (ids ?? []).filter((id) => !fresh.has(id));
  return [...kept, ...new Set(added)].slice(-max);
}
