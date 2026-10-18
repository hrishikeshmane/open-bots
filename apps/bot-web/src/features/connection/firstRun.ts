import { readPrefs } from "../../lib/prefs";

/** Where to go after a successful pairing: the readiness checklist the first time, else home. */
export function afterPairing(): "/welcome" | "/" {
  return readPrefs().welcome.seenAt === null ? "/welcome" : "/";
}
