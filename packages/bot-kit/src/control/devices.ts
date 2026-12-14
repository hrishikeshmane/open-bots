/**
 * Phones paired over remote access (docs/hld/phone-loop.md §7.6 to §7.8): the launcher API's
 * device and remote routes, as the control client returns them. A phone holds every scope but
 * `admin` and `device:mint`; a route it may not use answers 403 `local_only` ("Change this on your
 * computer.").
 */
import { text } from "./shape.ts";
import type { Transport } from "./transport.ts";

export type ControlScope = "read" | "approve" | "state" | "memory" | "limits" | "push:self" | "presence" | "device:self" | "files" | "upload" | "computer" | "admin" | "device:mint";

/**
 * The header the OpenBots app sends on every launcher call (`X-OpenBots-Client: native`, the launcher's
 * devices.mjs `isNativeClient`): with no Origin it claims, uses a native device token and reports presence.
 */
export const NATIVE_CLIENT_HEADER = "x-openbots-client";

/** What the launcher says to a phone it may not let change something. */
export const LOCAL_ONLY_MESSAGE = "Change this on your computer.";

export interface DeviceView {
  readonly id: string;
  readonly label: string;
  readonly createdAt: string;
  readonly lastSeenAt: string;
  /** `native`: the OpenBots app (no Origin; it calls with NATIVE_CLIENT_HEADER). Absent from older launchers: web. */
  readonly kind?: "web" | "native";
  /** The web Origin a web device is bound to; null for a native one. */
  readonly origin: string | null;
  readonly scopes: ReadonlyArray<ControlScope>;
  readonly renewedAt: string | null;
  /** The claim code it paired with (`DeviceCode.id`), or null. */
  readonly codeId?: string | null;
}

/** A browser on this computer with its own launcher token (`GET /v1/browsers`; never the token). */
export interface BrowserView {
  readonly id: string;
  /** "Chrome on Linux", from its user agent. */
  readonly label: string;
  readonly createdAt: string;
  /** Updated at most every 5 minutes. */
  readonly lastSeenAt: string;
  readonly origin: string | null;
  /** The browser that asked. */
  readonly current: boolean;
}

/** A browser's own launcher token (`obb_<id>.<secret>`); a phone's is `obd_…`. Anything else is from before per-browser tokens. */
export const isOwnBrowserToken = (token: string): boolean => token.startsWith("obb_");

export interface RemoteUrls {
  readonly web: string;
  readonly server: string;
  readonly launcher: string;
}

/** `GET /v1/devices/self`: this credential. The computer's own token: `device: null`, every scope. */
export interface DeviceSelf {
  readonly device: DeviceView | null;
  readonly scopes: ReadonlyArray<ControlScope>;
  readonly local: boolean;
  readonly remote: RemoteUrls | null;
  /** A phone renews its server session after this (about 23 days after pairing or its last renewal). */
  readonly renewDueAt?: string;
}

export interface DeviceCode {
  /** Names the code (not the code itself): the phone it pairs has it as `codeId`. */
  readonly id?: string;
  /** ABCD-EFGH-JKLM: one use, 10 minutes. */
  readonly code: string;
  readonly expiresAt: string;
  /** https://<computer>/pair/phone#code=… for a QR code. */
  readonly link: string;
}

/** `POST /v1/devices/claim` and `POST /v1/devices/self/renew`: the launcher token and a 2-minute server pairing. */
export interface DeviceClaim {
  readonly device?: DeviceView;
  readonly controlToken: string;
  readonly server: { readonly url: string; readonly pairingCode: string };
}

export interface DeviceRevoked {
  readonly revoked: boolean;
  readonly sessionsRevoked?: number;
  readonly sessionsProblem?: string | null;
}

export interface RemoteStatus {
  readonly state: "on" | "pending" | "off";
  readonly host: string | null;
  readonly ports: { readonly web: number; readonly server: number; readonly launcher: number } | null;
  readonly owner: string | null;
  readonly urls: RemoteUrls | null;
  readonly verifiedAt: string | null;
  readonly off: { readonly at: string | null; readonly reason: string } | null;
  readonly problem: string | null;
  readonly devices: number;
  /** The supervisor's server gate: listening on remote.json's port, or why not. */
  readonly gate?: { readonly listening: boolean; readonly port: number | null; readonly error: { readonly port: number; readonly code: string } | null } | null;
  /** One origin (v0.4): the supervisor's router, the same shape. */
  readonly router?: { readonly listening: boolean; readonly port: number | null; readonly error: { readonly port: number; readonly code: string } | null } | null;
  /** "one-origin" (one URL: web, server and launcher share it) or "three-origin" (phase C). */
  readonly layout?: "one-origin" | "three-origin" | null;
  /** The web app's switch turning it on (POST /v1/remote/on); null from a launcher that can't. Absent from older launchers. */
  readonly turnOn?: RemoteTurnOn | null;
}

/** What the launcher is doing to turn remote access on, step by step (`phase` while running). */
export interface RemoteTurnOn {
  readonly state: "idle" | "running" | "done" | "failed";
  /** Reading Tailscale, adding the one Serve address, checking it through the tailnet name. */
  readonly phase: "tailscale" | "serve" | "check" | null;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly error: { readonly message: string; readonly word: string } | null;
  /** Said once on the way: other people's devices share the tailnet (with the access rule that keeps them off). */
  readonly warning: string | null;
}

/**
 * `GET /v1/remote/setup`: what stands between this computer and remote access, read from Tailscale
 * without changing it. `code` names the first missing piece (`RemoteSetupCode`).
 */
export interface RemoteSetup {
  readonly ready: boolean;
  readonly code: RemoteSetupCode | null;
  readonly problem: string | null;
  readonly host: string | null;
  readonly owner: string | null;
  readonly others: number;
}

export type RemoteSetupCode = "not_installed" | "not_running" | "logged_out" | "no_magicdns" | "no_https" | "tagged" | "no_owner" | "serve_denied" | "serve_unreadable" | "no_json";

/** A browser on this computer asking to connect, as the computer's prompt sees it (never its code). */
export interface BrowserRequest {
  readonly id: string;
  /** The web app's origin it asked from. */
  readonly origin: string;
  /** "Chrome on macOS", from its User-Agent: a hint, since any local program can send any. */
  readonly agent: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

/** `POST /v1/pairing/browser-requests`: this browser's request. Only it holds `secret`; it shows `code` ("K7Q-2M4"). */
export interface BrowserRequestAsk {
  readonly id: string;
  readonly secret: string;
  readonly code: string;
  readonly expiresAt: string;
}

/** Why the launcher refused an ask or a collect (control/pairingRequests.mjs). */
export type BrowserRequestRefusal = "rate_limited" | "too_many" | "request_unknown" | "request_expired" | "request_declined" | "browser_only" | "local_only";

type NoBearerResult<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly status: number; readonly error: string; readonly code?: string };

async function noBearerPost<A>(
  url: string,
  body: unknown,
  // A plain fetch on purpose, as redeemPairingTicket.
  // @effect-diagnostics-next-line globalFetch:off
  fetchImpl: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init),
): Promise<NoBearerResult<A>> {
  let response: Response;
  try {
    response = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (error) {
    return { ok: false, status: 0, error: `OpenBots on this computer didn't answer (${String(error)}).` };
  }
  const json = (await response.json().catch(() => null)) as (A & { error?: string; code?: string }) | null;
  if (!response.ok || json === null) return { ok: false, status: response.status, error: json?.error ?? `OpenBots refused (${response.status})`, ...(typeof json?.code === "string" ? { code: json.code } : {}) };
  return { ok: true, value: json };
}

/**
 * Asks the computer's own launcher to connect this browser (no bearer): it answers a short code to
 * show, which the owner types where OpenBots is signed in on this computer.
 */
export function askToConnectBrowser(launcherUrl: string, fetchImpl?: typeof globalThis.fetch): Promise<NoBearerResult<BrowserRequestAsk>> {
  return noBearerPost(`${launcherUrl.replace(/\/+$/, "")}/v1/pairing/browser-requests`, {}, fetchImpl);
}

/**
 * Collects this browser's link once the owner approved its code: `waiting` (keep asking), or
 * `approved` with a /pair link on this origin (a one-time server pairing and launcher ticket).
 */
export function collectBrowserLink(
  launcherUrl: string,
  ask: Pick<BrowserRequestAsk, "id" | "secret">,
  fetchImpl?: typeof globalThis.fetch,
): Promise<NoBearerResult<{ readonly state: "waiting"; readonly expiresAt: string } | { readonly state: "approved"; readonly link: string }>> {
  return noBearerPost(`${launcherUrl.replace(/\/+$/, "")}/v1/pairing/browser-requests/collect`, { id: ask.id, secret: ask.secret }, fetchImpl);
}

/**
 * Takes this browser's own request back (it was signed in another way, or its screen went away):
 * the same proof as a collect, so it can withdraw no other browser's. `withdrawn: false` when it
 * had ended already.
 */
export function withdrawBrowserRequest(
  launcherUrl: string,
  ask: Pick<BrowserRequestAsk, "id" | "secret">,
  fetchImpl?: typeof globalThis.fetch,
): Promise<NoBearerResult<{ readonly withdrawn: boolean }>> {
  return noBearerPost(`${launcherUrl.replace(/\/+$/, "")}/v1/pairing/browser-requests/withdraw`, { id: ask.id, secret: ask.secret }, fetchImpl);
}

/** A label for this phone from its browser ("iPhone", "Android phone"), without asking. */
export function phoneLabel(userAgent: string): string {
  if (/iPad/.test(userAgent)) return "iPad";
  if (/iPhone/.test(userAgent)) return "iPhone";
  if (/Android/.test(userAgent)) return /Mobile/.test(userAgent) ? "Android phone" : "Android tablet";
  return "Phone";
}

/** A claim code as typed: twelve letters and digits, any case and spacing; null when it can't be one. */
export function cleanClaimCode(value: string): string | null {
  const text = value.toUpperCase().replace(/[\s-]/g, "");
  if (!/^[0-9A-Z]{12}$/.test(text)) return null;
  return `${text.slice(0, 4)}-${text.slice(4, 8)}-${text.slice(8, 12)}`;
}

/** Why the launcher refused a pairing link's ticket: `ticket_used`, `ticket_expired`, `bad_ticket`. */
export type PairingTicketRefusal = "ticket_used" | "ticket_expired" | "bad_ticket";

/**
 * Swaps a pairing link's one-time ticket (`#controlTicket=`, 60 s) for the launcher token, on the
 * computer's own loopback launcher (`POST /v1/pairing/redeem`, no bearer). The link never carries
 * the token itself: it rides in a browser opener's argv, which other local users can read.
 */
export async function redeemPairingTicket(
  launcherUrl: string,
  ticket: string,
  // A plain fetch on purpose, as claimDevice.
  // @effect-diagnostics-next-line globalFetch:off
  fetchImpl: typeof globalThis.fetch = (url, init) => globalThis.fetch(url, init),
): Promise<{ readonly ok: true; readonly token: string } | { readonly ok: false; readonly status: number; readonly error: string; readonly code?: string }> {
  let response: Response;
  try {
    response = await fetchImpl(`${launcherUrl.replace(/\/+$/, "")}/v1/pairing/redeem`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket }) });
  } catch (error) {
    return { ok: false, status: 0, error: `OpenBots on your computer didn't answer (${String(error)}).` };
  }
  const body = (await response.json().catch(() => null)) as { controlToken?: unknown; error?: string; code?: string } | null;
  if (!response.ok || typeof body?.controlToken !== "string") {
    return { ok: false, status: response.status, error: body?.error ?? `OpenBots refused the link (${response.status})`, ...(typeof body?.code === "string" ? { code: body.code } : {}) };
  }
  return { ok: true, token: body.controlToken };
}

/**
 * Swaps a launcher token from before per-browser tokens (the one every browser on this computer
 * shared) for this browser's own (`POST /v1/browsers/upgrade`, the old token as the bearer). 401
 * `upgrade_refused`: it was ended (Sign out others, or two weeks passed); 404: a launcher from before.
 */
export async function upgradeBrowserToken(
  launcherUrl: string,
  token: string,
  // A plain fetch on purpose, as redeemPairingTicket.
  // @effect-diagnostics-next-line globalFetch:off
  fetchImpl: typeof globalThis.fetch = (url, init) => globalThis.fetch(url, init),
): Promise<{ readonly ok: true; readonly token: string } | { readonly ok: false; readonly status: number; readonly code?: string }> {
  let response: Response;
  try {
    response = await fetchImpl(`${launcherUrl.replace(/\/+$/, "")}/v1/browsers/upgrade`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" });
  } catch {
    return { ok: false, status: 0 };
  }
  const body = (await response.json().catch(() => null)) as { controlToken?: unknown; code?: string } | null;
  if (!response.ok || typeof body?.controlToken !== "string" || !isOwnBrowserToken(body.controlToken)) return { ok: false, status: response.status, ...(typeof body?.code === "string" ? { code: body.code } : {}) };
  return { ok: true, token: body.controlToken };
}

/**
 * Claims a code from the computer (the one launcher call without a bearer): the remote launcher
 * URL from this origin's /openbots.json, never from a link. 401 `bad_code` / `codes_voided`.
 */
export async function claimDevice(
  launcherUrl: string,
  input: { readonly code: string; readonly label: string },
  // A plain fetch on purpose, as the control client: bot-web calls it from an event handler.
  // @effect-diagnostics-next-line globalFetch:off
  fetchImpl: typeof globalThis.fetch = (url, init) => globalThis.fetch(url, init),
): Promise<{ readonly ok: true; readonly value: DeviceClaim } | { readonly ok: false; readonly status: number; readonly error: string; readonly code?: string }> {
  let response: Response;
  try {
    response = await fetchImpl(`${launcherUrl.replace(/\/+$/, "")}/v1/devices/claim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  } catch (error) {
    return { ok: false, status: 0, error: `Your computer isn't reachable (${String(error)}).` };
  }
  const body = (await response.json().catch(() => null)) as (DeviceClaim & { error?: string; code?: string }) | null;
  if (!response.ok || body === null) return { ok: false, status: response.status, error: body?.error ?? `couldn't connect (${response.status})`, ...(typeof body?.code === "string" ? { code: body.code } : {}) };
  return { ok: true, value: body };
}

/** The control client's calls for this area (`makeControlClient` composes them). */
export function devicesCalls({ segment, call, cast }: Transport) {
  return {
    /** Phones over remote access (./devices.ts; docs/hld/phone-loop.md §7.6). */
    devices: {
      /** This credential: its scopes, and its device when it is a phone's. */
      self: () => cast<DeviceSelf>("GET", "/v1/devices/self"),
      /** Sign out this phone: its launcher token, server session and pushes go. */
      signOut: () => cast<DeviceRevoked>("DELETE", "/v1/devices/self"),
      /** A fresh 2-minute server pairing and a rotated launcher token (the phone renews before its session ends). */
      renew: () => cast<DeviceClaim>("POST", "/v1/devices/self/renew", { json: {} }),
      /** After the new pairing was exchanged: the server sessions from before go. */
      renewed: () => cast<{ readonly revoked: number }>("POST", "/v1/devices/self/renewed", { json: {} }),
      /** The computer only: every paired phone. */
      list: () => cast<{ readonly devices: ReadonlyArray<DeviceView>; readonly openCodes: number }>("GET", "/v1/devices"),
      /** The computer only: a one-time code and link for Add a phone (409 `remote_off` while remote access is off). */
      code: (label?: string) => cast<DeviceCode>("POST", "/v1/devices/codes", { json: label === undefined ? {} : { label } }),
      revoke: (id: string) => cast<DeviceRevoked>("DELETE", `/v1/devices/${segment(id)}`),
      revokeAll: () => cast<{ readonly revoked: ReadonlyArray<{ readonly id: string } & DeviceRevoked> }>("DELETE", "/v1/devices"),
    },
    /** This computer's browsers, each with its own launcher token (the computer only; ./devices.ts `BrowserView`). */
    browsers: {
      /** Every one (`current`: this browser); `legacyUntil`: until when a token from before per-browser tokens may still be swapped. */
      list: () => cast<{ readonly browsers: ReadonlyArray<BrowserView>; readonly legacyUntil: string | null }>("GET", "/v1/browsers"),
      /** Sign out others: every browser but this one, and the token every browser shared before, for good. */
      signOutOthers: () => cast<{ readonly revoked: number; readonly legacyEnded: boolean }>("DELETE", "/v1/browsers"),
      /** This browser's own token (Forget this computer). */
      signOut: () => cast<{ readonly revoked: boolean }>("DELETE", "/v1/browsers/self"),
      revoke: (id: string) => cast<{ readonly revoked: boolean }>("DELETE", `/v1/browsers/${segment(id)}`),
    },
    /** Browsers on this computer asking to connect (the computer only; ./devices.ts `askToConnectBrowser`). */
    browserRequests: {
      list: () => cast<{ readonly requests: ReadonlyArray<BrowserRequest> }>("GET", "/v1/pairing/browser-requests"),
      /** The code the asking browser shows, typed here: 409 `bad_code`, `codes_voided` after five wrong ones. */
      approve: (code: string) => cast<{ readonly approved: BrowserRequest }>("POST", "/v1/pairing/browser-requests/approve", { json: { code } }),
      /** Not now: every waiting browser is told no. */
      declineAll: () => cast<{ readonly declined: number }>("DELETE", "/v1/pairing/browser-requests"),
    },
    /** Remote access (the computer only): status, what Tailscale still needs, a check now, on, off. */
    remote: {
      status: () => cast<RemoteStatus>("GET", "/v1/remote"),
      setup: () => cast<RemoteSetup>("GET", "/v1/remote/setup"),
      /** Starts the launcher's own turn-on (`turnOn` in the status follows it); 409 `turning_on` while one runs. */
      on: () => cast<RemoteStatus>("POST", "/v1/remote/on", { json: {} }),
      check: () => cast<RemoteStatus>("POST", "/v1/remote/check", { json: {} }),
      off: () => cast<RemoteStatus>("POST", "/v1/remote/off", { json: {} }),
    },
  };
}
