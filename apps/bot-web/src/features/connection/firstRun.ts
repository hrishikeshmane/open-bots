import { isPhoneCredential } from "../../connection/control";
import { readPrefs } from "../../lib/prefs";

/**
 * Where to go after a successful pairing: setup the first time (it opens the first Bot's chat at once
 * when nothing blocks), else home. A phone always goes home: setup is the computer's.
 */
export function afterPairing(): "/welcome" | "/" {
  if (isPhoneCredential()) return "/";
  return readPrefs().welcome.seenAt === null ? "/welcome" : "/";
}
