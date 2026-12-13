// A phone's session on the server (docs/hld/phone-loop.md §7.6, Fable r1 change 3), through the
// pinned server's own CLI against the isolated home (never the network):
//
//   auth pairing create --ttl 2m --label openbots-device:<id>
//                       --scope orchestration:read --scope orchestration:operate
//
// No `filesystem:read` (Fable change 3: with `projectsCreateNew` it reads any file the server's
// user can), and none of terminal, providers, settings, file writes, source control, preview or
// environment maintenance. The pairing's label carries into the session it is exchanged for
// (measured at the pin: EnvironmentAuth issues the session with `client.label = grant.label`), so a
// revoke finds every session of a device by it: `auth session list --json`, then `auth session
// revoke <id>` (which also closes its live socket).
//
// What `orchestration:operate` still lets a stolen phone do, said plainly (Fable change 3): send
// messages and answer any card (including its own Bots' approvals), launch threads in any folder on
// the Bots instances, switch a thread's model (`provider.switch`, a dearer one too), start
// delegated tasks and import agent sessions. None of it widens what a Bot may do: the sandbox,
// each Bot's permission level (control/permissions.mjs) and the per-Bot caps are the boundary, not
// the scope. Revoke the phone.
import { spawnSync } from "node:child_process";

import { cleanEnv } from "../env.mjs";
import { browserSessionLabel } from "../control/browsers.mjs";
import { deviceSessionLabel } from "../control/devices.mjs";

export const DEVICE_PAIRING_TTL = "2m";
export const DEVICE_SERVER_SCOPES = Object.freeze(["orchestration:read", "orchestration:operate"]);

const run = ({ command, env = {}, t3Home }, args, timeout = 30_000) =>
  spawnSync(command, [...args, "--base-dir", t3Home], { cwd: t3Home, encoding: "utf8", env: cleanEnv({ ...env, T3CODE_TELEMETRY_ENABLED: "false" }), timeout });

const lastLine = (result) => (result.stderr || result.stdout || result.error?.message || String(result.status)).trim().split("\n").at(-1);

const jsonOf = (text) => {
  const at = String(text).search(/[[{]/);
  return at === -1 ? null : JSON.parse(String(text).slice(at));
};

/** The argument list for a device's narrowed pairing (exported for the test that pins it). */
export const devicePairingArgs = (deviceId) => ["auth", "pairing", "create", "--json", "--ttl", DEVICE_PAIRING_TTL, "--label", deviceSessionLabel(deviceId), ...DEVICE_SERVER_SCOPES.flatMap((scope) => ["--scope", scope])];

/**
 * An approved browser's pairing on this computer (control/pairingRequests.mjs): what `openbots pair`
 * mints (label `bot-web:<browser id>`, control/browsers.mjs browserSessionLabel, so Settings joins the
 * session to the browser's launcher token; the server's own scopes for a paired browser), for 2
 * minutes, since the browser exchanges it at once.
 */
export const browserPairingArgs = (browserId = null) => ["auth", "pairing", "create", "--json", "--ttl", DEVICE_PAIRING_TTL, "--label", browserId === null ? "bot-web" : browserSessionLabel(browserId)];

/** The device's sessions in a `auth session list --json` answer: `[{ sessionId, issuedAt }]`, not revoked. */
export function deviceSessionsIn(listJson, deviceId) {
  const sessions = Array.isArray(listJson) ? listJson : (listJson?.sessions ?? []);
  const label = deviceSessionLabel(deviceId);
  return sessions.filter((session) => typeof session?.sessionId === "string" && !session.revokedAt && session.client?.label === label).map((session) => ({ sessionId: session.sessionId, issuedAt: session.issuedAt ?? null, expiresAt: session.expiresAt ?? null }));
}

const DEVICE_LABEL = /^openbots-device:(dev_[0-9a-f]{16})$/;

/** Every device-labelled session (`kind: "session"`) and open pairing (`kind: "pairing"`) in the two lists: `[{ kind, id, deviceId, issuedAt }]`. */
export function deviceCredentialsIn(sessionsJson, pairingsJson) {
  const sessions = Array.isArray(sessionsJson) ? sessionsJson : (sessionsJson?.sessions ?? []);
  const pairings = Array.isArray(pairingsJson) ? pairingsJson : (pairingsJson?.pairings ?? []);
  const out = [];
  for (const session of sessions) {
    const match = DEVICE_LABEL.exec(String(session?.client?.label ?? ""));
    if (match && typeof session.sessionId === "string" && !session.revokedAt) out.push({ kind: "session", id: session.sessionId, deviceId: match[1], issuedAt: session.issuedAt ?? null });
  }
  for (const pairing of pairings) {
    const match = DEVICE_LABEL.exec(String(pairing?.label ?? ""));
    if (match && typeof pairing.id === "string") out.push({ kind: "pairing", id: pairing.id, deviceId: match[1], issuedAt: pairing.createdAt ?? null });
  }
  return out;
}

/**
 * `{ mintPairing, revokeSessions, reconcile, sessions }` with the server CLI (`t3`: { command, env, t3Home }).
 * Security review of phase C: a revoke takes the device's open (unexchanged) pairings too, and
 * `reconcile(knownIds)` revokes any device-labelled session or pairing whose device is gone (a
 * pairing exchanged in the moment of a revoke, a launcher that stopped mid-revoke).
 */
export function createDeviceSessions(t3, { runCli = run } = {}) {
  const listJson = (args, what) => {
    const result = runCli(t3, args);
    if (result.status !== 0) throw new Error(`the server's \`${what}\` failed: ${lastLine(result)}`);
    return jsonOf(result.stdout);
  };
  const list = (deviceId) => deviceSessionsIn(listJson(["auth", "session", "list", "--json"], "auth session list"), deviceId);
  const credentials = () => deviceCredentialsIn(listJson(["auth", "session", "list", "--json"], "auth session list"), listJson(["auth", "pairing", "list", "--json"], "auth pairing list"));
  const revokeOne = (credential) => {
    const args = credential.kind === "session" ? ["auth", "session", "revoke", credential.id] : ["auth", "pairing", "revoke", credential.id];
    const result = runCli(t3, args, 15_000);
    if (result.status !== 0) throw new Error(`the server's \`auth ${credential.kind} revoke\` failed: ${lastLine(result)}`);
  };
  const mint = (args) => {
    const result = runCli(t3, args);
    if (result.status !== 0) throw new Error(`the server's \`auth pairing create\` failed: ${lastLine(result)}`);
    const parsed = jsonOf(result.stdout);
    const credential = parsed?.credential ?? parsed?.token ?? parsed?.pairingToken;
    if (typeof credential !== "string" || credential === "") throw new Error("the server's pairing answer had no credential");
    return { credential };
  };
  return {
    mintPairing: (deviceId) => mint(devicePairingArgs(deviceId)),
    mintBrowserPairing: (browserId = null) => mint(browserPairingArgs(browserId)),
    /**
     * Revokes the device's sessions and its open pairings (a revoke). With `before` (epoch ms; a
     * renewal done): only its sessions issued before then, and only once a newer one exists.
     */
    revokeSessions(deviceId, { before } = {}) {
      if (before !== undefined) {
        let targets = list(deviceId);
        const newer = targets.some((session) => Date.parse(session.issuedAt ?? "") >= before);
        targets = newer ? targets.filter((session) => Date.parse(session.issuedAt ?? "") < before) : [];
        for (const session of targets) revokeOne({ kind: "session", id: session.sessionId });
        return targets.length;
      }
      // Sessions first (security review, round 2): a failing pairing list must not leave them alive.
      const sessions = deviceCredentialsIn(listJson(["auth", "session", "list", "--json"], "auth session list"), []).filter((credential) => credential.deviceId === deviceId);
      for (const credential of sessions) revokeOne(credential);
      const pairings = deviceCredentialsIn([], listJson(["auth", "pairing", "list", "--json"], "auth pairing list")).filter((credential) => credential.deviceId === deviceId);
      for (const credential of pairings) revokeOne(credential);
      return sessions.length;
    },
    /**
     * Revokes every device-labelled session and pairing whose device isn't known; how many.
     * `knownIds()` is asked after the server's lists are read (round 2): a phone that claims in
     * between is then known, so its fresh pairing isn't taken for an orphan.
     */
    reconcile(knownIds) {
      const listed = credentials();
      const known = new Set(typeof knownIds === "function" ? knownIds() : knownIds);
      const orphans = listed.filter((credential) => !known.has(credential.deviceId));
      for (const credential of orphans) revokeOne(credential);
      return orphans.length;
    },
    sessions: list,
  };
}
