/**
 * A phone paired over remote access (docs/hld/phone-loop.md §7.7): the claim, its server pairing,
 * the device token's scopes and renewal. Everything remote comes from this origin's own
 * /openbots.json (`remoteConfig`), never from a link: a phishing link can carry a code at most.
 *
 *   pairThisPhone(code)     claim on the computer's launcher, pair with its server through the gate,
 *                           save the device token for that server
 *   useDeviceSelf()         this credential's scopes and device (GET /v1/devices/self), cached per token
 *   renewDeviceIfDue()      a fresh server pairing and a rotated token before the session ends
 */
import { claimDevice, cleanClaimCode, phoneLabel, type DeviceSelf } from "@open-bots/bot-kit/control";
import { humanizeConnectionError } from "@open-bots/bot-kit/readiness";
import { useEffect, useState } from "react";

import { t3 } from "../connection/client";
import { launcherControlClient, readLauncherControl, setLauncherControl, useLauncherControl, type LauncherControl } from "../connection/control";
import { setActiveEnvironment } from "../connection/hooks";
import { remoteConfig, runtimeConfigReady } from "../connection/runtimeConfig";
import { runCommand } from "./commands";

export type PairPhoneResult = { readonly ok: true; readonly environmentId: string } | { readonly ok: false; readonly error: string };

/** "Open this at your computer's tailnet address": the app isn't served over remote access here. */
export const NOT_REMOTE = "Open this on your phone, at your computer's remote address (the link from Add a phone).";

/** Claims `code`, pairs with the computer's server through the gate, saves the device token. */
export async function pairThisPhone(rawCode: string): Promise<PairPhoneResult> {
  await runtimeConfigReady;
  const remote = remoteConfig();
  if (remote === null) return { ok: false, error: NOT_REMOTE };
  const code = cleanClaimCode(rawCode);
  if (code === null) return { ok: false, error: "A code is 12 letters and digits, like ABCD-EFGH-JKLM." };
  const claimed = await claimDevice(remote.launcher, { code, label: phoneLabel(navigator.userAgent) });
  if (!claimed.ok) return { ok: false, error: claimed.error };
  const control: LauncherControl = { environmentId: "", url: new URL(remote.launcher).origin, token: claimed.value.controlToken, device: true };
  // The server URL the launcher names must be this origin's own remote server.
  if (new URL(claimed.value.server.url).origin !== new URL(remote.server).origin) {
    await launcherControlClient(control)?.devices.signOut();
    return { ok: false, error: "Your computer named another server address. Nothing was paired." };
  }
  const paired = await runCommand(t3.servers.pair, { host: new URL(remote.server).origin, pairingCode: claimed.value.server.pairingCode });
  if (!paired.ok) {
    // A launcher token without its server session is no use: sign it out again.
    await launcherControlClient(control)?.devices.signOut();
    return { ok: false, error: humanizeConnectionError(paired.error) ?? "Pairing with your computer's server failed. Make a new code and try again." };
  }
  setLauncherControl(paired.value, { url: control.url, token: control.token, device: true });
  setActiveEnvironment(paired.value);
  return { ok: true, environmentId: paired.value };
}

type SelfState = { readonly status: "loading" } | { readonly status: "ok"; readonly value: DeviceSelf } | { readonly status: "error"; readonly httpStatus: number; readonly error: string };

const selfCache = new Map<string, Promise<SelfState>>();

function loadSelf(control: LauncherControl): Promise<SelfState> {
  const key = `${control.url}\u0000${control.token}`;
  const cached = selfCache.get(key);
  if (cached !== undefined) return cached;
  const client = launcherControlClient(control);
  const pending = (client === null ? Promise.resolve({ status: "error", httpStatus: 0, error: "no launcher" } as const) : client.devices.self().then((result): SelfState => (result.ok ? { status: "ok", value: result.value } : { status: "error", httpStatus: result.status, error: result.error }))).then((state) => {
    // A failure is asked again next time.
    if (state.status === "error") selfCache.delete(key);
    return state;
  });
  selfCache.set(key, pending);
  return pending;
}

/** This credential's scopes and device: `loading`, `ok` or `error` (401: this phone was signed out). */
export function useDeviceSelf(): SelfState | null {
  const control = useLauncherControl();
  const [state, setState] = useState<SelfState | null>(null);
  useEffect(() => {
    if (control === null) {
      setState(null);
      return;
    }
    let live = true;
    setState({ status: "loading" });
    void loadSelf(control).then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, [control]);
  return state;
}

/** Drops the cached scopes (after a sign-out or a renewal). */
export function forgetDeviceSelf(): void {
  selfCache.clear();
}

let renewing: Promise<void> | null = null;

/**
 * Before the phone's server session ends (it lasts 30 days with no refresh): a fresh narrowed
 * pairing exchanged through the gate (the same address replaces the saved route), the rotated
 * launcher token saved, then the sessions from before are revoked. Once at a time; quiet on failure
 * (the next start tries again, and the old token keeps working for its grace).
 */
export function renewDeviceIfDue(now: number = Date.now()): Promise<void> {
  if (renewing !== null) return renewing;
  renewing = (async () => {
    const control = readLauncherControl();
    if (control === null || !control.device) return;
    const self = await loadSelf(control);
    if (self.status !== "ok" || self.value.device === null || self.value.renewDueAt === undefined) return;
    if (Date.parse(self.value.renewDueAt) > now) return;
    // This origin's own remote server, checked before the renewal (round 3: a mismatch found after
    // it would leave a rotated token and no new session for weeks).
    const remote = remoteConfig();
    if (remote === null || self.value.remote === null || new URL(self.value.remote.server).origin !== new URL(remote.server).origin) return;
    const client = launcherControlClient(control);
    const renewed = await client?.devices.renew();
    if (!renewed?.ok) return;
    // Saved first: the old token stops as soon as the new one is used.
    setLauncherControl(control.environmentId, { url: control.url, token: renewed.value.controlToken, device: true });
    forgetDeviceSelf();
    // Only this origin's own remote server, never one the answer names (security review, round 2).
    if (new URL(renewed.value.server.url).origin !== new URL(remote.server).origin) return;
    const paired = await runCommand(t3.servers.pair, { host: new URL(remote.server).origin, pairingCode: renewed.value.server.pairingCode });
    if (!paired.ok) return;
    await launcherControlClient(readLauncherControl(control.environmentId))?.devices.renewed();
  })().finally(() => {
    renewing = null;
  });
  return renewing;
}
