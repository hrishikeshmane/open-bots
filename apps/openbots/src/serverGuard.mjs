// Before the supervisor hands the server's port a credential (the launcher's session: the limits
// worker, session restarts, saved rules, chat deletes and the chat sweep; the notifier's; a phone's through the remote
// gate), the socket listening on 127.0.0.1:<port> must be this install's server (review of
// fix/cli-polish). While the server is down or restarting, another program, another user's on a
// shared host, can take the port and would receive every reconnect's bearer. listener.mjs says who
// holds it, from Linux's /proc; where /proc can't tell on Linux the guard refuses (fails closed).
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

/**
 * `check()` → `{ ok, exposed, reason }`: ok when every socket taking 127.0.0.1:`port` is held by
 * one of `pids()` (the server process). `exposed`: something else listens there, or it can't be
 * told on Linux, so a credential handed out before may have reached it; nothing listening at all
 * (the server between restarts) is not ok and not exposed. Off Linux (no /proc/net) it can't be
 * told and passes, as the CLI's own checks do.
 */
export function createServerGuard({ port, pids, platform = process.platform, check = checkListener, procRoot = undefined }) {
  return {
    port,
    check() {
      const listener = check(port, { pids: pids(), ...(procRoot === undefined ? {} : { procRoot }) });
      if (!listener.supported) {
        return platform === "linux" ? { ok: false, exposed: true, reason: `can't tell who holds 127.0.0.1:${port} (${listener.reason})` } : { ok: true, exposed: false, reason: null };
      }
      if (listener.ok) return { ok: true, exposed: false, reason: null };
      return { ok: false, exposed: listener.listening === true, reason: listener.reason };
    },
  };
}

/**
 * The launcher's cached session (limits/t3.mjs `cachedSession`) behind the guard: `token()` throws
 * ServerNotOurs, sending nothing, unless this install's server holds the port. When another program
 * holds it and a session was issued, that session is revoked (with the server's CLI, locally) and
 * the next `token()` once the server is back mints a new one.
 */
export function guardedSession(session, guard, { log = () => {} } = {}) {
  return {
    token() {
      const verdict = guard.check();
      if (!verdict.ok) {
        if (verdict.exposed && session.issued?.() === true) {
          log(`server guard: ${verdict.reason}; the launcher's server session is withdrawn, and a new one is made once this install's server holds the port again`);
          session.invalidate();
        }
        throw new ServerNotOurs(verdict);
      }
      return session.token();
    },
    invalidate: () => session.invalidate(),
    close: () => session.close(),
    issued: () => session.issued?.() === true,
  };
}
