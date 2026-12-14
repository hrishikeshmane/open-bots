/** Push notifications: ntfy and Web Push (`/v1/notifications`). */
import type { NotificationsInfo, NotificationsSaved, PushConfig, PushConfigInput, PushTestResult, WebPushInfo, WebPushSubscribeInput, WebPushSubscriptionView } from "../notify/config.ts";
import { arrayOf, bool, decodeWith, int, literal, nullable, optional, shape, str } from "./decode.ts";
import type { Transport } from "./transport.ts";

// ---------------------------------------------------------------- decoders (Transport.decoded)

/**
 * The config as the launcher sends it: a phone (no admin) gets `server` and `topic` as null
 * (control server.mjs `phoneView`: a revoked phone must not keep listening). Read as "" here, so
 * the type holds and a phone's Settings never trims a null.
 */
type WireConfig = Omit<PushConfig, "server" | "topic"> & { readonly server: string | null; readonly topic: string | null };
const isWireConfig = shape<WireConfig>()({
  version: literal(1),
  enabled: bool,
  server: nullable(str),
  topic: nullable(str),
  allowPrivateNetwork: bool,
  privacy: literal("summary", "title-only"),
  events: shape<PushConfig["events"]>()({ needsYou: bool, routineDone: bool, failed: bool, limits: bool, replyReady: bool, reminders: optional(bool) }),
  quietHours: shape<PushConfig["quietHours"]>()({ enabled: bool, start: str, end: str, timeZone: nullable(str) }),
  maxPerBotPerHour: int,
  clickOrigin: nullable(str),
  mutedBots: arrayOf(str),
});
const isSubscription = shape<WebPushSubscriptionView>()({ id: str, label: str, endpointHost: str, createdAt: str, lastOkAt: nullable(str), lastError: nullable(str) });
type WireInfo = Omit<NotificationsInfo, "config"> & { readonly config: WireConfig };
const infoFields = {
  config: isWireConfig,
  tokenSet: bool,
  configured: bool,
  worker: shape<NotificationsInfo["worker"]>()({
    state: literal("off", "starting", "running", "reconnecting", "unavailable", "not-managed"),
    detail: nullable(str),
    since: nullable(str),
  }),
  lastSent: nullable(shape<NonNullable<NotificationsInfo["lastSent"]>>()({ at: str, ok: bool, error: nullable(str), test: bool })),
  counts: shape<NotificationsInfo["counts"]>()({ sentLastDay: int, suppressedLastDay: int }),
  protection: shape<NotificationsInfo["protection"]>()({ ok: bool, uncovered: arrayOf(str), settings: nullable(str) }),
  server: nullable(shape<NonNullable<NotificationsInfo["server"]>>()({ host: str, private: bool })),
  defaultClickOrigin: nullable(str),
  problems: arrayOf(str),
  webPush: optional(shape<WebPushInfo>()({ vapidPublicKey: nullable(str), subscriptions: arrayOf(isSubscription) })),
};
const isWireInfo = shape<WireInfo>()(infoFields);
const isWireSaved = shape<Omit<NotificationsSaved, "config"> & { readonly config: WireConfig }>()({ ...infoFields, warning: nullable(str), tokenCleared: optional(bool) });
const config = (wire: WireConfig): PushConfig => ({ ...wire, server: wire.server ?? "", topic: wire.topic ?? "" });
const testResult = decodeWith(shape<PushTestResult>()({ sent: literal(true), status: int }));

const notifications = {
  info: (raw: unknown): NotificationsInfo | null => (isWireInfo(raw) ? { ...raw, config: config(raw.config) } : null),
  saved: (raw: unknown): NotificationsSaved | null => (isWireSaved(raw) ? { ...raw, config: config(raw.config) } : null),
  key: decodeWith(shape<{ readonly vapidPublicKey: string }>()({ vapidPublicKey: str })),
  subscription: decodeWith(isSubscription),
  removed: decodeWith(shape<{ readonly removed: boolean }>()({ removed: bool })),
};

/** The control client's calls for this area (`makeControlClient` composes them). */
export function notificationsCalls({ segment, call, decoded }: Transport) {
  return {
    /** Push notifications (ntfy) as the launcher keeps them: config (never the token), worker state, last delivery. */
    notifications: () => decoded(call("GET", "/v1/notifications"), notifications.info),
    /**
     * Patches the push config (absent fields stay; `token: null` removes the token). The server URL
     * is checked against the SSRF rules: 400 `private_address` (allow servers on your own network),
     * `blocked_address`, `https_required`, `bad_url`; `no_topic` when turning on without a topic.
     */
    saveNotifications: (input: PushConfigInput) => decoded(call("PUT", "/v1/notifications", { json: input }), notifications.saved),
    /** One test push with the saved config (works while push is off); 429 after 5 a minute, 502 when ntfy refuses. */
    testNotification: () => decoded(call("POST", "/v1/notifications/test", { json: {} }), testResult),
    /**
     * Registers this browser's Web Push subscription (its `PushSubscription.toJSON()`): the same
     * endpoint replaces its earlier entry. 400 `push_service_unknown` for a push service the launcher
     * doesn't know, `bad_subscription` for keys that aren't a P-256 point and a 16-byte secret.
     */
    /** The launcher's VAPID public key (the browser's `applicationServerKey`), minted on first use. */
    webPushKey: () => decoded(call("POST", "/v1/notifications/webpush/key", { json: {} }), notifications.key),
    subscribeWebPush: (input: WebPushSubscribeInput) => decoded(call("PUT", "/v1/notifications/webpush/subscriptions", { json: input }), notifications.subscription),
    /** Removes one device's subscription (this browser's, or a device revoked from Settings). */
    unsubscribeWebPush: (id: string) => decoded(call("DELETE", `/v1/notifications/webpush/subscriptions/${segment(id)}`), notifications.removed),
    /** One test push to that device only; 429 after 5 a minute, 502 when its push service refuses. */
    testWebPush: (id: string) => decoded(call("POST", `/v1/notifications/webpush/subscriptions/${segment(id)}/test`, { json: {} }), testResult),
  };
}
