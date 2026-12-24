/**
 * The openbots launcher's control API (writes outside project roots: the bots
 * provider config dir, connector state). Its URL and bearer token arrive in
 * the pairing link (`?control=<url>#…&controlTicket=<one-time ticket>`, swapped once for the
 * token: `redeemLinkControl`) and are kept in
 * localStorage per paired server (environment id): a token is used only while
 * its server is the active one, and Forget drops it with the server. Use
 * `useLauncherControl()` and the typed client from @open-bots/bot-kit/control.
 *
 *   const control = launcherControlClient();   // the active server's launcher, or null
 *
 * Over remote access (a phone, phase C) the launcher is this origin's own remote launcher URL from
 * /openbots.json, and the token a device token (`device: true`): `allowedControlUrl` takes nothing
 * else, so a link with `control=https://evil…` is refused (docs/hld/phone-loop.md §7.5).
 */
import { isOwnBrowserToken, makeControlClient, redeemPairingTicket, upgradeBrowserToken, type ControlClient } from "@open-bots/bot-kit/control";
import { CONTROL_LINK_PARAMS } from "@open-bots/t3-adapter";
import { useSyncExternalStore } from "react";

import { dropDirectorySnapshot } from "../lib/bots/directorySnapshot";
import { readActiveEnvironmentPreference, subscribeActiveEnvironment } from "./activeEnvironment";
import { forgetKept } from "./keptData";
import { launcherFetch } from "./launcherGate";
import { remoteConfig, runtimeConfigReady } from "./runtimeConfig";

/** `{ [environmentId]: { url, token } }`. */
const STORAGE_KEY = "openbots:launcher-control:v2";
/** Before round 2 one global entry; bound once to the active server, then removed. */
const LEGACY_KEY = "openbots:launcher-control:v1";
const listeners = new Set<() => void>();

export interface LauncherControl {
  /** The paired T3 server this launcher belongs to. */
  readonly environmentId: string;
  readonly url: string;
  readonly token: string;
  /** A phone's device token (narrow scopes), not the computer's own. */
  readonly device: boolean;
  /** Behind `openbots connect`'s tunnel: the launcher's clock is another computer's (bot-kit serverProof.ts). */
  readonly away?: boolean;
}

type Entry = { readonly url: string; readonly token: string; readonly device?: boolean; readonly away?: boolean };
type Entries = Readonly<Record<string, Entry>>;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

let cachedEntries: { raw: string | null; remote: string | null; value: Entries } = { raw: null, remote: null, value: {} };

function readEntries(): Entries {
  const raw = storage()?.getItem(STORAGE_KEY) ?? null;
  const remote = remoteConfig()?.launcher ?? null;
  if (raw === cachedEntries.raw && remote === cachedEntries.remote) return cachedEntries.value;
  const value: Record<string, Entry> = {};
  try {
    const parsed = raw === null ? null : (JSON.parse(raw) as unknown);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [environmentId, entry] of Object.entries(parsed as Record<string, unknown>)) {
        const candidate = entry as { url?: unknown; token?: unknown; device?: unknown; away?: unknown } | null;
        const url = typeof candidate?.url === "string" ? allowedControlUrl(candidate.url) : null;
        if (url !== null && typeof candidate?.token === "string" && candidate.token) value[environmentId] = { url, token: candidate.token, ...(candidate.device === true ? { device: true } : {}), ...(candidate.away === true ? { away: true } : {}) };
      }
    }
  } catch {
    // corrupt: no tokens
  }
  cachedEntries = { raw, remote, value };
  return value;
}

/**
 * The keys this page's own sign-ins belong to, by server: as saved when it loaded, then as it saved
 * them itself. Another tab that connects again saves a new key beside a new sign-in, and this page
 * still holds the sign-in from before: whoever proves the new key gets none of it (serverPort.ts).
 */
type PageKey = Pick<LauncherControl, "url" | "token" | "away">;
const pageKeys = new Map(Object.entries(savedKeys()));
function savedKeys(): Record<string, PageKey> {
  try {
    const saved = JSON.parse(storage()?.getItem(STORAGE_KEY) ?? "null") as Record<string, { readonly url?: unknown; readonly token?: unknown; readonly away?: unknown } | null> | null;
    return Object.fromEntries(Object.entries(saved ?? {}).flatMap(([environmentId, entry]) => (typeof entry?.token === "string" && typeof entry.url === "string" ? [[environmentId, { url: entry.url, token: entry.token, ...(entry.away === true ? { away: true } : {}) }]] : [])));
  } catch {
    return {};
  }
}
export function launcherKeyOfThisPage(environmentId: string): PageKey | null {
  const key = pageKeys.get(environmentId);
  return key === undefined || loopbackUrl(key.url) === null ? null : key;
}

// The remote launcher URL arrives with /openbots.json: entries for it become readable then.
void runtimeConfigReady.then(() => {
  for (const listener of listeners) listener();
});

function writeEntries(entries: Entries): void {
  const store = storage();
  try {
    if (Object.keys(entries).length === 0) store?.removeItem(STORAGE_KEY);
    else store?.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore
  }
  for (const listener of listeners) listener();
}

/**
 * The pre-round-2 global token says nothing about its server. Bind it only when that is
 * certain: exactly one saved server, and it is the active one. Otherwise drop it (one re-pair).
 * Call once the saved-server catalog has loaded.
 */
export function migrateLegacyLauncherControl(savedEnvironmentIds: ReadonlyArray<string>, activeEnvironmentId: string | null): void {
  const store = storage();
  const raw = store?.getItem(LEGACY_KEY) ?? null;
  if (raw === null || store === null) return;
  try {
    store.removeItem(LEGACY_KEY);
    const parsed = JSON.parse(raw) as { url?: unknown; token?: unknown };
    const url = typeof parsed.url === "string" ? loopbackUrl(parsed.url) : null;
    const only = savedEnvironmentIds.length === 1 ? savedEnvironmentIds[0] : undefined;
    if (only !== undefined && only === activeEnvironmentId && url !== null && typeof parsed.token === "string" && !(only in readEntries())) {
      pageKeys.set(only, { url, token: parsed.token });
      writeEntries({ ...readEntries(), [only]: { url, token: parsed.token } });
    }
  } catch {
    // drop it
  }
}

/**
 * A token saved before each browser had its own (the one every browser on the computer shared) is
 * swapped once for this browser's own (`POST /v1/browsers/upgrade`), so "Sign out others" on
 * another browser can end this one alone. One tab swaps at a time (a Web Lock), and a tab that
 * finds the swap done by another leaves it. A refusal changes nothing: the launcher then refuses
 * the old token everywhere, and the page says this browser was signed out.
 */
export async function upgradeLauncherToken(control: LauncherControl, upgrade: typeof upgradeBrowserToken = upgradeBrowserToken): Promise<void> {
  if (control.device || isOwnBrowserToken(control.token) || loopbackUrl(control.url) === null) return;
  const run = async () => {
    if (readLauncherControl(control.environmentId)?.token !== control.token) return;
    const result = await upgrade(control.url, control.token);
    if (result.ok && readLauncherControl(control.environmentId)?.token === control.token) setLauncherControl(control.environmentId, { url: control.url, token: result.token, ...(control.away === true ? { away: true } : {}) });
  };
  const locks = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { locks?: LockManager }).locks;
  await (locks ? locks.request("openbots:launcher-token-upgrade", run) : run());
}

/**
 * The launcher URLs this app may hold a token for: on the remote origin exactly the remote
 * launcher its own /openbots.json announces (never one from a link); elsewhere a loopback URL.
 */
export function allowedControlUrl(value: string | null): string | null {
  if (!value) return null;
  const remote = remoteConfig();
  if (remote) {
    try {
      return new URL(value).origin === new URL(remote.launcher).origin ? new URL(remote.launcher).origin : null;
    } catch {
      return null;
    }
  }
  return loopbackUrl(value);
}

/** Only loopback http(s) URLs: the computer's own launcher. */
export function loopbackUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
    return loopback && (url.protocol === "http:" || url.protocol === "https:") ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * What a pairing link carries for the launcher: its URL (`?control=`) and either the one-time
 * ticket the launcher's links carry (`#controlTicket=`, swapped for the token by
 * `redeemLinkControl`) or, from older links and QA sidecars, the token itself (`#controlToken=`).
 */
export type LinkControl = ({ readonly url: string; readonly token: string } | { readonly url: string; readonly ticket: string }) & { readonly away?: boolean };

/** The launcher control a pairing link carries (see LinkControl), without saving or redeeming it. */
export function controlFromLink(link: URL): LinkControl | null {
  const hash = new URLSearchParams(link.hash.startsWith("#") ? link.hash.slice(1) : link.hash);
  const read = (key: string) => (hash.get(key) ?? link.searchParams.get(key) ?? "").trim();
  const url = loopbackUrl(link.searchParams.get(CONTROL_LINK_PARAMS.url));
  if (url === null) return null;
  const ticket = read(CONTROL_LINK_PARAMS.ticket);
  const away = link.searchParams.get(CONTROL_LINK_PARAMS.away) === "1" ? { away: true } : {};
  if (ticket) return { url, ticket, ...away };
  const token = read(CONTROL_LINK_PARAMS.token);
  return token ? { url, token, ...away } : null;
}

/**
 * The launcher URL and token for a link's control: a ticket is swapped once over the loopback
 * launcher (60 s, one use); a refusal says how to print a fresh link (`pairCommand`).
 */
export async function redeemLinkControl(
  control: LinkControl,
  pairCommand: string,
  redeem: typeof redeemPairingTicket = redeemPairingTicket,
): Promise<{ readonly ok: true; readonly control: PageKey } | { readonly ok: false; readonly error: string }> {
  if (!("ticket" in control)) return { ok: true, control };
  const result = await redeem(control.url, control.ticket);
  if (result.ok) return { ok: true, control: { url: control.url, token: result.token, ...(control.away === true ? { away: true } : {}) } };
  // Nothing answered (OpenBots stopped, the computer asleep): a new link wouldn't help, so say what would.
  if (result.status === 0) return { ok: false, error: result.error };
  const again = `Run ${pairCommand} on your computer for a new link.`;
  if (result.code === "ticket_used") return { ok: false, error: `This link was already used. Each link works once. ${again}` };
  if (result.code === "ticket_expired") return { ok: false, error: `This link has expired. Links work for one minute. ${again}` };
  if (result.code === "bad_ticket") return { ok: false, error: `This link doesn't work any more. OpenBots may have restarted. ${again}` };
  return { ok: false, error: `${result.error} ${again}` };
}

/**
 * `callback` when another tab of this browser saved a launcher token (it was paired there, with
 * `openbots open` or a link): an unpaired page reloads into it. Returns the unsubscribe.
 */
export function onLauncherControlSavedElsewhere(callback: () => void): () => void {
  const listener = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY && event.newValue !== null) callback();
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

/** Saves (or with null, forgets) the launcher control token of one paired server. */
export function setLauncherControl(environmentId: string, control: PageKey & { readonly device?: boolean } | null): void {
  // Without the token nothing of that server's Bots is kept in this browser either.
  if (control === null) {
    dropDirectorySnapshot(environmentId);
    forgetKept(environmentId);
  }
  if (control === null) pageKeys.delete(environmentId);
  const away = control?.away === true ? { away: true } : {};
  if (control !== null) pageKeys.set(environmentId, { url: control.url, token: control.token, ...away });
  const { [environmentId]: _previous, ...rest } = readEntries();
  writeEntries(control === null ? rest : { ...rest, [environmentId]: { url: control.url, token: control.token, ...(control.device === true ? { device: true } : {}), ...away } });
}

/** The control token for this server (default: the active one), or null. */
export function readLauncherControl(environmentId: string | null = readActiveEnvironmentPreference()): LauncherControl | null {
  if (environmentId === null) return null;
  const entry = readEntries()[environmentId];
  return entry === undefined ? null : snapshot(environmentId, entry);
}

// useSyncExternalStore needs the same object until something changes.
let cachedSnapshot: LauncherControl | null = null;
function snapshot(environmentId: string, entry: Entry): LauncherControl {
  const device = entry.device === true;
  if (cachedSnapshot?.environmentId !== environmentId || cachedSnapshot.url !== entry.url || cachedSnapshot.token !== entry.token || cachedSnapshot.device !== device || cachedSnapshot.away !== entry.away) {
    cachedSnapshot = { environmentId, url: entry.url, token: entry.token, device, ...(entry.away === true ? { away: true } : {}) };
  }
  return cachedSnapshot;
}

/** The control token of `environmentId` (default: the active server); re-renders on pairing, Forget and server switches. */
export function useLauncherControl(environmentId?: string | null): LauncherControl | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      const unsubscribe = subscribeActiveEnvironment(listener);
      return () => {
        listeners.delete(listener);
        unsubscribe();
      };
    },
    () => (environmentId === undefined ? readLauncherControl() : readLauncherControl(environmentId)),
    () => null,
  );
}

/** A typed client for the active server's launcher (or `control`), or null when this browser has no token for it. */
export function launcherControlClient(control: LauncherControl | null = readLauncherControl()): ControlClient | null {
  return control === null ? null : makeControlClient({ ...control, fetch: launcherFetch(control) });
}

/**
 * Whether this browser talks to the launcher as a phone (a device token over remote access): it
 * may use Bots and answer them, never change what they can do (docs/hld/phone-loop.md §7.6). The
 * launcher enforces it (403 `local_only`); the app hides those controls and says "Change this on
 * your computer." For non-hook code (palette `when`).
 */
export function isPhoneCredential(): boolean {
  return readLauncherControl()?.device === true;
}

/** `isPhoneCredential` as a hook: re-renders on pairing and server switches. */
export function useIsPhoneCredential(): boolean {
  return useLauncherControl()?.device === true;
}
