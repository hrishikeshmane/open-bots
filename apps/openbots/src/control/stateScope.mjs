// What a phone may change in a Bot's stored state (`state` scope; docs/hld/phone-loop.md §7.6):
// where the Bot sits on the roster (placement: pin, hide, section, tag), its creation intro and OpenBot's first run, its
// reading voice, its usage counters and the known destinations, appended only. Everything else (the provider, model,
// install, trust, routines, grants, memory settings, rooms, ids, the home thread and earlier ones,
// the recorded side chats) needs `admin`: the computer. A phone never creates a state.
import { GuardError } from "./fsguard.mjs";
import { chatThreadIdsChanged } from "./chatsApi.mjs";
import { LOCAL_ONLY_MESSAGE } from "./scopes.mjs";

// Not the home thread or earlier ones: the computer's (a Bot's delete sweeps their logs; code review r2).
// `offers`: Not now / Dismiss on an offer (bots/primary.ts) only hides it, so a phone may say it too.
// `voice`: the Bot's reading voice (Read aloud), chosen in Edit Bot on any device.
const DEVICE_KEYS = new Set(["placement", "intro", "firstRun", "usage", "updatedAt", "knownDestinations", "offers", "voice"]);

/** JSON with object keys sorted, so two encodings of one value compare equal. */
export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Throws 403 `local_only` unless `next` differs from `stored` only where a phone may change it. */
export function assertDeviceStateChange(stored, next) {
  const refuse = (what) => {
    const error = new GuardError(403, `${LOCAL_ONLY_MESSAGE} (${what})`, "local_only");
    throw error;
  };
  if (stored === null || stored === undefined) refuse("a Bot is made on the computer");
  if (next === null || typeof next !== "object" || Array.isArray(next)) return;
  const keys = new Set([...Object.keys(stored), ...Object.keys(next)]);
  for (const key of keys) {
    if (DEVICE_KEYS.has(key)) continue;
    // The recorded side chats are the computer's (docs/hld/side-chats.md, chatsApi
    // chatThreadIdsChanged); a state from before side chats has none, which is no change.
    if (key === "chatThreadIds") {
      if (chatThreadIdsChanged(stored, next)) refuse(key);
      continue;
    }
    if (stableJson(stored[key]) !== stableJson(next[key])) refuse(key);
  }
  const before = Array.isArray(stored.knownDestinations) ? stored.knownDestinations : [];
  const after = Array.isArray(next.knownDestinations) ? next.knownDestinations : [];
  if (before.some((id) => !after.includes(id))) refuse("known destinations are only added from a phone");
}
