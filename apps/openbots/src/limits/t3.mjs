// How the limits worker reaches T3: the adapter's script client (`withRoutinesSession`, one
// WebSocket RPC session per look) with a bearer the launcher mints for itself:
// `t3 auth session issue --label openbots-launcher --scope orchestration:read --scope
// orchestration:operate` (list routines and runs, `scheduledTasks.setEnabled`), 24 hours, cached
// in <state>/run/launcher-t3-session.json (0600), re-minted an hour before it ends or when T3 says
// it is no longer valid. The session it replaces is revoked, and so is the current one when the
// launcher stops (`close()`). `openbots token --prune` only ever revokes `openbots-scripts` sessions.
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";

import { diskFullText, LOW_DISK_BYTES, roomWords } from "../diskSpace.mjs";
import { cleanEnv } from "../env.mjs";
import { parseIssuedSession } from "../scriptToken.mjs";
import { isUnauthorized } from "../serverGuard.mjs";
import { loadScriptClient } from "./kit.mjs";

export const LAUNCHER_SESSION_LABEL = "openbots-launcher";
export const LAUNCHER_SESSION_SCOPES = Object.freeze(["orchestration:read", "orchestration:operate"]);
const SESSION_TTL = "24h";
const RENEW_BEFORE_MS = 3_600_000;

const t3Run = ({ command, env = {}, t3Home }, args, timeout) =>
  spawnSync(command, [...args, "--base-dir", t3Home], { cwd: t3Home, encoding: "utf8", env: cleanEnv({ ...env, T3CODE_TELEMETRY_ENABLED: "false" }), timeout });

/**
 * t3Run off the launcher's thread: the same command, cwd, environment and timeout, and spawnSync's
 * `{ status, signal, stdout, stderr, error }`. A run of the server's CLI boots its 170 MB binary
 * (about 0.9 s here), which held every Bot's permission check while it ran.
 */
const t3RunAsync = ({ command, env = {}, t3Home }, args, timeout) =>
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
    });
    child.on("close", (status, signal) => resolve({ status, signal, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8"), ...(failed === undefined ? {} : { error: failed }) }));
  });

const DISK_FULL_WORDS = "its disk is full";

/**
 * The first and the longest wait before the session is tried again after a mint failed on a full
 * disk (#119: every worker retried on its own, about once a second at
 * first, each try a blocking run of the server's CLI and a log line). It doubles, with jitter (each
 * wait between half and the whole); a free-space probe ends a wait at once when room comes back, so
 * the cap is never what a person waits for.
 */
export const DISK_HOLD_FIRST_MS = 2_000;
export const DISK_HOLD_MAX_MS = 300_000;
/** Room is back when this much more is free than when the mint failed (and at least LOW_DISK_BYTES): a log line freeing a little is not. */
const ROOM_BACK_BYTES = 16 * 1024 * 1024;

/**
 * What a failed server command said, for the launcher's log: "its disk is full" when it was that
 * (a full disk logged `failed: }`, the last line of a JSON stack, five times a second),
 * else its last line that holds words and is no stack frame, else its exit status.
 */
export function failureWords(result) {
  const text = `${result.stderr || ""}\n${result.stdout || ""}`;
  if (diskFullText(text)) return DISK_FULL_WORDS;
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => /[A-Za-z]{3}/.test(line) && !/^at\s/.test(line));
  return lines.at(-1) ?? `exit ${result.status}`;
}

const issueArgs = ({ label, scopes, ttl }) => ["auth", "session", "issue", "--json", "--ttl", ttl, "--label", label, ...scopes.flatMap((scope) => ["--scope", scope])];
const issued = (result) => {
  if (result.status !== 0) {
    const words = failureWords(result);
    const error = new Error(`the server's \`auth session issue\` failed: ${words}`);
    // cachedSession backs off on this code; a worker's shell watch leaves it unsaid (the session says it once).
    if (words === DISK_FULL_WORDS) error.code = "disk_full";
    throw error;
  }
  return parseIssuedSession(result.stdout);
};
const revoked = (result) => {
  if (result.status !== 0) throw new Error(`the server's \`auth session revoke\` failed: ${failureWords(result)}`);
};

/** Mints a session with the pinned `t3` (the supervisor's command and env), against the isolated home: the launcher's own by default. */
export function mintWithT3Cli(t3, { label = LAUNCHER_SESSION_LABEL, scopes = LAUNCHER_SESSION_SCOPES, ttl = SESSION_TTL } = {}) {
  return () => issued(t3Run(t3, issueArgs({ label, scopes, ttl }), 60_000));
}

/** Revokes one session by id with the pinned `t3` (best effort: a session already gone is fine). */
export function revokeWithT3Cli(t3) {
  return (sessionId) => revoked(t3Run(t3, ["auth", "session", "revoke", sessionId], 15_000));
}

/** mintWithT3Cli off the launcher's thread: a promise of the same session, or of the same error. */
export function mintWithT3CliAsync(t3, { label = LAUNCHER_SESSION_LABEL, scopes = LAUNCHER_SESSION_SCOPES, ttl = SESSION_TTL } = {}) {
  return async () => issued(await t3RunAsync(t3, issueArgs({ label, scopes, ttl }), 60_000));
}

/** revokeWithT3Cli off the launcher's thread. */
export function revokeWithT3CliAsync(t3) {
  return async (sessionId, timeoutMs = 15_000) => revoked(await t3RunAsync(t3, ["auth", "session", "revoke", sessionId], timeoutMs));
}

/**
 * A cached bearer: `token()` is a promise of it, minted when there is none or it ends within an hour
 * (revoking the one it replaces); `invalidate()` after a 401; `close()` revokes the current one (the
 * launcher stops).
 *
 * `mint` and `revoke` may return promises (mintWithT3CliAsync, revokeWithT3CliAsync): a run of the
 * server's CLI boots its binary (about 0.9 s), and on the launcher's thread that held every Bot's
 * permission check, at a first start and about once a day. Callers waiting at once share one mint.
 * A mint still under way when the session is withdrawn (`invalidate`, `close`) is revoked when it
 * comes back and given to nobody. `revokeNow` (synchronous) is what `close()` uses, so the launcher
 * revokes before it exits; without it `close()` starts `revoke` and does not wait. `tellDisk: false`:
 * another session of the launcher's says that the disk is full, and that it has room again.
 */
export function cachedSession({ mint, revoke = null, revokeNow = null, file = null, now = () => Date.now(), log = () => {}, room = () => null, random = Math.random, tellDisk = true }) {
  let session = null;
  /** After a mint failed on a full disk: `{ error, tries, until, bytes }` (bytes free then, or null). */
  let hold = null;
  /** The mint under way, shared by every caller waiting for it. */
  let minting = null;
  /** Bumped by every withdrawal: a mint started before one is not handed out. */
  let generation = 0;
  const roomBack = () => {
    const bytes = room();
    return bytes !== null && bytes >= LOW_DISK_BYTES && bytes >= (hold.bytes ?? 0) + ROOM_BACK_BYTES;
  };
  const holdOn = (error) => {
    const bytes = room();
    const tries = (hold?.tries ?? 0) + 1;
    const wait = Math.min(DISK_HOLD_MAX_MS, DISK_HOLD_FIRST_MS * 2 ** (tries - 1));
    if (hold === null && tellDisk) log(`the disk holding the server's data is full${bytes === null ? "" : ` (${roomWords(bytes)} left)`}: the launcher's server session is tried again now and then, and at once when there is room. Free some space on that disk.`);
    hold = { error, tries, until: now() + wait * (0.5 + random() * 0.5), bytes };
  };
  /** A new session, or the held full-disk error while the disk has no room (no run of the server's CLI per call). */
  const mintOrHold = async () => {
    if (hold !== null && now() < hold.until && !roomBack()) throw hold.error;
    let fresh;
    try {
      fresh = await mint();
    } catch (error) {
      if (error?.code !== "disk_full") {
        hold = null;
        throw error;
      }
      holdOn(error);
      throw error;
    }
    if (hold !== null) {
      const bytes = room();
      if (tellDisk) log(`the disk holding the server's data has room again${bytes === null ? "" : ` (${roomWords(bytes)} free)`}: the launcher's server session is back`);
      hold = null;
    }
    return fresh;
  };
  if (file !== null) {
    try {
      session = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      session = null;
    }
  }
  const usable = (value) => typeof value?.token === "string" && Number.isFinite(Date.parse(value.expiresAt ?? "")) && Date.parse(value.expiresAt) - now() > RENEW_BEFORE_MS;
  const couldNotRevoke = (error) => log(`limits: could not revoke the old server session: ${error?.message ?? error}`);
  const drop = (old) => {
    if (revoke === null || typeof old?.sessionId !== "string") return;
    try {
      const pending = revoke(old.sessionId);
      if (typeof pending?.then === "function") pending.then(undefined, couldNotRevoke);
    } catch (error) {
      couldNotRevoke(error);
    }
  };
  const save = () => {
    if (file === null) return;
    if (session === null) {
      fs.rmSync(file, { force: true });
      return;
    }
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(session)}\n`, { mode: 0o600 });
    fs.renameSync(temp, file);
  };
  const withdraw = () => {
    generation += 1;
    const old = session;
    session = null;
    save();
    return old;
  };
  const renew = async () => {
    const started = generation;
    const fresh = await mintOrHold();
    if (generation !== started) {
      drop(fresh);
      throw new Error("the launcher's server session was withdrawn while a new one was being made");
    }
    const old = session;
    session = fresh;
    save();
    drop(old);
    return fresh;
  };
  return {
    async token() {
      if (usable(session)) return session.token;
      if (minting === null) {
        minting = renew().finally(() => {
          minting = null;
        });
      }
      return (await minting).token;
    },
    invalidate() {
      drop(withdraw());
    },
    close() {
      const old = withdraw();
      if (revokeNow === null || typeof old?.sessionId !== "string") {
        drop(old);
        return;
      }
      revokeNow(old.sessionId);
    },
    /** Whether `token` is still the session's: false once it was withdrawn or replaced. */
    holds: (token) => session !== null && session.token === token,
    /** Whether a session is held (minted or read from the file), so one could have been sent. */
    issued: () => session !== null,
  };
}

/**
 * The launcher's own session (the supervisor's): minted and revoked with the server's CLI off the
 * launcher's thread; revoked on the thread only at `close()`, as the launcher stops. `revoker`
 * (sessionRevoker.mjs): revokes what is dropped until it is revoked. With one, a session an earlier
 * launcher left in the file (it was killed) is dropped and not used: its server ended too.
 * `issue` (`{ label, scopes }`): another session than the workers' (signIns.mjs SIGN_IN_WATCH_SESSION).
 */
export function launcherSession(t3, { revoker = null, mayRevokeNow = () => true, issue = {}, ...options } = {}) {
  const revokeNow = revokeWithT3Cli(t3);
  if (revoker === null) return cachedSession({ ...options, mint: mintWithT3CliAsync(t3, issue), revoke: revokeWithT3CliAsync(t3), revokeNow });
  const session = cachedSession({
    ...options,
    mint: mintWithT3CliAsync(t3, issue),
    revoke: (id) => void revoker.add(id),
    revokeNow: (id) => {
      revoker.leave(id);
      if (!mayRevokeNow()) return;
      revokeNow(id);
      revoker.done(id);
    },
  });
  if (session.issued()) session.invalidate();
  return session;
}

/**
 * The adapter's `watchShell` on the launcher's guarded session: a worker's `watch`. Every connection
 * it makes with the bearer in `options` is checked first (serverGuard.mjs `checkedConnection`).
 */
export function guardedWatch(session) {
  return async (options, handlers) => (await loadScriptClient()).watchShell({ ...options, connection: session.connection(options.token) }, handlers);
}

const unauthorized = (error) => isUnauthorized(error, /\b401\b|unauthori[sz]ed|not authenticated|credential is invalid|revoked|expired|missing required scope/i);

/** `connect(body)` for the limits service: one RPC session per call. */
export function t3Connector({ url, session }) {
  return async (body) => {
    const { withRoutinesSession } = await loadScriptClient();
    try {
      const token = await session.token();
      return await withRoutinesSession({ url, token, connection: session.connection(token) }, body);
    } catch (error) {
      if (unauthorized(error)) session.invalidate();
      throw error;
    }
  };
}
