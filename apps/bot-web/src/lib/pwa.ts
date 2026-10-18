/**
 * `~/lib/pwa`: the installable app's service worker, from the page's side (docs/hld/phone-loop.md
 * §5.2). The worker (src/sw/sw.ts) is registered only in a production build, in a secure context,
 * and only when the launcher's /openbots.json says `serviceWorker: true` (Fable r1 change 8: the
 * shared dev stack serves a built bundle, and a worker there would fight every QA agent's cache).
 * With the flag off, a worker this origin registered before is removed.
 *
 *   startServiceWorker()      once, at start-up (the pwa feature's overlay)
 *   useUpdateReady()          true while a new build waits ("Update ready · Reload")
 *   applyUpdate()             the waiting worker takes over, then the page reloads once
 *   onWorkerOpen(listener)    a notification the worker focused this window for: the path to open
 *   serviceWorkerState()      for Settings: "on" | "off" (the launcher's flag) | "unsupported" | "insecure" | "dev"
 */
import { useSyncExternalStore } from "react";

import { runtimeConfigReady } from "../connection/runtimeConfig";

export type ServiceWorkerState = "on" | "off" | "unsupported" | "insecure" | "dev" | "starting";

let state: ServiceWorkerState = "starting";
let waiting: ServiceWorker | null = null;
let registration: ServiceWorkerRegistration | null = null;
let reloading = false;
let switched = false;
let started = false;
const listeners = new Set<() => void>();
const openListeners = new Set<(path: string) => void>();

const emit = () => {
  for (const listener of listeners) listener();
};

function setWaiting(next: ServiceWorker | null) {
  if (waiting === next) return;
  waiting = next;
  emit();
}

function setState(next: ServiceWorkerState) {
  if (state === next) return;
  state = next;
  emit();
}

/**
 * The flag is off: this origin's registrations are unregistered and OpenBots' caches deleted here
 * (the kill-switch worker at /sw.js does the same from its side, but an unregistered worker never
 * gets to run it).
 */
async function removeWorkers(): Promise<void> {
  try {
    for (const existing of await navigator.serviceWorker.getRegistrations()) {
      if (new URL(existing.scope).origin === window.location.origin) await existing.unregister();
    }
  } catch {
    // nothing to remove
  }
  try {
    for (const key of await caches.keys()) if (key.startsWith("openbots-")) await caches.delete(key);
  } catch {
    // no Cache Storage here
  }
}

function watch(current: ServiceWorkerRegistration) {
  registration = current;
  if (current.waiting && navigator.serviceWorker.controller) setWaiting(current.waiting);
  current.addEventListener("updatefound", () => {
    const installing = current.installing;
    installing?.addEventListener("statechange", () => {
      // Installed while another worker controls this page: an update, which waits for a tap.
      if (installing.state === "installed" && navigator.serviceWorker.controller) setWaiting(installing);
    });
  });
}

/** Registers (or removes) the worker as the launcher says. Safe to call more than once. */
export async function startServiceWorker(): Promise<void> {
  if (started) return;
  started = true;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return setState("unsupported");
  if (!window.isSecureContext) return setState("insecure");
  const config = await runtimeConfigReady;
  if (!import.meta.env.PROD) {
    setState("dev");
    return removeWorkers();
  }
  if (config.serviceWorker !== true) {
    setState("off");
    return removeWorkers();
  }
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // Only after "Reload": a worker that took over by itself (the first install) changes nothing on screen.
    if (reloading && !switched) {
      switched = true;
      window.location.reload();
    }
  });
  navigator.serviceWorker.addEventListener("message", (event: MessageEvent) => {
    const data = event.data as { type?: unknown; path?: unknown } | null;
    if (data?.type === "openbots:open" && typeof data.path === "string") for (const listener of openListeners) listener(data.path);
  });
  try {
    watch(await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
    setState("on");
  } catch {
    setState("unsupported");
    return;
  }
  // Look for a new build when the app comes back (at most once a minute).
  let checkedAt = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || registration === null || Date.now() - checkedAt < 60_000) return;
    checkedAt = Date.now();
    void registration.update().catch(() => undefined);
  });
}

/**
 * The waiting worker takes over; the page reloads once it controls it. The message goes to the
 * registration's current waiting worker, again each second while nothing switched (a worker the
 * browser stopped may miss the first while it starts); after 5 s the page reloads anyway.
 */
export async function applyUpdate(): Promise<void> {
  reloading = true;
  for (let attempt = 0; attempt < 5 && !switched; attempt += 1) {
    const current = (await navigator.serviceWorker.getRegistration().catch(() => undefined)) ?? registration;
    const next = current?.waiting ?? waiting;
    if (next === null) break;
    next.postMessage({ type: "skip-waiting" });
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (switched) return;
  switched = true;
  window.location.reload();
}

export function useUpdateReady(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => waiting !== null,
    () => false,
  );
}

export function useServiceWorkerState(): ServiceWorkerState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => "starting" as ServiceWorkerState,
  );
}

export function serviceWorkerState(): ServiceWorkerState {
  return state;
}

/** The registration once the worker is on (Web Push needs it), or null. */
export async function readyRegistration(timeoutMs = 10_000): Promise<ServiceWorkerRegistration | null> {
  if (state !== "on" && state !== "starting") return null;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  return Promise.race([navigator.serviceWorker.ready, new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs))]);
}

/** A notification the worker focused this window for: the in-app path it opens (sw.ts checked it). */
export function onWorkerOpen(listener: (path: string) => void): () => void {
  openListeners.add(listener);
  return () => openListeners.delete(listener);
}
