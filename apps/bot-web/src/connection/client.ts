/**
 * bot-web's single T3 adapter instance. Every server-backed atom and command
 * comes from `t3` (see @open-bots/t3-adapter); features never build Effect
 * layers or open sockets, and never import @t3tools/* (npm run check).
 */
import { makeT3Client, memoryStorage, type T3Host } from "@open-bots/t3-adapter";

import { APP_VERSION } from "../app/version";
import { mayKeep } from "./keptData";
import { askServer } from "./serverPort";
import { runtimeConfig } from "./runtimeConfig";

function deviceType(): T3Host["client"]["deviceType"] {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent;
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  if (/Mobi|Android|iPhone/i.test(ua)) return "mobile";
  return "desktop";
}

/** IndexedDB for the chat cache, or none where the browser withholds it (some private modes, sandboxed frames). */
function browserIndexedDb(): IDBFactory | undefined {
  try {
    return typeof window === "undefined" ? undefined : (window.indexedDB ?? undefined);
  } catch {
    return undefined;
  }
}

const indexedDb = browserIndexedDb();

/**
 * localStorage, or memory for this tab where the browser blocks it (site data off): reading
 * `window.localStorage` throws there, and at module load that left the page on its boot shell.
 */
export function browserStorage(): Storage | ReturnType<typeof memoryStorage> {
  try {
    return typeof window === "undefined" ? memoryStorage() : window.localStorage;
  } catch {
    return memoryStorage();
  }
}

/** The browser as the adapter's host: localStorage, IndexedDB, online/offline, tab visibility. */
export const browserHost: T3Host = {
  storage: browserStorage(),
  ...(indexedDb === undefined ? {} : { indexedDB: indexedDb }),
  // Not once signed out, not after a week without a connection the server accepted (keptData.ts).
  mayKeep: (environmentId) => mayKeep(environmentId),
  // Nothing goes to the server on this computer until the launcher says OpenBots' own holds its port.
  askFirst: askServer,
  client: { label: "OpenBots web", appVersion: APP_VERSION, deviceType: deviceType() },
  network: {
    status: () => (typeof navigator === "undefined" ? "unknown" : navigator.onLine ? "online" : "offline"),
    subscribe: (listener) => {
      const online = () => listener("online");
      const offline = () => listener("offline");
      window.addEventListener("online", online);
      window.addEventListener("offline", offline);
      return () => {
        window.removeEventListener("online", online);
        window.removeEventListener("offline", offline);
      };
    },
  },
  onActive: (listener) => {
    const onVisibility = () => {
      if (document.visibilityState === "visible") listener();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  },
};

// Bot workspaces must use the bots provider instance. Vite dev builds, and the bundle a
// dev-mode launcher serves (its /openbots.json says so), may use any, e.g. the fake agent.
export const t3 = makeT3Client(browserHost, {
  bots: { allowAnyProvider: () => import.meta.env.DEV || runtimeConfig().allowAnyBotProvider === true },
  // A codex-bots approval is accepted only with the launcher's verdict on the model's own call
  // (docs/hld/codex-bots.md §6.2): no launcher, no accept. Loaded lazily (control.ts uses hooks).
  codexApprovalCheck: async (input) => {
    const { launcherControlClient } = await import("./control");
    const control = launcherControlClient();
    if (control === null) throw new Error("Connect this browser again to approve a Codex Bot's commands and file changes");
    const result = await control.codexApprovalCheck(input);
    if (!result.ok) throw new Error(result.error);
    return result.value;
  },
  // A Claude Bot's "Allow edits this session" answers later edits only for files the launcher
  // resolves inside the Bot folder, never a persona or protected path (RC3-08). No launcher: none.
  editCheck: async (input) => {
    const { launcherControlClient } = await import("./control");
    const control = launcherControlClient();
    if (control === null) return { allowed: false, reason: "no launcher to check the files" };
    const result = await control.editGrantCheck(input);
    return result.ok ? result.value : { allowed: false, reason: result.error };
  },
});
