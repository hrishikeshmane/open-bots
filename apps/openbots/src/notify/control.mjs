// The control API's push notification routes (server.mjs):
//
//   GET  /v1/notifications        the config (never the token: `tokenSet`), the worker's state, the
//                                 last delivery, day counts, whether Bots are denied the files
//   PUT  /v1/notifications        a patch (config.mjs `applyNotificationsPatch`); the server URL is
//                                 checked against the SSRF rules when it, the LAN opt-in or
//                                 `enabled` changes; a new server origin removes the saved token
//                                 unless the patch brings one (`tokenCleared`); then the notifier
//                                 reloads (starts or stops)
//   POST /v1/notifications/test   one test push with the saved config (works before turning push
//                                 on), at most 5 a minute
//
// Web Push (webpush.mjs, subscriptions.mjs; docs/hld/phone-loop.md §6):
//
//   POST   /v1/notifications/webpush/key                       the VAPID public key a browser subscribes
//                                                              with (minted on first use)
//   PUT    /v1/notifications/webpush/subscriptions             a browser's PushSubscription (same endpoint:
//                                                              same entry); the worker starts if it was off
//   DELETE /v1/notifications/webpush/subscriptions/:id         revoke one device
//   POST   /v1/notifications/webpush/subscriptions/:id/test    one test push to that device (5 a minute)
//
// `GET /v1/notifications` adds `webPush: { vapidPublicKey, subscriptions }`: never an endpoint or keys.
import { GuardError } from "../control/fsguard.mjs";
import {
  applyNotificationsPatch,
  checkNotificationsProtection,
  launcherLoopbackPorts,
  checkNotificationsServer,
  readNotificationsConfig,
  readNotificationsToken,
  readWorkerStatus,
  refusal,
  serverSummary,
  writeNotifications,
} from "./config.mjs";
import { EgressError } from "./egress.mjs";
import { publishNtfy } from "./ntfy.mjs";
import { readSubscriptions, removeSubscription, subscriptionView, upsertSubscription } from "./subscriptions.mjs";
import { ensureVapidKeys, readVapidKeys, sendWebPush, vapidSigner } from "./webpush.mjs";

const TESTS_PER_MINUTE = 5;
/** Refusals that are the request's fault (a 400), not the server's (a 502). */
const CLIENT_CODES = new Set(["bad_url", "blocked_address", "private_address", "https_required", "no_topic", "push_service_unknown", "bad_subscription"]);
/** Bytes of a subscribe body: an endpoint (≤ 1 KiB), two keys and a label. */
export const MAX_SUBSCRIBE_BODY = 8 * 1024;

/**
 * The Web Push test payload; bot-kit `webPushTestPayload` builds the same (a test checks they agree),
 * without loading bot-kit into the supervisor. `badge: null` leaves the app badge as it is.
 */
export function webPushTestPayload(at) {
  return { v: 1, kind: "test", title: "OpenBots", body: "Test push: your Bots can reach this device.", tag: "test", path: "/settings", badge: null, at, renotify: true, name: null };
}

/**
 * Why remote access turned itself off, in a few fixed words (a push leaves the machine: never a
 * login, a tailnet name or a port's mapping).
 */
export function remoteOffWords(reason) {
  const text = String(reason ?? "");
  if (/funnel/i.test(text)) return "Funnel was turned on for a port it uses.";
  if (/logged in as|tailnet name/i.test(text)) return "Tailscale's login or this computer's name changed.";
  if (/not verified|couldn't be checked|can't be verified/i.test(text)) return "Tailscale couldn't be checked for 25 minutes.";
  return "Tailscale Serve's settings changed.";
}

/** The push when remote access turned itself off (kind "remote"; bot-kit `remoteOffPayload` builds the same). */
export function remoteOffPayload(reason, at) {
  return { v: 1, kind: "remote", title: "Remote access is off", body: `${remoteOffWords(reason)} Your phone can't reach OpenBots until you turn it on again on your computer.`, tag: "remote", path: "/settings", badge: null, at, renotify: true, name: null };
}

export function testMessage(clickOrigin) {
  return {
    title: "OpenBots",
    message: "Test push: your Bots can reach this device.",
    priority: 3,
    tags: ["wave"],
    click: clickOrigin ? `${clickOrigin.replace(/\/+$/, "")}/settings#notifications` : null,
  };
}

/** One per control server: what it alone knows (test sends), and the notifier it may drive. */
export function notificationsRoutes(paths, { notifier = null, defaultClickOrigin = null, extraOrigins = [], ownPorts = () => [], lookup, now = Date.now, sendPush = sendWebPush } = {}) {
  let lastTest = null;
  const testTimes = [];
  const webPushTestTimes = [];
  /** Test pushes this control API sent, per subscription: `{ at, ok, error }`. */
  const webPushTests = new Map();
  const testService = paths.webPushTestService ?? null;
  /** Read per request: `openbots executor setup` or a new pairing may change them while we run. */
  const egress = () => {
    const loopbackPorts = launcherLoopbackPorts(paths, { extraOrigins: [...extraOrigins, ...(defaultClickOrigin ? [defaultClickOrigin] : [])] });
    for (const port of ownPorts()) loopbackPorts.add(port);
    return { ...(lookup ? { lookup } : {}), loopbackPorts };
  };

  function info() {
    const { config, problem } = readNotificationsConfig(paths);
    const token = readNotificationsToken(paths);
    const status = readWorkerStatus(paths);
    const worker =
      notifier !== null
        ? notifier.status()
        : { state: config.enabled ? "not-managed" : "off", detail: config.enabled ? "This control API runs no notifier (a QA sidecar): the launcher's own sends the pushes." : null, since: null };
    const sent = status?.lastSent && typeof status.lastSent.at === "string" ? status.lastSent : null;
    const lastSent = [sent, lastTest].filter(Boolean).toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null;
    return {
      config,
      tokenSet: token.token !== null,
      configured: config.enabled && config.topic !== "",
      worker,
      lastSent,
      counts: status?.counts ?? { sentLastDay: 0, suppressedLastDay: 0 },
      protection: checkNotificationsProtection(paths),
      server: serverSummary(config),
      defaultClickOrigin,
      problems: [problem, token.problem].filter(Boolean),
      webPush: webPushInfo(status),
    };
  }

  /** Each subscription's newest result: the worker's last push (status.json) or this API's last test. */
  function webPushInfo(status = readWorkerStatus(paths)) {
    let vapidPublicKey = null;
    try {
      vapidPublicKey = readVapidKeys(paths)?.publicKey ?? null;
    } catch {
      vapidPublicKey = null;
    }
    const worker = status?.webPush && typeof status.webPush === "object" ? status.webPush : {};
    const subscriptions = readSubscriptions(paths).map((entry) => {
      const fromWorker = worker[entry.id] ?? null;
      const fromTest = webPushTests.get(entry.id) ?? null;
      const lastOkAt = [fromWorker?.lastOkAt, fromTest?.ok ? fromTest.at : null].filter((value) => typeof value === "string").toSorted().at(-1) ?? null;
      const errorAt = [fromWorker?.lastErrorAt, fromTest && !fromTest.ok ? fromTest.at : null].filter((value) => typeof value === "string").toSorted().at(-1) ?? null;
      // An error older than the last success is history.
      const lastError = errorAt !== null && (lastOkAt === null || errorAt > lastOkAt) ? (fromTest && !fromTest.ok && fromTest.at === errorAt ? fromTest.error : (fromWorker?.lastError ?? null)) : null;
      return subscriptionView(entry, { lastOkAt, lastError });
    });
    return { vapidPublicKey, subscriptions };
  }

  /** The key a browser subscribes with (`applicationServerKey`), minted 0600 on first use. */
  function webPushKey() {
    return { vapidPublicKey: ensureVapidKeys(paths, { now }).publicKey };
  }

  /** The device a subscription belongs to (null: the computer's), or undefined when there's none. */
  function subscriptionOwner(id) {
    const entry = readSubscriptions(paths).find((candidate) => candidate.id === id);
    return entry === undefined ? undefined : (entry.deviceId ?? null);
  }

  /** A phone may remove or test only its own subscription (404 otherwise, as if it weren't there). */
  function assertOwnSubscription(id, deviceId) {
    if (deviceId === null) return;
    if (subscriptionOwner(id) !== deviceId) throw new GuardError(404, "no such device", "no_subscription");
  }

  function subscribe(body, { deviceId = null } = {}) {
    // Subscribing with a key we don't have would make a subscription no push can use.
    if (readVapidKeys(paths) === null) throw new GuardError(409, "ask for the push key first (POST /v1/notifications/webpush/key)", "no_key");
    const entry = upsertSubscription(paths, body, { testService, loopbackPorts: egress().loopbackPorts, now, deviceId });
    notifier?.reload();
    const view = webPushInfo().subscriptions.find((candidate) => candidate.id === entry.id);
    return view ?? subscriptionView(entry);
  }

  function unsubscribe(id) {
    const removed = removeSubscription(paths, id);
    webPushTests.delete(id);
    if (removed) notifier?.reload();
    return { removed };
  }

  async function testWebPush(id) {
    const at = now();
    while (webPushTestTimes.length > 0 && at - webPushTestTimes[0] > 60_000) webPushTestTimes.shift();
    if (webPushTestTimes.length >= TESTS_PER_MINUTE) throw new GuardError(429, "too many test pushes; wait a minute", "rate_limited");
    const subscription = readSubscriptions(paths).find((entry) => entry.id === id);
    if (!subscription) throw new GuardError(404, "no such device", "no_subscription");
    const keys = readVapidKeys(paths);
    if (keys === null) throw new GuardError(409, "no push key yet", "no_key");
    webPushTestTimes.push(at);
    const iso = new Date(at).toISOString();
    const payload = Buffer.from(JSON.stringify(webPushTestPayload(iso)));
    try {
      const result = await sendPush(subscription, payload, { sign: vapidSigner(keys, { now }), ttl: 600, urgency: "normal", testService, ...egress() });
      webPushTests.set(id, { at: iso, ok: true, error: null });
      return { sent: true, status: result.status };
    } catch (error) {
      if (!(error instanceof EgressError)) throw error;
      webPushTests.set(id, { at: iso, ok: false, error: error.message });
      if (error.code === "push_gone") {
        removeSubscription(paths, id);
        webPushTests.delete(id);
        notifier?.reload();
        throw refusal(410, `${error.message}; the device was removed: turn pushes on again there`, error);
      }
      throw refusal(CLIENT_CODES.has(error.code) ? 400 : 502, error.message, error);
    }
  }

  async function update(body) {
    const current = readNotificationsConfig(paths).config;
    const { config, token, serverOriginChanged } = applyNotificationsPatch(current, body);
    const serverChanged = config.server !== current.server || config.allowPrivateNetwork !== current.allowPrivateNetwork || (config.enabled && !current.enabled);
    const check = serverChanged ? await checkNotificationsServer(config, egress()) : null;
    // A token is for the server it was given for: a new server origin drops it unless a new one came with it.
    const hadToken = readNotificationsToken(paths).token !== null;
    writeNotifications(paths, config, token);
    notifier?.reload();
    const tokenCleared = serverOriginChanged && hadToken && body.token === undefined;
    const warnings = [check?.warning, tokenCleared ? "The saved access token was removed because the server changed; enter it again if the new server needs one." : null].filter(Boolean);
    return { ...info(), warning: warnings.length > 0 ? warnings.join(" ") : null, tokenCleared };
  }

  async function test() {
    const at = now();
    while (testTimes.length > 0 && at - testTimes[0] > 60_000) testTimes.shift();
    if (testTimes.length >= TESTS_PER_MINUTE) throw new GuardError(429, "too many test pushes; wait a minute", "rate_limited");
    const { config } = readNotificationsConfig(paths);
    if (config.topic === "") throw new GuardError(409, "set a topic first", "no_topic");
    testTimes.push(at);
    const { token } = readNotificationsToken(paths);
    try {
      const result = await publishNtfy(config, token, testMessage(config.clickOrigin ?? defaultClickOrigin), egress());
      lastTest = { at: new Date(now()).toISOString(), ok: true, error: null, test: true };
      return { sent: true, status: result.status };
    } catch (error) {
      if (!(error instanceof EgressError)) throw error;
      lastTest = { at: new Date(now()).toISOString(), ok: false, error: error.message, test: true };
      throw refusal(CLIENT_CODES.has(error.code) ? 400 : 502, error.message, error);
    }
  }

  /**
   * Remote access turned itself off (drift, or not verified for 25 minutes): one push to every
   * browser subscribed to Web Push, and to ntfy when it's on. A security notice: quiet hours and the
   * per-Bot limits don't hold it back. Best effort; returns how many went out.
   */
  async function remoteOffPush(reason) {
    const at = new Date(now()).toISOString();
    let sent = 0;
    const keys = readVapidKeys(paths);
    if (keys !== null) {
      const payload = Buffer.from(JSON.stringify(remoteOffPayload(reason, at)));
      for (const subscription of readSubscriptions(paths)) {
        try {
          await sendPush(subscription, payload, { sign: vapidSigner(keys, { now }), ttl: 86_400, urgency: "high", testService, ...egress() });
          sent += 1;
        } catch (error) {
          if (error?.code === "push_gone") removeSubscription(paths, subscription.id);
        }
      }
    }
    const { config } = readNotificationsConfig(paths);
    if (config.enabled && config.topic !== "") {
      const { token } = readNotificationsToken(paths);
      const click = config.clickOrigin ?? defaultClickOrigin;
      const words = remoteOffPayload(reason, at);
      try {
        await publishNtfy(config, token, { title: words.title, message: words.body, priority: 4, tags: ["warning"], click: click ? `${click.replace(/\/+$/, "")}/settings` : null }, egress());
        sent += 1;
      } catch {
        // best effort: the launcher's log and Settings say it too
      }
    }
    return sent;
  }

  return { info, update, test, webPushKey, subscribe, unsubscribe, testWebPush, subscriptionOwner, assertOwnSubscription, remoteOffPush };
}
