/**
 * `/openbots.json`, published by whoever serves bot-web: the openbots launcher
 * (prod bundle) or the Vite dev server. It only *suggests* things; nothing is
 * baked into the bundle. Fetched once at start-up.
 *
 *   defaultServerUrl      the T3 server to suggest on the connect page
 *   t3Version             the pinned T3 release
 *   allowAnyBotProvider   true only from a launcher in dev mode (OPEN_BOTS_DEV=1 / --dev):
 *                         Bots may then run on non-bots provider instances, e.g. the fake agent
 *   serviceWorker         the launcher lets bot-web register its offline service worker (lib/pwa.ts):
 *                         on for `openbots start`, off for a dev stack and with --no-service-worker
 *   buildId               which build the launcher serves (a new one: "Update ready")
 *   remote                only on the remote origin (Tailscale Serve, phase C): this computer's three
 *                         remote URLs and its name, from the launcher's remote.json. The app pairs a
 *                         phone with these and nothing a link says (docs/hld/phone-loop.md §7.5).
 *   controlUrl            only on loopback: this computer's launcher API, where an unpaired browser
 *                         here asks to connect without a terminal (features/connection/ConnectBrowser)
 *
 * main.tsx renders once it has loaded, so `runtimeConfig()` is the loaded config on every screen.
 */
export interface RuntimeConfig {
  readonly defaultServerUrl?: string;
  readonly t3Version?: string;
  readonly allowAnyBotProvider?: boolean;
  readonly serviceWorker?: boolean;
  readonly buildId?: string | null;
  readonly remote?: { readonly web: string; readonly server: string; readonly launcher: string; readonly name: string };
  readonly controlUrl?: string;
}

/** This origin's remote URLs when the app is served over remote access (and only from its own origin), else null. */
export function remoteConfig(config: RuntimeConfig = current): NonNullable<RuntimeConfig["remote"]> | null {
  const remote = config.remote;
  if (remote === undefined || typeof window === "undefined") return null;
  try {
    return new URL(remote.web).origin === window.location.origin && new URL(remote.launcher).protocol === "https:" ? remote : null;
  } catch {
    return null;
  }
}

let current: RuntimeConfig = {};

export const runtimeConfigReady: Promise<RuntimeConfig> =
  typeof fetch === "undefined" || typeof window === "undefined"
    ? Promise.resolve(current)
    : fetch("/openbots.json")
        .then((response) => (response.ok ? (response.json() as Promise<RuntimeConfig>) : {}))
        .catch(() => ({}))
        .then((config) => {
          current = config ?? {};
          return current;
        });

/** The loaded config (main.tsx renders after the fetch; empty if it failed). */
export function runtimeConfig(): RuntimeConfig {
  return current;
}
