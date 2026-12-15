// Channel messages held for the owner, per Bot (read only): the status digest and the notifier's
// badge count them (bot-kit status `needsYou`). A host's records: `held` (the channel session was
// off) and `stale` (older than 30 min when first seen, waiting for "go").
import { readChannelsJson, SURFACES } from "./config.mjs";
import { HOST_FILE } from "./hostFiles.mjs";
import { surfaceFile } from "./journal.mjs";

/** Channel messages held for the owner (the session was off, or stale until "go"), per Bot, every surface. */
export function heldChannelMessages(paths) {
  const held = new Map();
  for (const surface of SURFACES) {
    let stored = null;
    try {
      stored = readChannelsJson(paths, [surfaceFile(HOST_FILE, surface)]);
    } catch {
      stored = null;
    }
    for (const record of Array.isArray(stored?.records) ? stored.records : []) {
      if ((record?.state !== "held" && record?.state !== "stale") || typeof record.botId !== "string") continue;
      held.set(record.botId, (held.get(record.botId) ?? 0) + 1);
    }
  }
  return held;
}
