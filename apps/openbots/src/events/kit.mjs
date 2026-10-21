// The pure half of event triggers, shared with bot-web: bot-kit `events` (the read allowlist, the
// answers as items, the owner's filter, the cursor and dedupe, the words), loaded through kit.mjs
// on first use, so a launcher command that never polls never parses it.
import { importKit } from "../kit.mjs";

let events = null;

/** bot-kit/events. */
export function loadEventsKit() {
  events ??= importKit("bot-kit/events");
  return events;
}
