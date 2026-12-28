// Before the supervisor hands the server's port a credential (the launcher's session: the limits
// worker, session restarts, saved rules, chat deletes and the chat sweep; the notifier's; a phone's through the remote
// gate), the socket listening on 127.0.0.1:<port> must be this install's server (review of
// fix/cli-polish). While the server is down or restarting, another program, another user's on a
// shared host, can take the port and would receive every reconnect's bearer. listener.mjs says who
// holds it (Linux's /proc, macOS's netstat or lsof); where that can't tell, the guard refuses (fails closed).
//
// A look at the port is not enough by itself: the server can die, and another program take the port,
// between that look and the send. So every request that carries a credential goes out on a connection
// made by `checkedConnection`: opened first, its other end checked, and only then given to the client
// that writes on it. limits/kit.mjs refuses a call to the server's client without one.
import * as net from "node:net";
import { isDeepStrictEqual } from "node:util";

import { checkListener, checkListenerAway, connectionPeer } from "./listener.mjs";

/** Thrown instead of sending a credential to a port this install's server doesn't hold. */
export class ServerNotOurs extends Error {
  constructor(verdict, cause) {
    // No 401-like words: callers that drop a session on "unauthorized" must not mistake this.
    super(`nothing sent to the server's port: ${verdict.reason}`, cause === undefined ? undefined : { cause });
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
 * told on Linux or macOS (`told: false`), so a credential handed out before may have reached it; nothing listening
 * at all (the server between restarts) is not ok and not exposed. `doubt`: nobody was seen there, and
 * another user's program could not have been (listener.mjs, `listening` null): nearly always the server
 * between restarts, so it is not said to be exposed, but a session given out is withdrawn as if it were. On a platform with no listener
 * check at all it passes, as the CLI's own checks do.
 */
export function createServerGuard({ port, pids, platform = process.platform, check = checkListener, checkAway = check === checkListener ? checkListenerAway : check, peer = connectionPeer, procRoot = undefined }) {
  const asked = (names) => ({ pids: pids(), platform, names, ...(procRoot === undefined ? {} : { procRoot }) });
  return {
    port,
    pids,
    /** Who holds the other end of this process's connection from `localPort` (listener.mjs connectionPeer). */
    async peer(localPort) {
      if (!CHECKED_PLATFORMS.has(platform)) return { peer: "ours", reason: null };
      return peer(port, localPort, { pids: pids(), platform, ...(procRoot === undefined ? {} : { procRoot }) });
    },
    /** `names: false`: the reason names no other process. Finding it means reading every process on the computer. */
    check({ names = true } = {}) {
      return this.verdict(check(port, asked(names)));
    },
    /**
     * The same check with the system's tables read off this thread. Only a yes is taken from it, and only
     * while the server is the process that was asked about: anything else is looked at again now, since the
     * server may have ended, or another started, while the tables were read. `decide(verdict)`: called in
     * the turn the verdict is made, for what must be read together with it. It is also told the
     * milliseconds the look on this thread took (0 for a yes).
     */
    async checkAway({ names = true, decide = (verdict) => verdict } = {}) {
      const before = pids();
      const verdict = this.verdict(await checkAway(port, { ...asked(names), pids: before }));
      if (verdict.ok && isDeepStrictEqual(before, pids())) return decide(verdict, 0);
      const from = performance.now();
      const again = this.check({ names });
      return decide(again, performance.now() - from);
    },
    verdict(listener) {
      if (!listener.supported) {
        return CHECKED_PLATFORMS.has(platform) ? { ok: false, exposed: true, told: false, reason: `can't tell who holds 127.0.0.1:${port} (${listener.reason})` } : { ok: true, exposed: false, reason: null };
      }
      if (listener.ok) return { ok: true, exposed: false, reason: null };
      if (listener.listening === null) return { ok: false, exposed: false, doubt: true, reason: listener.reason };
      return { ok: false, exposed: listener.listening === true, reason: listener.reason };
    },
  };
}

/** A guard's check off this thread, where it has one. */
const checkedAway = async (guard) => (guard.checkAway === undefined ? guard.check() : guard.checkAway());

/** How long a new connection waits for the server to accept it (a busy server accepts late), then nothing is sent. */
export const ACCEPT_WAIT_MS = 10_000;

/**
 * A `createConnection` for `http.request` and for the WebSocket client: a new connection to the
 * server's port, handed over only once its other end is known to be this install's server. The
 * bytes then go out on that very socket, so nothing can take the port in between; the request it is
 * made for must not reuse, retry or redirect. Anything else ends it with nothing written, as
 * ServerNotOurs. (`agent: false` makes Node ignore a `createConnection`: leave `agent` out.)
 *
 * `current()`: false once the credential was withdrawn, asked last, so a request that waited here
 * doesn't send one. `refused(verdict)`: told of each refusal.
 */
export function checkedConnection(guard, { current = () => true, refused = () => {}, acceptWaitMs = ACCEPT_WAIT_MS } = {}) {
  return (_options, callback) => {
    let socket = null;
    let settled = false;
    const settle = (error) => {
      if (settled) return;
      settled = true;
      if (error === null) {
        socket.off("error", failed);
        callback(null, socket);
        return;
      }
      socket?.on("error", () => {});
      socket?.destroy();
      callback(error);
    };
    const refuse = (verdict, cause) => {
      if (settled) return;
      refused(verdict);
      settle(new ServerNotOurs(verdict, cause));
    };
    // Nothing was written, whatever this is: a port nobody holds, or one let go of meanwhile.
    const failed = (error) => refuse({ ok: false, exposed: false, reason: `no connection to 127.0.0.1:${guard.port} (${error?.code ?? error?.message ?? error})` }, error);
    const look = async (until, wait) => {
      if (settled) return;
      const { peer, reason, doubt = false } = await guard.peer(socket.localPort);
      if (settled) return;
      if (peer === "ours") {
        if (!current()) return refuse({ ok: false, exposed: false, reason: "the session it was for has been withdrawn" });
        return settle(null);
      }
      // `gone`: the server ending under us, as every restart does. Nothing was sent, and nobody else was seen.
      if (peer !== "waiting") return refuse({ ok: false, exposed: peer !== "gone", doubt, reason });
      // Nobody accepted it yet: a busy server, or a program that took the port and doesn't answer.
      const listener = await checkedAway(guard);
      if (settled) return;
      if (!listener.ok) return refuse(listener);
      if (Date.now() >= until) return refuse({ ok: false, exposed: false, reason: `${reason}, after ${Math.round(acceptWaitMs / 1000)} s` });
      setTimeout(() => void look(until, Math.min(wait * 2, 100)).catch(failed), wait);
    };
    socket = net.connect({ host: "127.0.0.1", port: guard.port, noDelay: true });
    socket.once("error", failed);
    socket.once("connect", () => void look(Date.now() + acceptWaitMs, 1).catch(failed));
    return undefined;
  };
}

/** The guard's refusal inside `error`, however a client wrapped it (`cause`, an error event's `error`, Effect's `reason`), or null. */
export function refusalIn(error, depth = 8) {
  if (error === null || typeof error !== "object" || depth === 0) return null;
  if (error.code === "server_not_ours") return error;
  for (const inner of [error.cause, error.error, error.reason]) {
    const found = refusalIn(inner, depth - 1);
    if (found !== null) return found;
  }
  return null;
}

/** A refused bearer, as the server words it (`isUnauthorized`). */
export const BEARER_REFUSED = /\b401\b|unauthori[sz]ed|authenticat|missing required scope/i;

/**
 * Whether `error` is the server refusing the bearer (so the session is dropped). Never the guard's
 * own refusal: it sent nothing, even when the pid, uid or port it names reads "401".
 */
export function isUnauthorized(error, pattern = BEARER_REFUSED) {
  return refusalIn(error) === null && pattern.test(String(error?.message ?? error));
}

/**
 * The launcher's cached session (limits/t3.mjs `cachedSession`) behind the guard: `token()` rejects
 * with ServerNotOurs, sending nothing, unless this install's server holds the port. When another
 * program holds it and a session was issued, that session is revoked (with the server's CLI,
 * locally) and the next `token()` once the server is back mints a new one. The port is checked
 * before the session is asked for and again once it is in hand: a mint takes about a second.
 */
export function guardedSession(session, guard, { log = () => {} } = {}) {
  /** A credential given out before may have reached whoever holds the port now. */
  const withdrawIfExposed = (verdict) => {
    if (!(verdict.exposed || verdict.doubt) || session.issued?.() !== true) return;
    // In doubt it is withdrawn without a word: nearly always the server ending, whose exit withdraws it a moment later anyway.
    if (verdict.exposed) log(`server guard: ${verdict.reason}; the launcher's server session is withdrawn, and a new one is made once this install's server holds the port again`);
    session.invalidate();
  };
  const refuseUnlessOurs = async () => {
    const verdict = await checkedAway(guard);
    if (verdict.ok) return;
    withdrawIfExposed(verdict);
    throw new ServerNotOurs(verdict);
  };
  return {
    async token() {
      await refuseUnlessOurs();
      let token;
      try {
        token = await session.token();
      } catch (error) {
        // The server ended while the session was being made: that is why it failed.
        await refuseUnlessOurs();
        throw error;
      }
      await refuseUnlessOurs();
      return token;
    },
    /** `createConnection` for requests that carry `token`: checked as it opens, and refused once `token` is no longer the session's. */
    connection: (token) => checkedConnection(guard, { current: () => session.holds?.(token) !== false, refused: withdrawIfExposed }),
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
