// The proactive loop's file (docs/design/proactive.md): <state>/control/proactive/state.json, 0600,
// under control/ which Bots are denied. The switches, the last eight days, the two routines the
// launcher made and the secret their webhooks check. bot-kit `proactive` `parseProactiveStore` is
// its shape; a damaged file is refused and left as it is.
import { GuardError, readManaged, writeManaged } from "../control/fsguard.mjs";
import { takeWorkerLock } from "../events/store.mjs";
import { importKit } from "../kit.mjs";

export const PROACTIVE_DIR = "proactive";
export const STATE_FILE = "state.json";
const MAX_BYTES = 512 * 1024;

let kit = null;
/** bot-kit/proactive. */
export function loadProactiveKit() {
  kit ??= importKit("bot-kit/proactive");
  return kit;
}

/** A state file that exists but can't be used: never replaced, the loop stops until it is fixed. */
export class ProactiveFileError extends Error {
  constructor(reason) {
    super(`the morning brief's file is damaged (${reason}); it was left as it is: fix it or move it away`);
    this.name = "ProactiveFileError";
  }
}

/** The stored state (bot-kit EMPTY_STORE when there is no file). */
export async function readProactive(paths) {
  const { EMPTY_STORE, parseProactiveStore } = await loadProactiveKit();
  let raw;
  try {
    raw = readManaged(paths.controlDir, [PROACTIVE_DIR, STATE_FILE], { maxBytes: MAX_BYTES });
  } catch (error) {
    if (error instanceof GuardError) throw new ProactiveFileError(error.message);
    throw error;
  }
  if (raw === null) return EMPTY_STORE;
  let value;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new ProactiveFileError("not JSON");
  }
  const store = parseProactiveStore(value);
  if (store === null) throw new ProactiveFileError("not a version 1 file");
  return store;
}

export const writeProactive = (paths, store) => writeManaged(paths.controlDir, [PROACTIVE_DIR, STATE_FILE], `${JSON.stringify(store, null, 2)}\n`);

/** One proactive worker per state root. Returns a release function. */
export const takeProactiveLock = (paths) => takeWorkerLock(paths, PROACTIVE_DIR, "proactive");
