import { describe, expect, it } from "vite-plus/test";

import { checkDecodeCase, clientAnswering, type DecodeCase, without } from "./decode.fixtures.ts";

const config = {
  version: 1,
  enabled: true,
  server: "https://ntfy.sh",
  topic: "t-1",
  allowPrivateNetwork: false,
  privacy: "summary",
  events: { needsYou: true, routineDone: true, failed: true, limits: true, replyReady: false, reminders: true },
  quietHours: { enabled: false, start: "22:00", end: "07:00", timeZone: null },
  maxPerBotPerHour: 6,
  clickOrigin: null,
  mutedBots: [],
};
const subscription = { id: "s1", label: "iPhone", endpointHost: "web.push.apple.com", createdAt: "2026-12-14T00:00:00Z", lastOkAt: null, lastError: null };
const info = {
  config,
  tokenSet: false,
  configured: true,
  worker: { state: "running", detail: null, since: "2026-12-14T00:00:00Z" },
  lastSent: { at: "2026-12-14T00:00:00Z", ok: true, error: null, test: true },
  counts: { sentLastDay: 1, suppressedLastDay: 0 },
  protection: { ok: true, uncovered: [], settings: null },
  server: { host: "ntfy.sh", private: false },
  defaultClickOrigin: null,
  problems: [],
  webPush: { vapidPublicKey: "BK", subscriptions: [subscription] },
};

const cases: ReadonlyArray<DecodeCase> = [
  { route: "GET /v1/notifications", run: (c) => c.notifications(), good: info, bad: [without(info, "worker"), { ...info, config: { ...config, privacy: "full" } }, { ...info, worker: { ...info.worker, state: "dozing" } }, { ...info, lastSent: { at: "x" } }, { ...info, webPush: { vapidPublicKey: null, subscriptions: [without(subscription, "id")] } }] },
  { route: "PUT /v1/notifications", run: (c) => c.saveNotifications({ enabled: true }), good: { ...info, warning: null, tokenCleared: false }, bad: [info, { ...info, warning: null, tokenCleared: "no" }] },
  { route: "POST /v1/notifications/test", run: (c) => c.testNotification(), good: { sent: true, status: 200 }, bad: [{ sent: false, status: 200 }, { sent: true }] },
  { route: "POST /v1/notifications/webpush/key", run: (c) => c.webPushKey(), good: { vapidPublicKey: "BK" }, bad: [{}, { vapidPublicKey: null }] },
  { route: "PUT /v1/notifications/webpush/subscriptions", run: (c) => c.subscribeWebPush({ endpoint: "https://e", keys: { p256dh: "p", auth: "a" } }), good: subscription, bad: [without(subscription, "endpointHost"), { ...subscription, lastOkAt: 1 }] },
  { route: "DELETE /v1/notifications/webpush/subscriptions/:id", run: (c) => c.unsubscribeWebPush("s1"), good: { removed: true }, bad: [{ removed: "yes" }] },
  { route: "POST /v1/notifications/webpush/subscriptions/:id/test", run: (c) => c.testWebPush("s1"), good: { sent: true, status: 201 }, bad: [{ status: 201 }] },
];

describe("push notifications: every answer decoded", () => {
  for (const c of cases) it(c.route, () => checkDecodeCase(c));

  it("reads a phone's view (no ntfy server or topic: the launcher's phoneView sends null) as empty text, so Settings never trims a null", async () => {
    const phone = { ...info, config: { ...config, server: null, topic: null, clickOrigin: null }, server: null };
    const result = await clientAnswering(phone).notifications();
    expect(result.ok && result.value).toEqual({ ...phone, config: { ...phone.config, server: "", topic: "" } });
  });
});
