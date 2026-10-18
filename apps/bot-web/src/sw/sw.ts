/**
 * The installable app's service worker (docs/hld/phone-loop.md §5.2, §6.6). Built by the
 * `openbots:service-worker` plugin in vite.config.ts as `dist/sw.js` (scope `/`), with its
 * precache list and build id injected; registered only when the launcher's /openbots.json says
 * `serviceWorker: true` (lib/pwa.ts). It holds no credential, never touches another origin's
 * requests, and never caches an API answer. Its decisions are in routes.ts.
 */
import {
  ASSET_CACHE,
  ASSET_CACHE_MAX,
  LAST_OPEN_KEY,
  META_CACHE,
  NAVIGATE_TIMEOUT_MS,
  notificationFromPayload,
  pushPath,
  SHELL_CACHE_PREFIX,
  swStrategy,
} from "./routes";

// ---- the worker globals this file uses (the app's tsconfig has the DOM lib, not WebWorker) ----
interface ExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}
interface FetchEvent extends ExtendableEvent {
  readonly request: Request;
  respondWith(response: Response | Promise<Response>): void;
}
interface PushMessageData {
  json(): unknown;
  text(): string;
}
interface PushEvent extends ExtendableEvent {
  readonly data: PushMessageData | null;
}
interface NotificationEvent extends ExtendableEvent {
  readonly notification: Notification;
}
interface WindowClient {
  readonly url: string;
  focus(): Promise<WindowClient>;
  postMessage(message: unknown): void;
}
interface WorkerGlobal {
  readonly location: Location;
  readonly registration: ServiceWorkerRegistration;
  readonly clients: {
    matchAll(options: { type: "window"; includeUncontrolled?: boolean }): Promise<ReadonlyArray<WindowClient>>;
    openWindow(url: string): Promise<WindowClient | null>;
    claim(): Promise<void>;
  };
  readonly navigator: Navigator & { setAppBadge?: (count?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  skipWaiting(): Promise<void>;
  addEventListener(type: string, listener: (event: never) => void): void;
}
declare const self: WorkerGlobal;

/** Injected by the build: `{ buildId, precache: ["/index.html", "/assets/…", …] }`. */
const MANIFEST = "__OPENBOTS_SW_MANIFEST__" as unknown as { readonly buildId: string; readonly precache: ReadonlyArray<string> };
const SHELL_CACHE = `${SHELL_CACHE_PREFIX}${MANIFEST.buildId}`;
const ORIGIN = self.location.origin;

self.addEventListener("install", (event: ExtendableEvent) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(MANIFEST.precache.map((path) => new Request(path, { cache: "reload" })));
      // An update waits while a window is open (its chat may still load a chunk of the old build,
      // and the page offers "Update ready · Reload"); with none open there is nothing to interrupt.
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (windows.length === 0) await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event: ExtendableEvent) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith(SHELL_CACHE_PREFIX) && key !== SHELL_CACHE) await caches.delete(key);
      await trimAssets();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event: MessageEvent) => {
  if ((event.data as { type?: unknown } | null)?.type === "skip-waiting") void self.skipWaiting();
});

async function trimAssets() {
  const cache = await caches.open(ASSET_CACHE);
  const keys = await cache.keys();
  for (const request of keys.slice(0, Math.max(0, keys.length - ASSET_CACHE_MAX))) await cache.delete(request);
}

function timeout(ms: number): Promise<never> {
  return new Promise((_resolve, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

async function navigate(request: Request): Promise<Response> {
  try {
    const response = await Promise.race([fetch(request), timeout(NAVIGATE_TIMEOUT_MS)]);
    if (response.ok || response.status < 500) return response;
    throw new Error(`status ${response.status}`);
  } catch {
    // The computer doesn't answer: the app opens anyway and says why (lib/reach.ts).
    const shell = await caches.match("/index.html", { cacheName: SHELL_CACHE });
    return shell ?? Response.error();
  }
}

async function asset(request: Request): Promise<Response> {
  const cached = (await caches.match(request, { cacheName: SHELL_CACHE })) ?? (await caches.match(request, { cacheName: ASSET_CACHE }));
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    const copy = response.clone();
    void caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
}

async function config(request: Request): Promise<Response> {
  try {
    const response = await fetch(request, { cache: "no-store" });
    if (response.ok) {
      const copy = response.clone();
      void caches.open(META_CACHE).then((cache) => cache.put("/openbots.json", copy));
    }
    return response;
  } catch {
    return (await caches.match("/openbots.json", { cacheName: META_CACHE })) ?? Response.error();
  }
}

async function probe(request: Request): Promise<Response> {
  try {
    return await fetch(request, { cache: "no-store" });
  } catch {
    return new Response('{"reachable":false}', { status: 503, headers: { "content-type": "application/json", "x-openbots-offline": "1" } });
  }
}

self.addEventListener("fetch", (event: FetchEvent) => {
  const { request } = event;
  switch (swStrategy({ url: request.url, method: request.method, mode: request.mode }, ORIGIN)) {
    case "navigate":
      return event.respondWith(navigate(request));
    case "asset":
      return event.respondWith(asset(request));
    case "config":
      return event.respondWith(config(request));
    case "probe":
      return event.respondWith(probe(request));
    default:
      return;
  }
});

self.addEventListener("push", (event: PushEvent) => {
  let data: unknown = null;
  try {
    data = event.data?.json() ?? null;
  } catch {
    data = null;
  }
  const shown = notificationFromPayload(data);
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(shown.title, shown.options as NotificationOptions);
      if (shown.badge !== null) {
        if (shown.badge > 0) await self.navigator.setAppBadge?.(shown.badge).catch(() => undefined);
        else await self.navigator.clearAppBadge?.().catch(() => undefined);
      }
    })(),
  );
});

self.addEventListener("notificationclick", (event: NotificationEvent) => {
  event.notification.close();
  const data = (event.notification.data ?? {}) as { path?: unknown; name?: unknown; kind?: unknown; at?: unknown };
  const path = pushPath(data.path);
  event.waitUntil(
    (async () => {
      // What opened the app, for the page's "<Bot> is waiting on your computer" when it can't reach it.
      const note = { path, name: typeof data.name === "string" ? data.name : null, kind: typeof data.kind === "string" ? data.kind : null, at: typeof data.at === "string" ? data.at : null, openedAt: Date.now() };
      await caches
        .open(META_CACHE)
        .then((cache) => cache.put(LAST_OPEN_KEY, new Response(JSON.stringify(note), { headers: { "content-type": "application/json" } })))
        .catch(() => undefined);
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const same = windows.find((client) => new URL(client.url).origin === ORIGIN);
      if (same) {
        // Focus can be refused (no user activation on some platforms): the app still navigates.
        await same.focus().catch(() => undefined);
        same.postMessage({ type: "openbots:open", path });
        return;
      }
      await self.clients.openWindow(path);
    })(),
  );
});

self.addEventListener("pushsubscriptionchange", (event: ExtendableEvent) => {
  // The browser replaced the subscription: the page registers the new one when it next opens
  // (lib/webpush.ts). The worker holds no credential to do it here.
  event.waitUntil(
    caches
      .open(META_CACHE)
      .then((cache) => cache.put("/__openbots/resubscribe", new Response("1")))
      .catch(() => undefined),
  );
});
