/**
 * `~/lib/webpush`: this browser's Web Push subscription (docs/hld/phone-loop.md §6.5). The
 * launcher sends the pushes (never this page, never a Bot); this file subscribes the browser with
 * the launcher's VAPID key and registers the subscription through the control API, per paired
 * server. Which launcher entry is this browser's is remembered here (localStorage
 * `openbots:webpush:v1`, `{ [environmentId]: { id, endpoint } }`), so Settings can say "This
 * device" and turn it off.
 *
 *   deviceSupport()              why this browser can't get pushes, or "ok" (pure inputs: pushSupport)
 *   usePushPermission()          this browser's notification permission, live: `permissions.query` and
 *                                its `change` event, else a fresh read on focus (tests inject a source)
 *   useDevicePush(info)          this browser's state against the launcher's list
 *   enableDevicePush()           the permission prompt (from a tap), the subscription, the launcher's entry
 *   disableDevicePush()          unsubscribe here, and remove the entry
 *   removeDevice(id)             revoke another device's pushes (Settings' device list)
 *   syncDevicePush(info)         at start: a key the launcher rotated, or an entry it dropped, re-registers
 *   botPushRow(…)                what a Bot's Notifications switch does here (mute it, or set this device up)
 */
import type { NotificationsInfo, WebPushSubscriptionView } from "@open-bots/bot-kit/notify";
import { useSyncExternalStore } from "react";

import { launcherControlClient, readLauncherControl } from "../connection/control";
import { readyRegistration, serviceWorkerState, type ServiceWorkerState } from "./pwa";
import { refreshPush } from "./push";

const STORAGE_KEY = "openbots:webpush:v1";
type Entries = Readonly<Record<string, { readonly id: string; readonly endpoint: string }>>;
const listeners = new Set<() => void>();
let cached: { raw: string | null; value: Entries } = { raw: null, value: {} };

function readEntries(): Entries {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === cached.raw) return cached.value;
  const value: Record<string, { id: string; endpoint: string }> = {};
  try {
    const parsed = raw === null ? null : (JSON.parse(raw) as Record<string, { id?: unknown; endpoint?: unknown }>);
    for (const [environmentId, entry] of Object.entries(parsed ?? {})) {
      if (typeof entry?.id === "string" && typeof entry.endpoint === "string") value[environmentId] = { id: entry.id, endpoint: entry.endpoint };
    }
  } catch {
    // corrupt: none
  }
  cached = { raw, value };
  return value;
}

function writeEntry(environmentId: string, entry: { readonly id: string; readonly endpoint: string } | null) {
  const { [environmentId]: _previous, ...rest } = readEntries();
  const next = entry === null ? rest : { ...rest, [environmentId]: entry };
  try {
    if (Object.keys(next).length === 0) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // private mode: Settings still works for this tab
  }
  for (const listener of listeners) listener();
}

/** Why this browser can't get pushes. */
export type DeviceSupport = "ok" | "unsupported" | "ios-install" | "insecure" | "worker-off" | "dev" | "denied";

/** Pure: the support state from what the browser and the launcher say (deviceSupport reads them). */
export function pushSupport(input: {
  readonly hasPush: boolean;
  readonly secure: boolean;
  readonly ios: boolean;
  readonly standalone: boolean;
  readonly worker: ServiceWorkerState;
  readonly permission: NotificationPermission | "unsupported";
}): DeviceSupport {
  if (!input.secure) return "insecure";
  if (input.ios && !input.standalone) return "ios-install";
  if (!input.hasPush || input.permission === "unsupported" || input.worker === "unsupported") return "unsupported";
  if (input.worker === "dev") return "dev";
  if (input.worker === "off" || input.worker === "insecure") return "worker-off";
  if (input.permission === "denied") return "denied";
  return "ok";
}

/**
 * A Bot's Notifications switch (Bot settings › Notifications), from what the launcher and this
 * browser say. With pushes going somewhere (ntfy, or any device), the switch mutes or unmutes the
 * Bot. Without, it starts this browser's own push set-up right there when it can (`set-up-here`),
 * else the row says why and links to the one control that can (`set-up-elsewhere`).
 */
export type BotPushRow =
  | { readonly kind: "loading" }
  | { readonly kind: "delivering"; readonly on: boolean; readonly via: "phone" | "devices" }
  | { readonly kind: "set-up-here" }
  | { readonly kind: "set-up-elsewhere"; readonly why: Exclude<DeviceSupport, "ok"> | "old-launcher" | "unread" };

export function botPushRow(input: { readonly info: NotificationsInfo | null; readonly loading: boolean; readonly support: DeviceSupport; readonly on: (info: NotificationsInfo) => boolean }): BotPushRow {
  const { info } = input;
  if (info === null) return input.loading ? { kind: "loading" } : { kind: "set-up-elsewhere", why: "unread" };
  if (info.configured || (info.webPush?.subscriptions.length ?? 0) > 0) return { kind: "delivering", on: input.on(info), via: info.configured ? "phone" : "devices" };
  if (info.webPush === undefined) return { kind: "set-up-elsewhere", why: "old-launcher" };
  return input.support === "ok" ? { kind: "set-up-here" } : { kind: "set-up-elsewhere", why: input.support };
}

/** This browser's notification permission, as `Notification.permission` names it. */
export type PushPermission = NotificationPermission | "unsupported";

/** Where the live permission is read from: the browser's, or a test's. */
export interface PermissionSource {
  readonly read: () => PushPermission;
  readonly subscribe: (onChange: () => void) => () => void;
}

const fromState = (state: PermissionState): NotificationPermission => (state === "prompt" ? "default" : state);

/**
 * The browser's permission, shared by every reader: one `permissions.query({ name: "notifications" })`
 * and its `change` event, so allowing or blocking in the browser's own settings shows at once. Where
 * that query is missing (or refused), a focus or a return to the tab reads `Notification.permission`
 * again: that is when it can have changed.
 */
export function browserPermissionSource(win: Window & typeof globalThis = window): PermissionSource & { readonly refresh: () => void; readonly start: () => void } {
  const listeners = new Set<() => void>();
  let status: PermissionStatus | null = null;
  let started = false;
  let last: PushPermission | null = null;
  const read = (): PushPermission => {
    if (typeof win.Notification === "undefined") return "unsupported";
    return status === null ? win.Notification.permission : fromState(status.state);
  };
  const changed = () => {
    const next = read();
    if (next === last) return;
    last = next;
    for (const listener of listeners) listener();
  };
  const start = () => {
    if (started) return;
    started = true;
    last = read();
    win.addEventListener("focus", changed);
    win.document.addEventListener("visibilitychange", changed);
    void win.navigator.permissions
      ?.query({ name: "notifications" })
      .then((result) => {
        status = result;
        result.addEventListener("change", changed);
        changed();
      })
      .catch(() => undefined);
  };
  return {
    read,
    subscribe: (listener) => {
      start();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: changed,
    start,
  };
}

let shared: ReturnType<typeof browserPermissionSource> | null = null;
const browserPermission = () => (shared ??= browserPermissionSource());

/**
 * The permission now, for a reader that doesn't re-render on its own (deviceSupport's default). The
 * query starts on the first read, and from then on its state is the browser's live answer: where
 * `Notification.permission` lags or never moves (a headless browser keeps it at "denied"), the
 * Permissions API still reports what the browser's settings say.
 */
export function currentPermission(): PushPermission {
  if (typeof window === "undefined") return "unsupported";
  const source = browserPermission();
  source.start();
  return source.read();
}

/** This browser's notification permission, kept current (no reload). A test passes its own source. */
export function usePushPermission(source?: PermissionSource): PushPermission {
  const from = source ?? (typeof window === "undefined" ? null : browserPermission());
  return useSyncExternalStore(
    from?.subscribe ?? noSubscribe,
    from?.read ?? unsupported,
    unsupported,
  );
}
const noSubscribe = () => () => undefined;
const unsupported = (): PushPermission => "unsupported";

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** `permission`: the live one (usePushPermission), so a change in the browser's settings shows at once. */
export function deviceSupport(worker: ServiceWorkerState = serviceWorkerState(), permission?: PushPermission): DeviceSupport {
  if (typeof window === "undefined") return "unsupported";
  return pushSupport({
    hasPush: "PushManager" in window && "serviceWorker" in navigator,
    secure: window.isSecureContext,
    ios: isIos(),
    standalone: window.matchMedia?.("(display-mode: standalone)").matches === true || (navigator as { standalone?: boolean }).standalone === true,
    worker,
    permission: permission ?? currentPermission(),
  });
}

/** "Chrome on Android", from the user agent: what Settings lists this device as (the user can't rename it yet). */
export function deviceLabel(userAgent: string): string {
  const browser = /Edg\//.test(userAgent)
    ? "Edge"
    : /SamsungBrowser\//.test(userAgent)
      ? "Samsung Internet"
      : /Firefox\/|FxiOS\//.test(userAgent)
        ? "Firefox"
        : /Chrome\/|CriOS\//.test(userAgent)
          ? "Chrome"
          : /Safari\//.test(userAgent)
            ? "Safari"
            : "A browser";
  const os = /Android/.test(userAgent) ? "Android" : /iPhone|iPod/.test(userAgent) ? "iPhone" : /iPad/.test(userAgent) ? "iPad" : /Mac OS X|Macintosh/.test(userAgent) ? "Mac" : /Windows/.test(userAgent) ? "Windows" : /CrOS/.test(userAgent) ? "ChromeOS" : /Linux/.test(userAgent) ? "Linux" : null;
  return os === null ? browser : `${browser} on ${os}`;
}

const toBytes = (b64url: string) => {
  const base64 = b64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64url.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
};
const sameKey = (key: ArrayBuffer | null | undefined, b64url: string) => {
  if (!key) return false;
  const a = new Uint8Array(key);
  const b = toBytes(b64url);
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
};

export type DeviceResult = { readonly ok: true } | { readonly ok: false; readonly error: string; readonly code?: string };

/** Turns pushes on for this browser. Call it from a tap: the permission prompt needs one (iOS above all). */
/**
 * The browser's push service refused the sign-up. Its own words ("Registration failed - push service
 * error", a DOMException's name) say nothing a person can act on: what happened, and what to try.
 */
export function subscribeRefusal(error: unknown): string {
  const blocked = error instanceof Error && error.name === "NotAllowedError";
  return blocked
    ? "The browser blocked notifications for this site: allow them in its site settings, then try again."
    : "This browser's push service didn't take the sign-up. Try again in a moment; if it keeps failing, check that the browser allows push messaging.";
}

export async function enableDevicePush(): Promise<DeviceResult> {
  const control = readLauncherControl();
  const client = launcherControlClient(control);
  if (control === null || client === null) return { ok: false, error: "Connect this browser again first." };
  if (typeof Notification === "undefined") return { ok: false, error: "This browser has no notifications." };
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  // Some browsers fire no `change` for the answer to our own prompt.
  browserPermission().refresh();
  if (permission !== "granted") return { ok: false, error: permission === "denied" ? "The browser blocked notifications for this site: allow them in its site settings." : "Notifications weren't allowed." };
  const registration = await readyRegistration();
  if (registration === null) return { ok: false, error: "The offline app isn't running here, and pushes need it." };
  const key = await client.webPushKey();
  if (!key.ok) return { ok: false, error: key.error, ...(key.code ? { code: key.code } : {}) };
  let subscription = await registration.pushManager.getSubscription();
  if (subscription !== null && !sameKey(subscription.options.applicationServerKey, key.value.vapidPublicKey)) {
    await subscription.unsubscribe().catch(() => false);
    subscription = null;
  }
  try {
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key.value.vapidPublicKey) });
  } catch (error) {
    return { ok: false, error: subscribeRefusal(error) };
  }
  const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string }; expirationTime?: number | null };
  const saved = await client.subscribeWebPush({ endpoint: json.endpoint ?? "", keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" }, label: deviceLabel(navigator.userAgent) });
  if (!saved.ok) {
    await subscription.unsubscribe().catch(() => false);
    return { ok: false, error: saved.error, ...(saved.code ? { code: saved.code } : {}) };
  }
  writeEntry(control.environmentId, { id: saved.value.id, endpoint: subscription.endpoint });
  await refreshPush();
  return { ok: true };
}

/** Turns pushes off for this browser: unsubscribes here and removes the launcher's entry. */
export async function disableDevicePush(): Promise<DeviceResult> {
  const control = readLauncherControl();
  const client = launcherControlClient(control);
  const mine = control === null ? undefined : readEntries()[control.environmentId];
  const registration = await readyRegistration(3000);
  await (await registration?.pushManager.getSubscription())?.unsubscribe().catch(() => false);
  if (control !== null) writeEntry(control.environmentId, null);
  if (client !== null && mine) {
    const removed = await client.unsubscribeWebPush(mine.id);
    if (!removed.ok && removed.status !== 404) return { ok: false, error: removed.error };
  }
  await refreshPush();
  return { ok: true };
}

/** Revokes one device's pushes (another phone or browser): its next push goes nowhere. */
export async function removeDevice(id: string): Promise<DeviceResult> {
  const client = launcherControlClient();
  if (client === null) return { ok: false, error: "Connect this browser again first." };
  const removed = await client.unsubscribeWebPush(id);
  if (!removed.ok && removed.status !== 404) return { ok: false, error: removed.error };
  const control = readLauncherControl();
  if (control !== null && readEntries()[control.environmentId]?.id === id) writeEntry(control.environmentId, null);
  await refreshPush();
  return { ok: true };
}

/** One test push to this browser. */
export async function testDevicePush(id: string): Promise<DeviceResult> {
  const client = launcherControlClient();
  if (client === null) return { ok: false, error: "Connect this browser again first." };
  const result = await client.testWebPush(id);
  await refreshPush();
  return result.ok ? { ok: true } : { ok: false, error: result.error, ...(result.code ? { code: result.code } : {}) };
}

/** This browser's entry in the launcher's list (by the id it registered), or null. */
export function thisDevice(info: NotificationsInfo | null): WebPushSubscriptionView | null {
  const control = readLauncherControl();
  const mine = control === null ? undefined : readEntries()[control.environmentId];
  if (!mine || !info?.webPush) return null;
  return info.webPush.subscriptions.find((entry) => entry.id === mine.id) ?? null;
}

/** Re-renders when this browser's remembered entry changes. */
export function useDeviceEntry(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => {
      const control = readLauncherControl();
      return control === null ? null : (readEntries()[control.environmentId]?.id ?? null);
    },
    () => null,
  );
}

/**
 * At start (and when Settings opens). A device the launcher no longer lists (revoked from another
 * device, or a push service said it was gone) stays off: its subscription is dropped here too, so
 * a revoke sticks. A listed one whose subscription the browser replaced, or that was made with
 * another key, is registered again (the browser still allows notifications).
 */
export async function syncDevicePush(info: NotificationsInfo | null): Promise<void> {
  const control = readLauncherControl();
  if (control === null || !info?.webPush) return;
  const mine = readEntries()[control.environmentId];
  if (!mine) return;
  const registration = await readyRegistration(3000);
  const subscription = await registration?.pushManager.getSubscription();
  if (!info.webPush.subscriptions.some((entry) => entry.id === mine.id)) {
    await subscription?.unsubscribe().catch(() => false);
    writeEntry(control.environmentId, null);
    return;
  }
  const current = subscription && info.webPush.vapidPublicKey !== null && sameKey(subscription.options.applicationServerKey, info.webPush.vapidPublicKey) && subscription.endpoint === mine.endpoint;
  if (current) return;
  if (typeof Notification !== "undefined" && Notification.permission === "granted") await enableDevicePush();
}
