/**
 * Each host's launcher (the OpenBots control API) as this app reaches it: its URL and token, kept in
 * the Keychain per server (environment id), as bot-web's connection/control.ts keeps them in
 * localStorage. `device: true`: a phone's own device token (a native device, claimed through remote
 * access); false: the computer's own token, from a pairing link's one-time ticket (the simulator or
 * an emulator on that computer).
 *
 * Every call carries `X-OpenBots-Client: native` (bot-kit NATIVE_CLIENT_HEADER): the launcher lets a
 * native app claim, use a native device token and report presence with no web Origin.
 */
import { makeControlClient, NATIVE_CLIENT_HEADER, type ControlClient } from "@open-bots/bot-kit/control";
import { useSyncExternalStore } from "react";

import { appStorage } from "./storage";

export interface LauncherControl {
  readonly url: string;
  readonly token: string;
  readonly device: boolean;
  /** A device's computer's remote server origin (from its /openbots.json at pairing): renewals pair there only. */
  readonly remoteServer?: string;
}

const CONTROL_KEY = "openbots.launcher-control.v1";
const ACTIVE_KEY = "openbots.active-host.v1";

/** fetch with the native client's header on every request. */
export const nativeFetch: typeof globalThis.fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  headers.set(NATIVE_CLIENT_HEADER, "native");
  // @effect-diagnostics-next-line globalFetch:off
  return globalThis.fetch(input, { ...init, headers });
};

type ControlMap = Readonly<Record<string, LauncherControl>>;

function isControl(value: unknown): value is LauncherControl {
  const entry = value as Partial<LauncherControl> | null;
  return typeof entry?.url === "string" && typeof entry.token === "string" && typeof entry.device === "boolean";
}

function readMap(): ControlMap {
  try {
    const raw = appStorage.getItem(CONTROL_KEY);
    const parsed = raw === null ? {} : (JSON.parse(raw) as Record<string, unknown>);
    return Object.fromEntries(Object.entries(parsed).filter(([, value]) => isControl(value))) as ControlMap;
  } catch {
    return {};
  }
}

let controls: ControlMap = readMap();
let active: string | null = appStorage.getItem(ACTIVE_KEY);
let version = 0;
const listeners = new Set<() => void>();
const notify = () => {
  version += 1;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function setLauncherControl(environmentId: string, control: LauncherControl | null): void {
  const next = { ...controls };
  if (control === null) delete next[environmentId];
  else next[environmentId] = control;
  controls = next;
  appStorage.setItem(CONTROL_KEY, JSON.stringify(next));
  notify();
}

export const launcherControl = (environmentId: string | null): LauncherControl | null => (environmentId === null ? null : (controls[environmentId] ?? null));

export function controlClientFor(environmentId: string | null): ControlClient | null {
  const control = launcherControl(environmentId);
  return control === null ? null : makeControlClient({ url: control.url, token: control.token, fetch: nativeFetch });
}

/** The host the app shows (its id), or null before one is picked. */
export const activeHostId = (): string | null => active;

export function setActiveHost(environmentId: string | null): void {
  active = environmentId;
  if (environmentId === null) appStorage.removeItem(ACTIVE_KEY);
  else appStorage.setItem(ACTIVE_KEY, environmentId);
  notify();
}

export const activeControlClient = (): ControlClient | null => controlClientFor(active);

/** Re-renders on any change of the active host or a launcher token. */
export function useControlVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}
