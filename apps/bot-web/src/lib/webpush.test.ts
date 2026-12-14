import { describe, expect, it } from "vite-plus/test";

import type { NotificationsInfo } from "@open-bots/bot-kit/notify";

import { botPushRow, browserPermissionSource, deviceLabel, pushSupport, subscribeRefusal } from "./webpush";

const base = { hasPush: true, secure: true, ios: false, standalone: false, worker: "on", permission: "default" } as const;

describe("pushSupport", () => {
  it("ok when the browser, the address and the launcher's worker allow it", () => {
    expect(pushSupport(base)).toBe("ok");
    expect(pushSupport({ ...base, permission: "granted" })).toBe("ok");
  });
  it("says why not, most basic first", () => {
    expect(pushSupport({ ...base, secure: false })).toBe("insecure");
    expect(pushSupport({ ...base, ios: true })).toBe("ios-install");
    expect(pushSupport({ ...base, ios: true, standalone: true })).toBe("ok");
    expect(pushSupport({ ...base, hasPush: false })).toBe("unsupported");
    expect(pushSupport({ ...base, permission: "unsupported" })).toBe("unsupported");
    expect(pushSupport({ ...base, worker: "dev" })).toBe("dev");
    expect(pushSupport({ ...base, worker: "off" })).toBe("worker-off");
    expect(pushSupport({ ...base, permission: "denied" })).toBe("denied");
  });
});

describe("deviceLabel", () => {
  it("names the browser and the system", () => {
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36")).toBe("Chrome on Android");
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0")).toBe("Edge on Windows");
    expect(deviceLabel("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0")).toBe("Firefox on Linux");
    expect(deviceLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15")).toBe("Safari on Mac");
    expect(deviceLabel("curl/8")).toBe("A browser");
  });
});

describe("a Bot's Notifications switch", () => {
  const info = (more: { configured?: boolean; devices?: number; webPush?: false }) =>
    ({ configured: more.configured ?? false, ...(more.webPush === false ? {} : { webPush: { subscriptions: Array.from({ length: more.devices ?? 0 }, (_, index) => ({ id: `d${index}` })) } }) }) as unknown as NotificationsInfo;
  const row = (value: NotificationsInfo | null, support: Parameters<typeof botPushRow>[0]["support"] = "ok", loading = false) => botPushRow({ info: value, loading, support, on: () => true });

  it("mutes or unmutes the Bot once pushes go somewhere", () => {
    expect(row(info({ configured: true }))).toEqual({ kind: "delivering", on: true, via: "phone" });
    expect(row(info({ devices: 2 }), "denied")).toEqual({ kind: "delivering", on: true, via: "devices" });
    expect(botPushRow({ info: info({ devices: 1 }), loading: false, support: "ok", on: () => false })).toMatchObject({ kind: "delivering", on: false });
  });

  it("sets this browser up right there when it can, and otherwise says why and where", () => {
    expect(row(info({}))).toEqual({ kind: "set-up-here" });
    expect(row(info({}), "ios-install")).toEqual({ kind: "set-up-elsewhere", why: "ios-install" });
    expect(row(info({}), "worker-off")).toEqual({ kind: "set-up-elsewhere", why: "worker-off" });
    expect(row(info({ webPush: false }))).toEqual({ kind: "set-up-elsewhere", why: "old-launcher" });
    expect(row(null, "ok", true)).toEqual({ kind: "loading" });
    expect(row(null)).toEqual({ kind: "set-up-elsewhere", why: "unread" });
  });
});

/** A stand-in window: its Notification, its permissions query (or none), focus and visibility. */
function fakeWindow(options: { readonly permission: NotificationPermission; readonly query: boolean }) {
  const events = new EventTarget();
  const doc = new EventTarget();
  const status = Object.assign(new EventTarget(), { state: options.permission === "default" ? "prompt" : options.permission }) as EventTarget & { state: PermissionState };
  const notification = { permission: options.permission };
  const win = Object.assign(events, {
    Notification: notification,
    document: doc,
    navigator: { permissions: options.query ? { query: async () => status } : undefined },
  });
  return { win: win as unknown as Window & typeof globalThis, status, notification };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("browserPermissionSource", () => {
  it("follows the permissions query's change event (allowed in the browser's settings, no reload)", async () => {
    const { win, status } = fakeWindow({ permission: "default", query: true });
    const source = browserPermissionSource(win);
    let calls = 0;
    source.subscribe(() => (calls += 1));
    await settle();
    expect(source.read()).toBe("default");
    status.state = "granted";
    status.dispatchEvent(new Event("change"));
    expect(source.read()).toBe("granted");
    expect(calls).toBe(1);
    status.state = "denied";
    status.dispatchEvent(new Event("change"));
    expect(source.read()).toBe("denied");
    expect(calls).toBe(2);
  });

  it("reads again on focus where the browser has no query for notifications", async () => {
    const { win, notification } = fakeWindow({ permission: "default", query: false });
    const source = browserPermissionSource(win);
    let calls = 0;
    source.subscribe(() => (calls += 1));
    await settle();
    notification.permission = "granted";
    expect(calls).toBe(0);
    win.dispatchEvent(new Event("focus"));
    expect(source.read()).toBe("granted");
    expect(calls).toBe(1);
    // Nothing changed: no new render.
    win.dispatchEvent(new Event("focus"));
    expect(calls).toBe(1);
  });

  it("says unsupported where there are no notifications at all", () => {
    const { win } = fakeWindow({ permission: "default", query: false });
    (win as unknown as { Notification: undefined }).Notification = undefined;
    expect(browserPermissionSource(win).read()).toBe("unsupported");
  });
});

describe("subscribeRefusal (qa-4 words)", () => {
  it("never shows the push service's own words, and says what to try", () => {
    const service = subscribeRefusal(new DOMException("Registration failed - push service error", "AbortError"));
    expect(service).not.toMatch(/Registration|AbortError|push service error/);
    expect(service).toMatch(/Try again in a moment/);
    expect(subscribeRefusal(new DOMException("Permission denied", "NotAllowedError"))).toMatch(/^The browser blocked notifications for this site: allow them/);
    expect(subscribeRefusal("odd")).toBe(service);
  });
});
