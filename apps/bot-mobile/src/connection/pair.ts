/**
 * Pairing this app with an OpenBots host, from a parsed link (lib/pairingLink.ts):
 *
 * - a computer link: the launcher's one-time ticket swapped for the computer's token on its loopback
 *   launcher, then the server pairing through the adapter (bot-web's features/connection/PairRoute.tsx);
 * - a phone link: the computer's remote URLs from its own /openbots.json (never from the link), a claim
 *   as a native device (`X-OpenBots-Client: native`), then the narrowed server pairing through the gate
 *   (bot-web's lib/devices.ts `pairThisPhone`).
 *
 * Each host is saved apart (the adapter's catalog keeps every server; the launcher token is per server),
 * so the owner can pair several computers and switch between them.
 */
import { claimDevice, makeControlClient, redeemPairingTicket, signOutPhone, type DeviceClaim, type PhoneSignOut } from "@open-bots/bot-kit/control";
import { humanizeConnectionError } from "@open-bots/bot-kit/readiness";
import { reservedServerReason } from "@open-bots/t3-adapter";
import { Platform } from "react-native";

import type { PairingLink } from "../lib/pairingLink";
import { runCommand, t3 } from "./client";
import { controlClientFor, launcherControl, nativeFetch, setActiveHost, setLauncherControl } from "./control";

export type PairResult = { readonly ok: true; readonly environmentId: string; readonly launcher: boolean } | { readonly ok: false; readonly error: string };

const AGAIN = "Run `openbots pair` on the computer for a fresh link.";
const phoneLabel = () => (Platform.OS === "ios" ? (Platform.isPad ? "iPad" : "iPhone") : "Android phone");

async function pairServer(input: { readonly pairingUrl: string } | { readonly host: string; readonly pairingCode: string }): Promise<{ readonly ok: true; readonly environmentId: string } | { readonly ok: false; readonly error: string }> {
  const paired = await runCommand(t3.servers.pair, input);
  if (paired.ok) return { ok: true, environmentId: paired.value };
  return { ok: false, error: humanizeConnectionError(paired.error) ?? paired.error };
}

async function pairComputer(link: Extract<PairingLink, { kind: "computer" }>): Promise<PairResult> {
  let control: { readonly url: string; readonly token: string } | null = null;
  if (link.control !== null) {
    if (reservedServerReason(link.control.url) !== null) return { ok: false, error: reservedServerReason(link.control.url)! };
    if ("ticket" in link.control) {
      const redeemed = await redeemPairingTicket(link.control.url, link.control.ticket, nativeFetch);
      if (!redeemed.ok) {
        if (redeemed.status === 0) return { ok: false, error: `Can't reach the computer at ${link.control.url}. This link works only on that computer (its simulator). On a phone, use Add a phone: \`openbots pair --phone\`.` };
        if (redeemed.code === "ticket_used") return { ok: false, error: `This pairing link was already used (each link works once). ${AGAIN}` };
        if (redeemed.code === "ticket_expired") return { ok: false, error: `This pairing link has expired (it works for one minute). ${AGAIN}` };
        return { ok: false, error: `${redeemed.error} ${AGAIN}` };
      }
      control = { url: link.control.url, token: redeemed.token };
    } else control = link.control;
  }
  const paired = await pairServer({ pairingUrl: link.serverPairingUrl });
  if (!paired.ok) return paired;
  if (control !== null) setLauncherControl(paired.environmentId, { url: control.url, token: control.token, device: false });
  setActiveHost(paired.environmentId);
  return { ok: true, environmentId: paired.environmentId, launcher: control !== null };
}

interface RemoteConfig {
  readonly server: string;
  readonly launcher: string;
}

/** The computer's remote URLs from its own /openbots.json (as bot-web reads its origin's). */
async function remoteConfigOf(origin: string): Promise<RemoteConfig | null> {
  try {
    const response = await nativeFetch(`${origin}/openbots.json`, { headers: { accept: "application/json" } });
    if (!response.ok) return null;
    const body = (await response.json()) as { remote?: { server?: unknown; launcher?: unknown } } | null;
    const server = body?.remote?.server;
    const launcher = body?.remote?.launcher;
    if (typeof server !== "string" || typeof launcher !== "string") return null;
    // Only the same computer: the remote names must be https on the link's own host.
    const host = new URL(origin).hostname;
    const same = (value: string) => {
      const url = new URL(value);
      return url.protocol === "https:" && url.hostname === host;
    };
    return same(server) && same(launcher) ? { server: new URL(server).origin, launcher: new URL(launcher).origin } : null;
  } catch {
    return null;
  }
}

async function pairPhone(link: Extract<PairingLink, { kind: "phone" }>): Promise<PairResult> {
  const remote = await remoteConfigOf(link.origin);
  if (remote === null) return { ok: false, error: `Can't reach OpenBots at ${link.origin}. Check that this phone is on your tailnet and remote access is on (\`openbots url\`).` };
  const claimed = await claimDevice(remote.launcher, { code: link.code, label: phoneLabel() }, nativeFetch);
  if (!claimed.ok) return { ok: false, error: claimed.error };
  return finishDevicePairing(remote, claimed.value);
}

async function finishDevicePairing(remote: RemoteConfig, claim: DeviceClaim): Promise<PairResult> {
  const temporary = { url: remote.launcher, token: claim.controlToken, device: true, remoteServer: remote.server } as const;
  const revoke = () => makeControlClient({ url: temporary.url, token: temporary.token, fetch: nativeFetch }).devices.signOut();
  // The server the launcher names must be the computer's own remote server.
  if (new URL(claim.server.url).origin !== remote.server) {
    await revoke();
    return { ok: false, error: "Your computer named another server address. Nothing was paired." };
  }
  const paired = await pairServer({ host: remote.server, pairingCode: claim.server.pairingCode });
  if (!paired.ok) {
    // A launcher token without its server session is no use: sign it out again.
    await revoke();
    return { ok: false, error: paired.error };
  }
  setLauncherControl(paired.environmentId, temporary);
  setActiveHost(paired.environmentId);
  return { ok: true, environmentId: paired.environmentId, launcher: true };
}

export function pairWithLink(link: PairingLink): Promise<PairResult> {
  if (link.kind === "invalid") return Promise.resolve({ ok: false, error: link.reason });
  return link.kind === "computer" ? pairComputer(link) : pairPhone(link);
}

const renewing = new Map<string, Promise<void>>();

/**
 * A phone's renewal (bot-web lib/devices.ts `renewDeviceIfDue`): before its server session ends (30
 * days), a fresh narrowed pairing on the same remote server and a rotated launcher token, then the
 * sessions from before revoked. Quiet on failure: the next start tries again.
 */
export function renewDeviceIfDue(environmentId: string, now: number = Date.now()): Promise<void> {
  const running = renewing.get(environmentId);
  if (running !== undefined) return running;
  const work = (async () => {
    const control = launcherControl(environmentId);
    if (control === null || !control.device || control.remoteServer === undefined) return;
    const client = controlClientFor(environmentId);
    const self = await client?.devices.self();
    if (!self?.ok || self.value.device === null || self.value.renewDueAt === undefined || Date.parse(self.value.renewDueAt) > now) return;
    const renewed = await client?.devices.renew();
    if (!renewed?.ok) return;
    setLauncherControl(environmentId, { ...control, token: renewed.value.controlToken });
    if (new URL(renewed.value.server.url).origin !== control.remoteServer) return;
    const paired = await pairServer({ host: control.remoteServer, pairingCode: renewed.value.server.pairingCode });
    if (!paired.ok) return;
    await controlClientFor(environmentId)?.devices.renewed();
  })().finally(() => renewing.delete(environmentId));
  renewing.set(environmentId, work);
  return work;
}

/** Whether forgetting a host can sign this phone out of it too: a phone with its own key there. */
export const signsOutOf = (environmentId: string): boolean => launcherControl(environmentId)?.device === true;

/**
 * Forgets a host on this phone. A phone signs itself out there first; when the computer didn't confirm
 * that, nothing is forgotten (its key is what trying again needs) and the answer says why, unless
 * `anyway`: the owner was told it may stay signed in there.
 */
export async function forgetHost(environmentId: string, { anyway = false }: { readonly anyway?: boolean } = {}): Promise<PhoneSignOut> {
  const client = signsOutOf(environmentId) && !anyway ? controlClientFor(environmentId) : null;
  if (client !== null) {
    const signedOut = await signOutPhone(client.devices.signOut, (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    if (!signedOut.told) return signedOut;
  }
  setLauncherControl(environmentId, null);
  await runCommand(t3.servers.remove, environmentId as never);
  return { told: true };
}
