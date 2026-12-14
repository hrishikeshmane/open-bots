// Control API routes for remote access (../remote/): its status, what Tailscale still needs, a check now,
// off, and on (the CLI's own flow, started by the computer's master token only). The table, and every
// check before a handler, are server.mjs's; the scopes are scopes.mjs's.
//
//   GET    /v1/remote, POST /v1/remote/check|off       remote access status, a check now, turn it off (admin)
//   GET    /v1/remote/setup                            what Tailscale still needs before remote access can be on (admin; read-only)
//   POST   /v1/remote/on {}                            turn it on: the CLI's own flow in the background, `turnOn` in GET /v1/remote
//                                                     (master token, local only: ../remote/turnOn.mjs)
import { activeRemote, remoteUrls, turnRemoteOff } from "../remote/config.mjs";
import { GuardError } from "./fsguard.mjs";
import { assertComputer } from "./pairingApi.mjs";

/**
 * `registry`: the phones (devices.mjs); `remoteTurnOn`: the web app's turn-on job (../remote/turnOn.mjs),
 * null when this launcher can't; `remoteSetup`, `remoteVerifier` may be null; `onRemoteOff()` after
 * this API turned remote access off; `gateStatus()`, `routerStatus()`: the supervisor's, or null.
 */
export function remoteRoutes({ paths, readJson, registry, remoteTurnOn, remoteSetup, remoteVerifier, onRemoteOff, gateStatus, routerStatus }) {
  const remoteStatus = () => {
    const { record, state, stored } = activeRemote(paths.controlDir);
    return {
      state,
      host: stored?.host ?? null,
      ports: stored?.ports ?? null,
      owner: stored?.owner?.login ?? null,
      urls: record === null ? null : remoteUrls(record),
      verifiedAt: stored?.verifiedAt ?? null,
      off: stored?.state === "off" ? stored.off : state === "off" && stored?.state === "on" ? { at: null, reason: "Not verified for over 25 minutes: Tailscale may be logged out or stopped." } : null,
      problem: stored?.problem ?? null,
      devices: registry.list().length,
      gate: gateStatus(),
      router: routerStatus(),
      layout: stored?.layout ?? null,
      turnOn: remoteTurnOn?.status() ?? null,
    };
  };
  return [
    // Remote access (../remote/): the status, what Tailscale still needs, a check now, off, and on:
    // the CLI's own flow, started by the computer's master token only (never a phone).
    ["GET", ["v1", "remote"], () => remoteStatus()],
    ["GET", ["v1", "remote", "setup"], async () => {
      if (remoteSetup === null) throw new GuardError(503, "this launcher can't read Tailscale", "unavailable");
      return remoteSetup();
    }],
    ["POST", ["v1", "remote", "on"], async (request, _params, context) => {
      await readJson(request);
      assertComputer(context);
      if (activeRemote(paths.controlDir).state === "on") return remoteStatus();
      if (remoteTurnOn === null) throw new GuardError(503, "This OpenBots can't turn remote access on from the app.", "unavailable");
      if (!remoteTurnOn.start()) throw new GuardError(409, "Remote access is being turned on already.", "turning_on");
      return remoteStatus();
    }],
    ["POST", ["v1", "remote", "check"], async (request) => {
      await readJson(request);
      if (remoteVerifier === null) throw new GuardError(503, "this launcher doesn't verify remote access");
      await remoteVerifier();
      return remoteStatus();
    }],
    ["POST", ["v1", "remote", "off"], async (request) => {
      await readJson(request);
      turnRemoteOff(paths.controlDir, "Turned off on this computer.");
      registry.voidCodes();
      onRemoteOff();
      return remoteStatus();
    }],
  ];
}
