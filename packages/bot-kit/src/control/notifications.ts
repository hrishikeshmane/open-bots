/** Push notifications: ntfy and Web Push (`/v1/notifications`). */
import type { NotificationsInfo, NotificationsSaved, PushConfigInput, PushTestResult, WebPushSubscribeInput, WebPushSubscriptionView } from "../notify/config.ts";
import type { Transport } from "./transport.ts";

/** The control client's calls for this area (`makeControlClient` composes them). */
export function notificationsCalls({ segment, call, cast }: Transport) {
  return {
    /** Push notifications (ntfy) as the launcher keeps them: config (never the token), worker state, last delivery. */
    notifications: () => cast<NotificationsInfo>("GET", "/v1/notifications"),
    /**
     * Patches the push config (absent fields stay; `token: null` removes the token). The server URL
     * is checked against the SSRF rules: 400 `private_address` (allow servers on your own network),
     * `blocked_address`, `https_required`, `bad_url`; `no_topic` when turning on without a topic.
     */
    saveNotifications: (input: PushConfigInput) => cast<NotificationsSaved>("PUT", "/v1/notifications", { json: input }),
    /** One test push with the saved config (works while push is off); 429 after 5 a minute, 502 when ntfy refuses. */
    testNotification: () => cast<PushTestResult>("POST", "/v1/notifications/test", { json: {} }),
    /**
     * Registers this browser's Web Push subscription (its `PushSubscription.toJSON()`): the same
     * endpoint replaces its earlier entry. 400 `push_service_unknown` for a push service the launcher
     * doesn't know, `bad_subscription` for keys that aren't a P-256 point and a 16-byte secret.
     */
    /** The launcher's VAPID public key (the browser's `applicationServerKey`), minted on first use. */
    webPushKey: () => cast<{ readonly vapidPublicKey: string }>("POST", "/v1/notifications/webpush/key", { json: {} }),
    subscribeWebPush: (input: WebPushSubscribeInput) => cast<WebPushSubscriptionView>("PUT", "/v1/notifications/webpush/subscriptions", { json: input }),
    /** Removes one device's subscription (this browser's, or a device revoked from Settings). */
    unsubscribeWebPush: (id: string) => cast<{ readonly removed: boolean }>("DELETE", `/v1/notifications/webpush/subscriptions/${segment(id)}`),
    /** One test push to that device only; 429 after 5 a minute, 502 when its push service refuses. */
    testWebPush: (id: string) => cast<PushTestResult>("POST", `/v1/notifications/webpush/subscriptions/${segment(id)}/test`, { json: {} }),
  };
}
