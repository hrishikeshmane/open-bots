// Before the supervisor hands the server's port a credential (the launcher's session: the limits
// worker, session restarts, saved rules, chat deletes and the chat sweep; the notifier's; a phone's through the remote
// gate), the socket listening on 127.0.0.1:<port> must be this install's server (review of
// fix/cli-polish). While the server is down or restarting, another program, another user's on a
// shared host, can take the port and would receive every reconnect's bearer. listener.mjs says who
// holds it (Linux's /proc, macOS's netstat); where that can't tell, the guard refuses (fails closed).
import { checkListener } from "./listener.mjs";

/** Thrown instead of sending a credential to a port this install's server doesn't hold. */
export class ServerNotOurs extends Error {
  constructor(verdict) {
    // No 401-like words: callers that drop a session on "unauthorized" must not mistake this.
    super(`nothing sent to the server's port: ${verdict.reason}`);
    this.name = "ServerNotOurs";
    this.code = "server_not_ours";
    this.verdict = verdict;
  }
}

/** Where listener.mjs can say who holds a port: there a check that can't tell fails closed. */
const CHECKED_PLATFORMS = new Set(["linux", "darwin"]);

/**
 * `check()` → `{ ok, exposed, reason }`: ok when every socket taking 127.0.0.1:`port` is held by
 * one of `pids()` (the server process). `exposed`: something else listens there, or it can't be
 * told on Linux or macOS, so a credential handed out before may have reached it; nothing listening
 * at all (the server between restarts) is not ok and not exposed. On a platform with no listener
 * check at all it passes, as the CLI's own checks do.
 */
export function createServerGuard({ port, pids, platform = process.platform, check = checkListener, procRoot = undefined }) {
  return {
    port,
    check() {
      const listener = check(port, { pids: pids(), platform, ...(procRoot === undefined ? {} : { procRoot }) });
      if (!listener.supported) {
        return CHECKED_PLATFORMS.has(platform) ? { ok: false, exposed: true, reason: `can't tell who holds 127.0.0.1:${port} (${listener.reason})` } : { ok: true, exposed: false, reason: null };
      }
      if (listener.ok) return { ok: true, exposed: false, reason: null };
      return { ok: false, exposed: listener.listening === true, reason: listener.reason };
    },
  };
}

/** A refused bearer, as the server words it (`isUnauthorized`). */
export const BEARER_REFUSED = /\b401\b|unauthori[sz]ed|authenticat|missing required scope/i;

/**
 * Whether `error` is the server refusing the bearer (so the session is dropped). Never the guard's
 * own refusal: it sent nothing, even when the pid, uid or port it names reads "401".
 */
export function isUnauthorized(error, pattern = BEARER_REFUSED) {
  return error?.code !== "server_not_ours" && pattern.test(String(error?.message ?? error));
}

/**
 * The launcher's cached session (limits/t3.mjs `cachedSession`) behind the guard: `token()` rejects
 * with ServerNotOurs, sending nothing, unless this install's server holds the port. When another
 * program holds it and a session was issued, that session is revoked (with the server's CLI,
 * locally) and the next `token()` once the server is back mints a new one. The port is checked
 * before the session is asked for and again once it is in hand: a mint takes about a second.
 */
export function guardedSession(session, guard, { log = () => {} } = {}) {
  const refuseUnlessOurs = () => {
    const verdict = guard.check();
    if (verdict.ok) return;
    if (verdict.exposed && session.issued?.() === true) {
      log(`server guard: ${verdict.reason}; the launcher's server session is withdrawn, and a new one is made once this install's server holds the port again`);
      session.invalidate();
    }
    throw new ServerNotOurs(verdict);
  };
  return {
    async token() {
      refuseUnlessOurs();
      const token = await session.token();
      refuseUnlessOurs();
      return token;
    },
    invalidate: () => session.invalidate(),
    close: () => session.close(),
    issued: () => session.issued?.() === true,
  };
}

/** How many failed shell watches in a row are quiet when the cause is passing (`watchFailureMatters`). */
export const QUIET_WATCH_FAILURES = 5;

/**
 * Whether a worker's failed shell watch is worth a log line (QA v0.5: "shell watch failed" at every
 * start). Nothing listening on the server's port (it is starting or restarting: the supervisor says
 * so), the server answering that it is still starting (`503 {"status":"starting"…}`) and a clean
 * close (1000, or 1001: the server going away, as every stop and restart does) pass by
 * themselves, so they are quiet for the first `QUIET_WATCH_FAILURES` in a row (about 30 s: backoff
 * 1 + 2 + 4 + 8 + 16 s); every other failure, and a passing one that keeps on, is logged.
 * `failures` counts this one.
 */
export function watchFailureMatters(error, failures) {
  // The launcher's session on a full disk (limits/t3.mjs cachedSession): it says that once itself and backs off.
  if (error?.code === "disk_full") return false;
  const message = String(error?.message ?? error);
  const passing = (error?.code === "server_not_ours" && error.verdict?.exposed !== true) || /\bSocketCloseError\b.*\b100[01]\b/.test(message) || /\b503\b.*"status"\s*:\s*"starting"/.test(message);
  return !passing || failures > QUIET_WATCH_FAILURES;
}
