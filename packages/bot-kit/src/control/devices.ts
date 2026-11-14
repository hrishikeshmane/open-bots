/**
 * Phones paired over remote access (docs/hld/phone-loop.md §7.6 to §7.8): the launcher API's
 * device and remote routes, as the control client returns them. A phone holds every scope but
 * `admin` and `device:mint`; a route it may not use answers 403 `local_only` ("Change this on your
 * computer.").
 */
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
