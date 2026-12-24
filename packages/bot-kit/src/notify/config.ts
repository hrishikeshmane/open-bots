/**
 * Push notifications through ntfy, sent by the launcher (apps/openbots/src/notify), not by Bots:
 * a Bot's sandboxed shell reaches a host only once the owner approves it (FOUNDATION §5a
 * "Network"), and the launcher decides what a push may say. This file is the
 * shape `GET /v1/notifications` returns (never the access token) and small helpers for Settings.
 * The launcher validates every write itself (apps/openbots/src/notify/config.mjs); these types
 * mirror it.
 */
import { scheduleClock } from "../chat/schedule.ts";

/** "summary": Bot name, the event and a short, fixed-vocabulary detail. "title-only": Bot name and event. */
export type PushPrivacy = "summary" | "title-only";

export interface PushEventToggles {
  /** A Bot waits for you: an approval, a question or a secret. */
  readonly needsYou: boolean;
  /** A routine run finished (a silent `[SILENT]`/`NO_REPLY` reply never pushes). */
  readonly routineDone: boolean;
  /** A run failed (T3's failure, or the Bot's `[ROUTINE_FAILURE]`): a routine's or one you started. */
  readonly failed: boolean;
  /** A run hit your plan limit, or the daily cap on automatic work paused a Bot's routines. */
  readonly limits: boolean;
  /** A run you started finished with a reply you haven't seen ("reply ready"). Off unless you opt in. */
  readonly replyReady: boolean;
  /**
   * A card still waits and nobody has seen it: one reminder 15 minutes after it arrived, one 2 hours
   * after (only with `needsYou`). Absent from a launcher older than phase 2 of the phone loop.
   */
  readonly reminders?: boolean;
}

export interface QuietHours {
  readonly enabled: boolean;
  /** 24-hour "HH:MM" in `timeZone`; the window may wrap midnight (22:00 → 07:00). */
  readonly start: string;
  readonly end: string;
  /** An IANA zone ("Europe/Berlin"); null: the launcher host's zone. */
  readonly timeZone: string | null;
}

export interface PushConfig {
  readonly version: 1;
  /** Off until the user turns it on with a topic. */
  readonly enabled: boolean;
  /** The ntfy server, e.g. https://ntfy.sh or your own (no path for ntfy.sh). */
  readonly server: string;
  /** The ntfy topic (`[A-Za-z0-9_-]`, up to 64): anyone who knows it can read it on a public server. */
  readonly topic: string;
  /**
   * The user's explicit OK for a server on a private, CGNAT (Tailscale) or loopback address.
   * Without it the launcher refuses those (and always link-local and cloud metadata addresses).
   */
  readonly allowPrivateNetwork: boolean;
  readonly privacy: PushPrivacy;
  readonly events: PushEventToggles;
  readonly quietHours: QuietHours;
  /** At most this many pushes per Bot per hour (1–60). */
  readonly maxPerBotPerHour: number;
  /** The bot-web origin a push opens (`<origin>/bots/<slug>`); null: the launcher's own bot-web. */
  readonly clickOrigin: string | null;
  /** Bots that never push (slugs). Per-Bot choices live here, not in a browser (FOUNDATION.md §13). */
  readonly mutedBots: ReadonlyArray<string>;
}

/** One device's Web Push subscription as the launcher shows it: never the endpoint or its keys (capabilities). */
export interface WebPushSubscriptionView {
  readonly id: string;
  /** What the browser called itself when it subscribed ("Chrome on Android"); the user may rename it. */
  readonly label: string;
  /** The push service's host (fcm.googleapis.com, web.push.apple.com, …). */
  readonly endpointHost: string;
  readonly createdAt: string;
  /** The last push the service accepted, and the last refusal (in words, never the service's body). */
  readonly lastOkAt: string | null;
  readonly lastError: string | null;
}

/** `GET /v1/notifications` `webPush`: the launcher's VAPID key and every subscribed device. */
export interface WebPushInfo {
  /** The application server key a browser subscribes with (base64url, 65-byte P-256 point); null until first use. */
  readonly vapidPublicKey: string | null;
  readonly subscriptions: ReadonlyArray<WebPushSubscriptionView>;
}

/** `PUT /v1/notifications/webpush/subscriptions`: a browser's `PushSubscription.toJSON()` and a label. */
export interface WebPushSubscribeInput {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
  readonly label?: string;
}

/** What the launcher's notifier worker is doing. "not-managed": this process runs no worker (a QA sidecar). */
export type PushWorkerState = "off" | "starting" | "running" | "reconnecting" | "unavailable" | "not-managed";

/** `GET /v1/notifications`. */
export interface NotificationsInfo {
  readonly config: PushConfig;
  /** An access token is saved (0600, read-denied to Bots); its value never leaves the launcher. */
  readonly tokenSet: boolean;
  /** Enabled with a topic: the worker runs and pushes. */
  readonly configured: boolean;
  readonly worker: { readonly state: PushWorkerState; readonly detail: string | null; readonly since: string | null };
  /** The newest delivery attempt (a test included). */
  readonly lastSent: { readonly at: string; readonly ok: boolean; readonly error: string | null; readonly test: boolean } | null;
  readonly counts: { readonly sentLastDay: number; readonly suppressedLastDay: number };
  /** The bots settings deny the config and token files to Bots (Read and Edit). */
  readonly protection: { readonly ok: boolean; readonly uncovered: ReadonlyArray<string>; readonly settings: string | null };
  /** The saved server's host and whether it is on a private network (null without a server). */
  readonly server: { readonly host: string; readonly private: boolean } | null;
  /** Where a push opens bot-web when `clickOrigin` is null. */
  readonly defaultClickOrigin: string | null;
  /** What the launcher could not read cleanly (a damaged config, a token file others can read). */
  readonly problems: ReadonlyArray<string>;
  /** Web Push (absent from a launcher older than phase 1 of the phone loop). */
  readonly webPush?: WebPushInfo;
}

/** `PUT /v1/notifications`'s answer: the new state, and a warning when the server's name does not resolve right now. */
export interface NotificationsSaved extends NotificationsInfo {
  readonly warning: string | null;
  /** The save moved the server to another origin without a new token, so the saved one was removed. */
  readonly tokenCleared?: boolean;
}

/** The origin of a server URL ("https://ntfy.sh"), or null when it is not one. */
export function serverOrigin(server: string): string | null {
  try {
    const url = new URL(server.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** `PUT /v1/notifications`: a patch; absent fields keep their value. */
export interface PushConfigInput {
  readonly enabled?: boolean;
  readonly server?: string;
  readonly topic?: string;
  readonly allowPrivateNetwork?: boolean;
  readonly privacy?: PushPrivacy;
  readonly events?: Partial<PushEventToggles>;
  readonly quietHours?: Partial<QuietHours>;
  readonly maxPerBotPerHour?: number;
  readonly clickOrigin?: string | null;
  readonly mutedBots?: ReadonlyArray<string>;
  /** A new access token; null or "" removes it; absent keeps the saved one. */
  readonly token?: string | null;
}

/** `POST /v1/notifications/test`. */
export interface PushTestResult {
  readonly sent: true;
  readonly status: number;
}

export const NTFY_PUBLIC_SERVER = "https://ntfy.sh";
export const NTFY_TOPIC = /^[A-Za-z0-9_-]{1,64}$/;

export const DEFAULT_PUSH_CONFIG: PushConfig = Object.freeze({
  version: 1,
  enabled: false,
  server: NTFY_PUBLIC_SERVER,
  topic: "",
  allowPrivateNetwork: false,
  privacy: "summary",
  events: Object.freeze({ needsYou: true, routineDone: true, failed: true, limits: true, replyReady: false, reminders: true }),
  quietHours: Object.freeze({ enabled: false, start: "22:00", end: "07:00", timeZone: null }),
  maxPerBotPerHour: 6,
  clickOrigin: null,
  mutedBots: Object.freeze([]),
});

/** The one line every surface that sets ntfy up says (Settings, readiness). */
export const NTFY_HONEST_COPY =
  "ntfy delivers to your phone even when the browser is closed. Anyone with the topic name can read it unless you use a token or self-host.";

const TOPIC_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

/** A hard-to-guess topic, "openbots-" + 20 characters from `random` (≥ 20 bytes, e.g. crypto.getRandomValues). */
export function generateTopic(random: Uint8Array): string {
  if (random.length < 20) throw new Error("generateTopic needs 20 random bytes");
  let out = "openbots-";
  for (let index = 0; index < 20; index += 1) out += TOPIC_ALPHABET[random[index]! % TOPIC_ALPHABET.length];
  return out;
}

/** Why a topic is easy to guess (on a public server anyone who guesses it reads it), or null. */
export function topicWarning(topic: string): string | null {
  const value = topic.trim();
  if (value === "") return null;
  if (!NTFY_TOPIC.test(value)) return "Topics use letters, digits, - and _ (up to 64).";
  const letters = new Set(value.toLowerCase().replace(/[^a-z0-9]/g, ""));
  if (value.length < 16 || letters.size < 8) return "Short or simple topics are easy to guess, and anyone who guesses it can read your pushes. Generate one, or use a token.";
  return null;
}

/** This Bot pushes (when push is on at all). */
export const botPushOn = (config: Pick<PushConfig, "mutedBots">, slug: string): boolean => !config.mutedBots.includes(slug);

/** `mutedBots` after turning one Bot on or off. */
export function withBotPush(config: Pick<PushConfig, "mutedBots">, slug: string, on: boolean): ReadonlyArray<string> {
  const rest = config.mutedBots.filter((entry) => entry !== slug);
  return on ? rest : [...rest, slug].toSorted();
}

/**
 * The Bots this browser muted with the old in-browser switch (stored prefs `bots["<env>/<slug>"]
 * .notifications === false`, removed in research 18 bug 1), for one server: copied once into the
 * launcher's `mutedBots` so the choice is kept. Anything malformed is ignored.
 */
export function legacyBrowserMutes(storedPrefs: unknown, environmentId: string): ReadonlyArray<string> {
  if (storedPrefs === null || typeof storedPrefs !== "object" || Array.isArray(storedPrefs)) return [];
  const bots = (storedPrefs as { bots?: unknown }).bots;
  if (bots === null || typeof bots !== "object" || Array.isArray(bots)) return [];
  const prefix = `${environmentId}/`;
  const slugs: Array<string> = [];
  for (const [key, value] of Object.entries(bots as Record<string, unknown>)) {
    if (!key.startsWith(prefix) || value === null || typeof value !== "object") continue;
    if ((value as { notifications?: unknown }).notifications !== false) continue;
    const slug = key.slice(prefix.length);
    // The launcher's slug rule (control/botState.mjs BOT_SLUG).
    if (/^[a-z0-9][a-z0-9-]{0,47}$/.test(slug) && !slugs.includes(slug)) slugs.push(slug);
  }
  return slugs.toSorted();
}

/** `mutedBots` with these Bots added; null when every one of them is already muted. */
export function withMutedBots(config: Pick<PushConfig, "mutedBots">, slugs: ReadonlyArray<string>): ReadonlyArray<string> | null {
  const added = slugs.filter((slug) => !config.mutedBots.includes(slug));
  return added.length === 0 ? null : [...config.mutedBots, ...added].toSorted();
}

/** "10:00 PM–7:00 AM", or "22:00–07:00" on a 24-hour clock (the zone when it is not the viewer's), or "Off". */
export function quietHoursText(quiet: QuietHours, viewerZone?: string, locale?: string): string {
  if (!quiet.enabled) return "Off";
  const zone = quiet.timeZone && quiet.timeZone !== viewerZone ? ` (${quiet.timeZone})` : "";
  return `${scheduleClock(quiet.start, locale) ?? quiet.start}–${scheduleClock(quiet.end, locale) ?? quiet.end}${zone}`;
}
