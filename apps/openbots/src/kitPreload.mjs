// The kits the launcher's workers use, loaded before anything of it listens. Reading and compiling
// one holds the launcher's thread (the server's client alone 0.3 s from its bundle, 0.5 s from a
// checkout's sources): on first use that was a silence at every start, right as pages and Bots'
// permission checks began to ask. The server boots in its own process meanwhile.
import { importKit } from "./kit.mjs";

/** Kits loaded at a start: what a worker needs in its first minute, whatever Bots there are. */
export const START_KITS = Object.freeze([
  "t3-adapter/script",
  "t3-adapter/policy",
  "t3-adapter/delivery",
  "t3-adapter/botsInstance",
  "t3-adapter/codexBots",
  // Used at once by a caller that can't wait (kit.mjs requireKit): here, no other load is under way beside it.
  "t3-adapter/providerEnv",
  "bot-kit/bots/refresh",
  "bot-kit/bots/directory",
  "bot-kit/limits",
  "bot-kit/routines/clock",
  "bot-kit/routines/catchUp",
  "bot-kit/fallback",
  "bot-kit/handoffs",
  "bot-kit/rooms",
  "bot-kit/domain/room",
  "bot-kit/events",
  "bot-kit/proactive",
  "bot-kit/channels",
  "bot-kit/notify",
  "bot-kit/permissions",
  "bot-kit/status",
]);

/** Loads them, one after another. One that fails is said and left to its first use, which fails as it did. */
export async function preloadKits({ names = START_KITS, load = importKit, log = () => {} } = {}) {
  for (const name of names) {
    try {
      await load(name);
    } catch (error) {
      log(`could not load ${name}: ${error?.message ?? error}`);
    }
  }
}
