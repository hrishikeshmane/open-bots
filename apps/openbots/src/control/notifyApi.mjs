// Control API routes for push notifications (../notify/: ntfy and Web Push) and presence (which Bot's
// chat a signed-in tab shows). The table, and every check before a handler, are server.mjs's; the
// scopes are scopes.mjs's; what a phone (`push:self`) may change is assertQuieterOnly's, below.
//
//   GET|PUT /v1/notifications                          push via ntfy: config (never the token), worker state;
//                                                      PUT patches (SSRF-checked server), the notifier reloads
//   POST   /v1/notifications/test                      one test push with the saved config (5 a minute)
//   POST   /v1/notifications/webpush/key               the Web Push (VAPID) public key, minted on first use
//   PUT    /v1/notifications/webpush/subscriptions     a browser's push subscription (allowlisted push services only)
//   DELETE /v1/notifications/webpush/subscriptions/:id revoke one device's pushes
//   POST   /v1/notifications/webpush/subscriptions/:id/test  one test push to that device (5 a minute)
//   PUT    /v1/presence {clientId,view,visible,focused,idleMs}  a tab's view (bearer, an allowed Origin, 45 s TTL):
//                                                     no push about a Bot while it is watched, no reminder once seen
import { MAX_NOTIFICATIONS_BODY, readNotificationsConfig } from "../notify/config.mjs";
import { MAX_SUBSCRIBE_BODY } from "../notify/control.mjs";
import { MAX_PRESENCE_BODY } from "../notify/presence.mjs";
import { isNativeClient } from "./devices.mjs";
import { GuardError } from "./fsguard.mjs";
import { LOCAL_ONLY_MESSAGE } from "./scopes.mjs";

/**
 * A phone's notifications patch (`push:self`): quieter or saying less only, against `current`:
 * events turned off, more Bots muted, quiet hours switched on while off, `privacy: "title-only"`,
 * `enabled: false`; never the server, topic, token, click origin or the hourly cap, and nothing
 * that would send more (403 `local_only` otherwise).
 */
export function assertQuieterOnly(body, current) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return;
  const refuse = (what) => {
    throw new GuardError(403, `${LOCAL_ONLY_MESSAGE} (${what})`, "local_only");
  };
  for (const key of Object.keys(body)) {
    const value = body[key];
    if (key === "privacy" && value === "title-only") continue;
    if (key === "enabled" && value === false) continue;
    // Events only turned off (security review: turning one on sends more).
    if (key === "events" && value !== null && typeof value === "object" && !Array.isArray(value) && Object.values(value).every((on) => on === false)) continue;
    // Muting more Bots, never fewer.
    if (key === "mutedBots" && Array.isArray(value) && (current?.mutedBots ?? []).every((slug) => value.includes(slug))) continue;
    // Quiet hours only switched on (with any window) while they are off: a window moved or switched off could send more.
    if (key === "quietHours" && value !== null && typeof value === "object" && current?.quietHours?.enabled !== true && value.enabled === true) continue;
    refuse(key);
  }
}

/** `notifications`: notify/control.mjs notificationsRoutes; `presence`: notify/presence.mjs createPresence. */
export function notifyRoutes({ paths, readJson, notifications, presence }) {
  /** A non-admin's view of the notifications info: no ntfy server or topic, only its own subscription. */
  const phoneView = (info, context) => {
    if (context.can("admin")) return info;
    return {
      ...info,
      config: { ...info.config, server: null, topic: null, clickOrigin: null },
      server: null,
      defaultClickOrigin: null,
      webPush: { ...info.webPush, subscriptions: info.webPush.subscriptions.filter((entry) => notifications.subscriptionOwner(entry.id) === context.deviceId) },
    };
  };
  return [
    // Push notifications (ntfy; notify/): config, worker state, a test push. A phone (no admin) sees
    // neither the ntfy server nor its topic (Fable r1: a revoked phone must not keep listening), and
    // only its own Web Push subscription.
    ["GET", ["v1", "notifications"], (_request, _params, context) => phoneView(notifications.info(), context)],
    ["PUT", ["v1", "notifications"], async (request, _params, context) => {
      const body = await readJson(request, MAX_NOTIFICATIONS_BODY);
      if (!context.can("admin")) assertQuieterOnly(body, readNotificationsConfig(paths).config);
      return phoneView(await notifications.update(body), context);
    }],
    ["POST", ["v1", "notifications", "test"], async (request) => {
      await readJson(request);
      return notifications.test();
    }],
    // Web Push (notify/webpush.mjs): the VAPID key, each browser's subscription, revoke, a test. A
    // phone's subscription carries its device id: it may remove or test only its own.
    ["POST", ["v1", "notifications", "webpush", "key"], async (request) => {
      await readJson(request);
      return notifications.webPushKey();
    }],
    ["PUT", ["v1", "notifications", "webpush", "subscriptions"], async (request, _params, context) => notifications.subscribe(await readJson(request, MAX_SUBSCRIBE_BODY), { deviceId: context.deviceId })],
    ["DELETE", ["v1", "notifications", "webpush", "subscriptions", ":id"], (_request, params, context) => {
      notifications.assertOwnSubscription(params.id, context.deviceId);
      return notifications.unsubscribe(params.id);
    }],
    ["POST", ["v1", "notifications", "webpush", "subscriptions", ":id", "test"], async (request, params, context) => {
      await readJson(request);
      notifications.assertOwnSubscription(params.id, context.deviceId);
      return notifications.testWebPush(params.id);
    }],
    // Presence (notify/presence.mjs): an OpenBots tab says which Bot's chat it shows. The bearer is
    // the control; the route also wants an allowed Origin, which keeps our own scripts out (anyone
    // with the token could send one). A phone's report holds back the push of the moment but never
    // marks a card seen (Fable r1: a device could otherwise silence reminders for everyone).
    ["PUT", ["v1", "presence"], async (request, _params, context) => {
      // The OpenBots app (a native client, devices.mjs) reports too: no Origin, by its own header.
      if (request.headers.origin === undefined && !isNativeClient(request.headers)) throw new GuardError(403, "presence comes only from the OpenBots web app or the OpenBots app", "browser_only");
      return presence.update(await readJson(request, MAX_PRESENCE_BODY), { source: context.deviceId ?? "computer", remote: context.deviceId !== null });
    }],
  ];
}
