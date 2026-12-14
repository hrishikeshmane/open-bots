/**
 * The service worker's decisions, pure (no worker globals), so they are unit-tested
 * (routes.test.ts) and the worker itself (sw.ts) is wiring only. docs/hld/phone-loop.md §5.2.
 *
 *   swStrategy(request, origin, precached)   what the worker does with one fetch
 *   pushPath(path)                           the only places a push may open (else "/")
 *   notificationFromPayload(data)            a push payload, checked, as showNotification's arguments
 *
 * The worker bundle must stay import-free at runtime (a classic script), so it imports only this
 * file, and this file imports nothing.
 */

/** What the worker does with a fetch. "pass": no `respondWith`, the browser handles it as if there were no worker. */
export type SwStrategy = "pass" | "navigate" | "asset" | "config" | "probe";

export interface SwRequest {
  readonly url: string;
  readonly method: string;
  readonly mode: string;
}

/**
 * The server's and the launcher API's paths on this same origin (remote access's one origin, the
 * launcher's router: `/v1/*` the launcher, `/api/*`, `/oauth/*`, `/.well-known/*`, `/ws`, `/mcp` the
 * server), matched as loosely as the router sends them there (any case, encoded, trailing dots).
 */
const API_SPACES = new Set(["v1", ".well-known", "api", "oauth", "ws", "mcp"]);
const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
function apiPath(pathname: string): boolean {
  const first = pathname.split("/")[1] ?? "";
  return [first, decoded(first), decoded(decoded(first))].some((name) => API_SPACES.has(name.toLowerCase().replace(/[.\s]+$/u, "")));
}

/**
 * Never another origin (the server, the launcher API, attachments, remote images: private data
 * and bearer-carrying calls never touch a cache), never the server's or the launcher API's paths
 * on this one (one origin: agent HTML under /api/assets opens as a page there, and must stay the
 * server's sandboxed answer, never the shell), never a non-GET, never source maps; pages are
 * network-first with the cached shell as the fallback; hashed assets cache-first; the config
 * network-first; the reachability probe network-only. Everything else (the worker script, the
 * manifest, icons) is the browser's own business.
 */
export function swStrategy(request: SwRequest, origin: string): SwStrategy {
  if (request.method !== "GET") return "pass";
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return "pass";
  }
  if (url.origin !== origin) return "pass";
  if (apiPath(url.pathname)) return "pass";
  if (url.pathname.endsWith(".map")) return "pass";
  if (url.pathname === "/openbots.json") return url.searchParams.has("probe") ? "probe" : "config";
  if (request.mode === "navigate") return "navigate";
  if (url.pathname.startsWith("/assets/")) return "asset";
  return "pass";
}

/**
 * A Bot slug (or "~" and a page's word: a hand-made folder named like one, bot-kit `slugSegmentOf`;
 * the words are bot-kit's RESERVED_SEGMENTS, routes.test.ts checks), a side chat (`/chats/<thread>`),
 * and the request ids bot-kit `composeWebPush` puts after `?card=` (percent-encoded).
 */
const BOT_PATH = /^\/bots\/([a-z0-9][a-z0-9-]{0,47}|~(?:new|import|export|templates|archived|hidden|settings|search|pinned))(?:\/chats\/(?![^?]*%2[eE])([A-Za-z0-9_~-][A-Za-z0-9._~%-]{0,299}))?(?:\?card=([A-Za-z0-9._~%-]{1,600}))?$/;

/** bot-kit `isPushPath`'s rule (routes.test.ts checks they agree): home, Settings, a Bot's chat, one card. */
export function pushPath(path: unknown): string {
  return typeof path === "string" && (path === "/" || path === "/settings" || BOT_PATH.test(path)) ? path : "/";
}

export interface ShownNotification {
  readonly title: string;
  readonly options: {
    readonly body: string;
    readonly tag: string;
    readonly renotify: boolean;
    readonly icon: string;
    readonly badge: string;
    readonly timestamp?: number;
    readonly data: { readonly path: string; readonly name: string | null; readonly kind: string; readonly at: string | null };
  };
  /** The app badge to set (null: leave it). */
  readonly badge: number | null;
}

const text = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const clean = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
  if (clean === "") return null;
  const chars = Array.from(clean);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : clean;
};

/**
 * A payload (bot-kit `WebPushPayload`, decrypted by the browser) as a notification. Anything
 * missing or malformed still shows a notification (a push must always show one: Safari drops the
 * subscription of a site whose pushes show nothing), just a plain one that opens home.
 */
export function notificationFromPayload(data: unknown): ShownNotification {
  const payload = data !== null && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const valid = payload.v === 1;
  const title = (valid && text(payload.title, 120)) || "OpenBots";
  const body = (valid && text(payload.body, 400)) || "Open OpenBots to see what's new.";
  const tag = valid && typeof payload.tag === "string" && /^[a-z]{1,8}(:[a-z0-9-]{1,48})?$/.test(payload.tag) ? payload.tag : "openbots";
  const at = valid && typeof payload.at === "string" && Number.isFinite(Date.parse(payload.at)) ? payload.at : null;
  const badge = valid && typeof payload.badge === "number" && Number.isInteger(payload.badge) && payload.badge >= 0 && payload.badge < 1000 ? payload.badge : null;
  return {
    title,
    options: {
      body,
      tag,
      renotify: valid && payload.renotify === true,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      ...(at !== null ? { timestamp: Date.parse(at) } : {}),
      data: { path: valid ? pushPath(payload.path) : "/", name: valid ? text(payload.name, 60) : null, kind: valid && typeof payload.kind === "string" ? payload.kind.slice(0, 20) : "unknown", at },
    },
    badge,
  };
}

/** Cache names: one shell per build, one cache for lazily loaded assets, one for the worker's notes to the page. */
export const SHELL_CACHE_PREFIX = "openbots-shell-";
export const ASSET_CACHE = "openbots-assets";
export const META_CACHE = "openbots-meta";
/** The page reads this (Cache Storage) after a notification opened it: which Bot, so offline it can say who is waiting. */
export const LAST_OPEN_KEY = "/__openbots/last-open";
/** Lazy chunks kept at most (oldest out): about 15 MB of grammars exist, a phone needs few. */
export const ASSET_CACHE_MAX = 300;
/** How long a page load waits for the computer before the cached shell opens (§5.2). */
export const NAVIGATE_TIMEOUT_MS = 2500;
