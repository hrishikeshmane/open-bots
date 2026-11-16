import { describe, expect, it } from "vite-plus/test";

import type { NotificationsInfo } from "@open-bots/bot-kit/notify";

import { botPushRow, deviceLabel, pushSupport } from "./webpush";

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
