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
import { spawn } from "node:child_process";

import { cleanEnv } from "../env.mjs";
import { browserSessionLabel } from "../control/browsers.mjs";
import { deviceSessionLabel } from "../control/devices.mjs";

export const DEVICE_PAIRING_TTL = "2m";
/**
 * What a paired browser may do on the server: the server's own standard scopes for one, without
 * `source-control:write`. No OpenBots screen commits, pushes or answers a pull request, and a code
 * without it can't be spent on a full-access link or outside agent (the server asks for that scope
 * first, and leaves the code unused). packages/t3-adapter/src/signIns.test.ts compares it with the server's list.
 */
export const BROWSER_SERVER_SCOPES = Object.freeze([
  "orchestration:read",
  "orchestration:operate",
  "settings:write",
  "providers:manage",
  "environment:maintain",
  "preview:operate",
  "diagnostics:read",
  "terminal:read",
  "terminal:operate",
  "filesystem:read",
  "filesystem:write",
  "relay:read",
  "access:read",
  "access:write",
  "relay:write",
]);
export const DEVICE_SERVER_SCOPES = Object.freeze(["orchestration:read", "orchestration:operate"]);

/**
 * One run of the server's CLI, off the launcher's thread: spawnSync's `{ status, signal, stdout,
 * stderr, error }` with the same command, cwd, environment and timeout. Each run boots the
 * server's binary; on the thread the two lists of a reconcile held every Bot's permission check
 * for 1.4 s at a start.
 */
const run = ({ command, env = {}, t3Home }, args, timeout = 30_000) =>
  new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, [...args, "--base-dir", t3Home], { cwd: t3Home, env: cleanEnv({ ...env, T3CODE_TELEMETRY_ENABLED: "false" }), timeout, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      resolve({ status: null, signal: null, stdout: "", stderr: "", error });
      return;
    }
    const out = [];
    const err = [];
    let failed;
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", (error) => {
      failed = error;
      // It never started: there is no exit to wait for.
      if (child.pid === undefined) resolve({ status: null, signal: null, stdout: "", stderr: "", error });
    });
    child.on("close", (status, signal) => resolve({ status, signal, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), ...(failed === undefined ? {} : { error: failed }) }));
  });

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
 * session to the browser's launcher token; BROWSER_SERVER_SCOPES), for 2 minutes, since the
 * browser exchanges it at once.
 */
export const browserPairingArgs = (browserId = null, ttl = DEVICE_PAIRING_TTL) => ["auth", "pairing", "create", "--json", "--ttl", ttl, "--label", browserId === null ? "bot-web" : browserSessionLabel(browserId), ...BROWSER_SERVER_SCOPES.flatMap((scope) => ["--scope", scope])];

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
 *
 * Each returns a promise, and they run one at a time in the order they were asked, as they did
 * on the launcher's thread: a revoke asked while a pairing is being made lists that pairing, and a
 * reconcile never reads its lists between another call's steps. `runCli` (tests) may answer at once.
 */
export function createDeviceSessions(t3, { runCli = run } = {}) {
  let turn = Promise.resolve();
  /** `work()` after every call asked before it has finished (whatever their outcome). */
  const inTurn = (work) => {
    const mine = turn.then(work);
    turn = mine.then(
      () => undefined,
      () => undefined,
    );
    return mine;
  };
  const listJson = async (args, what) => {
    const result = await runCli(t3, args);
    if (result.status !== 0) throw new Error(`the server's \`${what}\` failed: ${lastLine(result)}`);
    return jsonOf(result.stdout);
  };
  const list = async (deviceId) => deviceSessionsIn(await listJson(["auth", "session", "list", "--json"], "auth session list"), deviceId);
  const credentials = async () => {
    const sessions = await listJson(["auth", "session", "list", "--json"], "auth session list");
    return deviceCredentialsIn(sessions, await listJson(["auth", "pairing", "list", "--json"], "auth pairing list"));
  };
  const revokeOne = async (credential) => {
    const args = credential.kind === "session" ? ["auth", "session", "revoke", credential.id] : ["auth", "pairing", "revoke", credential.id];
    const result = await runCli(t3, args, 15_000);
    if (result.status !== 0) throw new Error(`the server's \`auth ${credential.kind} revoke\` failed: ${lastLine(result)}`);
  };
  const mint = async (args) => {
    const result = await runCli(t3, args);
    if (result.status !== 0) throw new Error(`the server's \`auth pairing create\` failed: ${lastLine(result)}`);
    const parsed = jsonOf(result.stdout);
    const credential = parsed?.credential ?? parsed?.token ?? parsed?.pairingToken;
    if (typeof credential !== "string" || credential === "") throw new Error("the server's pairing answer had no credential");
    return { credential };
  };
  return {
    mintPairing: (deviceId) => inTurn(() => mint(devicePairingArgs(deviceId))),
    mintBrowserPairing: (browserId = null) => inTurn(() => mint(browserPairingArgs(browserId))),
    /**
     * Revokes the device's sessions and its open pairings (a revoke). With `before` (epoch ms; a
     * renewal done): only its sessions issued before then, and only once a newer one exists.
     */
    revokeSessions: (deviceId, { before } = {}) =>
      inTurn(async () => {
        if (before !== undefined) {
          let targets = await list(deviceId);
          const newer = targets.some((session) => Date.parse(session.issuedAt ?? "") >= before);
          targets = newer ? targets.filter((session) => Date.parse(session.issuedAt ?? "") < before) : [];
          for (const session of targets) await revokeOne({ kind: "session", id: session.sessionId });
          return targets.length;
        }
        // Sessions first (security review, round 2): a failing pairing list must not leave them alive.
        const sessions = deviceCredentialsIn(await listJson(["auth", "session", "list", "--json"], "auth session list"), []).filter((credential) => credential.deviceId === deviceId);
        for (const credential of sessions) await revokeOne(credential);
        const pairings = deviceCredentialsIn([], await listJson(["auth", "pairing", "list", "--json"], "auth pairing list")).filter((credential) => credential.deviceId === deviceId);
        for (const credential of pairings) await revokeOne(credential);
        return sessions.length;
      }),
    /**
     * Revokes every device-labelled session and pairing whose device isn't known; how many.
     * `knownIds()` is asked after the server's lists are read (round 2): a phone that claims in
     * between is then known, so its fresh pairing isn't taken for an orphan.
     */
    reconcile: (knownIds) =>
      inTurn(async () => {
        const listed = await credentials();
        const known = new Set(typeof knownIds === "function" ? knownIds() : knownIds);
        const orphans = listed.filter((credential) => !known.has(credential.deviceId));
        for (const credential of orphans) await revokeOne(credential);
        return orphans.length;
      }),
    sessions: (deviceId) => inTurn(() => list(deviceId)),
  };
}

/**
 * An approved browser's pairing code, made only while this install's server holds its port
 * (serverGuard.mjs `guard.check()`): checked before the pairing is made and again once it is in
 * hand, since it is made off the launcher's thread (about a second).
 */
export function guardedBrowserPairing(sessions, guard) {
  const refuseUnlessOurs = () => {
    const verdict = guard.check();
    if (!verdict.ok) throw new Error(`no pairing for a browser: ${verdict.reason ?? "this install's server doesn't hold its port"}`);
  };
  return async (browserId) => {
    refuseUnlessOurs();
    const { credential } = await sessions.mintBrowserPairing(browserId);
    refuseUnlessOurs();
    return credential;
  };
}
