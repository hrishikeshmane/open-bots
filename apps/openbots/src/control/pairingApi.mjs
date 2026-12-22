// Control API routes for who may connect to this computer: pairing links' tickets, browsers on this
// computer asking to connect, phones (devices.mjs) and this computer's browsers (browsers.mjs). The
// table, and every check before a handler, are server.mjs's: so are the calls without a bearer (a
// ticket's redeem, a phone's claim, a browser's ask, collect, withdraw and upgrade), documented there.
// The scopes are scopes.mjs's.

import { activeRemote, remoteUrls } from "../remote/config.mjs";
import { GuardError } from "./fsguard.mjs";
import { REQUEST_REFUSALS } from "./pairingRequests.mjs";
import { LOCAL_ONLY_MESSAGE, MASTER_SCOPES } from "./scopes.mjs";

/** A phone renews its server session this long after pairing or its last renewal (sessions last 30 days; < 7 left). */
export const DEVICE_RENEW_AFTER_MS = 23 * 24 * 3_600_000;
/** Renewals a device may make in a day (a due one, plus retries of a lost answer). */
const RENEWS_PER_DAY = 3;
/** The pairing family's routes, and turning remote access on: the computer's own master token only, never a phone or a remote request. */
export function assertComputer(context) {
  if (context.remote || context.device !== null) throw new GuardError(403, LOCAL_ONLY_MESSAGE, "local_only");
}

/**
 * `tickets` (tickets.mjs), `browserRequests` (pairingRequests.mjs), `registry` (devices.mjs) and
 * `browserRegistry` (browsers.mjs) are server.mjs's, shared with its no-bearer calls;
 * `forgetDevice(device)` drops a device's pushes and server sessions; `mintDevicePairing(id)` makes
 * its narrowed server pairing; `deviceSessions` may be null (no phones).
 */
export function pairingRoutes({ paths, readJson, tickets, browserRequests, registry, browserRegistry, forgetDevice, mintDevicePairing, deviceSessions }) {
  /** The browser routes: the computer's own, never a phone or a remote request. */
  const assertLocalBrowser = (context) => {
    if (context.remote || context.device !== null) throw new GuardError(403, LOCAL_ONLY_MESSAGE, "local_only");
  };
  /** When each device last asked to renew (memory): `renewed` revokes its sessions from before then. */
  const renewals = new Map();
  /** Each device's renewals in the last day (memory). */
  const renewTimes = new Map();
  return [
    // A pairing link's one-time ticket (tickets.mjs): `openbots pair`/`open` mint one with the
    // master token; the web app redeems it (no bearer) before the bearer check (server.mjs). `browserId`
    // names the browser it will sign in: the server pairing minted beside it carries that name.
    ["POST", ["v1", "pairing", "tickets"], async (request, _params, context) => {
      await readJson(request);
      if (context.remote || context.device !== null) throw new GuardError(403, LOCAL_ONLY_MESSAGE, "local_only");
      return tickets.mint();
    }],
    // Browsers on this computer asking to connect (pairingRequests.mjs): the computer's prompt reads
    // them, and the owner types the code one of them shows. The ask and its collect (no bearer) are
    // answered before the bearer check (server.mjs).
    ["GET", ["v1", "pairing", "browser-requests"], (_request, _params, context) => {
      assertComputer(context);
      return { requests: browserRequests.waiting() };
    }],
    ["POST", ["v1", "pairing", "browser-requests", "approve"], async (request, _params, context) => {
      const body = await readJson(request, 1024);
      assertComputer(context);
      const approved = browserRequests.approve(body?.code);
      if (!approved.ok) throw new GuardError(409, REQUEST_REFUSALS[approved.code], approved.code);
      return { approved: approved.request };
    }],
    ["DELETE", ["v1", "pairing", "browser-requests"], (_request, _params, context) => {
      assertComputer(context);
      return { declined: browserRequests.declineAll() };
    }],
    // Phones (devices.mjs; docs/hld/phone-loop.md §7.6 to §7.8). The claim itself (no bearer) is
    // answered before the bearer check (server.mjs).
    ["POST", ["v1", "devices", "codes"], async (request, _params, context) => {
      const body = await readJson(request);
      if (context.remote) throw new GuardError(403, LOCAL_ONLY_MESSAGE, "local_only");
      const { record } = activeRemote(paths.controlDir);
      if (record === null || record.state !== "on") throw new GuardError(409, "Turn on remote access first: run `openbots remote enable` on this computer.", "remote_off");
      const minted = registry.mintCode(body?.label === undefined ? {} : { label: body.label });
      return { ...minted, link: `${remoteUrls(record).web}/pair/phone#code=${minted.code}` };
    }],
    ["GET", ["v1", "devices"], () => ({ devices: registry.list(), openCodes: registry.openCodes() })],
    // Browsers on this computer (browsers.mjs): each its own token from a pairing link. The list
    // (`current`: the caller), "Sign out others" (every browser but the caller, the old shared
    // token for good, and every link or ask not used yet), this browser's own sign-out, and one browser's.
    ["GET", ["v1", "browsers"], (_request, _params, context) => {
      assertLocalBrowser(context);
      return { browsers: browserRegistry.list(context.browser?.id ?? null), legacyUntil: browserRegistry.legacyUntil() };
    }],
    ["DELETE", ["v1", "browsers"], (_request, _params, context) => {
      assertLocalBrowser(context);
      // A link nobody used yet, or an ask not collected yet, would sign another browser in a moment later.
      tickets.voidAll();
      browserRequests.voidAll();
      return browserRegistry.revokeOthers(context.browser?.id ?? null);
    }],
    ["DELETE", ["v1", "browsers", "self"], (_request, _params, context) => {
      assertLocalBrowser(context);
      if (context.browser === null) throw new GuardError(400, "the computer's own token is not a browser's", "not_a_browser");
      return { revoked: browserRegistry.revoke(context.browser.id) !== null };
    }],
    ["DELETE", ["v1", "browsers", ":id"], (_request, params, context) => {
      assertLocalBrowser(context);
      if (browserRegistry.revoke(params.id) === null) throw new GuardError(404, "no such browser");
      return { revoked: true };
    }],
    ["DELETE", ["v1", "devices"], async () => {
      const revoked = registry.revokeAll();
      const results = [];
      for (const device of revoked) results.push({ id: device.id, ...(await forgetDevice(device)) });
      return { revoked: results };
    }],
    ["GET", ["v1", "devices", "self"], (_request, _params, context) => {
      const { record } = activeRemote(paths.controlDir);
      if (context.device === null) return { device: null, scopes: [...MASTER_SCOPES], local: !context.remote, remote: record === null ? null : remoteUrls(record) };
      const since = Date.parse(context.device.renewedAt ?? context.device.createdAt);
      return { device: context.device, scopes: context.device.scopes, local: false, remote: record === null ? null : remoteUrls(record), renewDueAt: new Date(since + DEVICE_RENEW_AFTER_MS).toISOString() };
    }],
    ["DELETE", ["v1", "devices", "self"], async (_request, _params, context) => {
      if (context.device === null) throw new GuardError(400, "the computer's own token is not a device", "not_a_device");
      const revoked = registry.revoke(context.device.id);
      return { revoked: revoked !== null, ...(revoked === null ? {} : await forgetDevice(revoked)) };
    }],
    ["POST", ["v1", "devices", "self", "renew"], async (request, _params, context) => {
      await readJson(request);
      if (context.device === null) throw new GuardError(400, "the computer's own token is not a device", "not_a_device");
      const { record } = activeRemote(paths.controlDir);
      if (record === null) throw new GuardError(409, "remote access is off", "remote_off");
      // Security review: only when due (or a retry with the token a lost answer left), a few a day,
      // so a stolen phone can't keep a fresh 2-minute pairing in hand to use after a revoke.
      const due = Date.now() >= Date.parse(context.device.renewedAt ?? context.device.createdAt) + DEVICE_RENEW_AFTER_MS;
      if (!due && context.device.via !== "previous") throw new GuardError(409, "not due yet", "not_due");
      const recent = (renewTimes.get(context.device.id) ?? []).filter((at) => Date.now() - at < 86_400_000);
      if (recent.length >= RENEWS_PER_DAY) throw new GuardError(429, "too many renewals today", "rate_limited");
      renewTimes.set(context.device.id, [...recent, Date.now()]);
      const pairing = await mintDevicePairing(context.device.id);
      renewals.set(context.device.id, Date.now());
      const controlToken = registry.rotate(context.device.id);
      return { controlToken, server: { url: remoteUrls(record).server, pairingCode: pairing.credential } };
    }],
    ["POST", ["v1", "devices", "self", "renewed"], async (request, _params, context) => {
      await readJson(request);
      if (context.device === null) throw new GuardError(400, "the computer's own token is not a device", "not_a_device");
      const since = renewals.get(context.device.id);
      if (since === undefined) throw new GuardError(409, "no renewal is waiting", "no_renewal");
      if (deviceSessions === null) throw new GuardError(503, "the launcher's server CLI isn't connected");
      const revoked = await deviceSessions.revokeSessions(context.device.id, { before: since });
      renewals.delete(context.device.id);
      return { revoked };
    }],
    ["DELETE", ["v1", "devices", ":id"], async (_request, params) => {
      const revoked = registry.revoke(params.id);
      if (revoked === null) throw new GuardError(404, "no such phone");
      return { revoked: true, ...(await forgetDevice(revoked)) };
    }],
  ];
}
