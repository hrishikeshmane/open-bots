// The launcher's old server sessions, revoked for certain. A session the launcher drops may be in
// another program's hands (its server ended, and something else took the port), and the server takes
// it for up to a day: so a revoke that fails is tried again until it works, across restarts of the
// launcher too, and the server isn't started before it, within a limit (supervisor.mjs).
//
// A revoke is a run of the server's CLI. With no server running it writes the server's database
// itself. With one running it sends that server a short-lived session of its own over the port, so
// then it runs only right after the guard says the port is ours.
import * as fs from "node:fs";

import { writeWhole } from "../pidFile.mjs";

/** How long a start waits for the old session's revoke. Then it starts anyway, and the revoke is tried on. */
export const REVOKE_HOLD_MS = 10_000;
const RETRY_FIRST_MS = 500;
const RETRY_MAX_MS = 60_000;
const ATTEMPT_MS = 10_000;
/** How long a revoke may wait for a server that is ending or starting before the log says so. */
export const QUIET_WAIT_MS = 30_000;

const idsIn = (file) => {
  try {
    const ids = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
};

/**
 * `revoke(id, timeoutMs)`: one run of the CLI, rejecting when it failed. `file`: the ids still to
 * revoke (ids, never bearers), so the next launcher goes on with them.
 *
 * `server()`: this install's server now. A run is safe, and made, only with `none` (it doesn't run)
 * and `ours` (it runs and holds its port). Not with `away` (it runs, and nobody holds the port: it is
 * starting, or ended a moment ago) nor `taken` (another program holds the port).
 *
 * The log says a revoke failed at once with `none`. While the server runs, a run that can't be made,
 * or that a server still starting turns away, is a wait and not a failure: said only after
 * QUIET_WAIT_MS. `taken` is said at the second look in a row (RETRY_FIRST_MS apart): at the first,
 * the server may have ended this moment, which the launcher hears a little after the port is free.
 */
export function createSessionRevoker({ revoke, file = null, server = () => "none", log = () => {}, now = () => Date.now() }) {
  const pending = new Set(file === null ? [] : idsIn(file));
  /** The runs going on, by id. */
  const runs = new Map();
  /** Told once nothing is left: `settled`'s callers. */
  let waiters = [];
  let timer = null;
  let tries = 0;
  let complained = false;
  /** Since when a revoke has waited for the server, and how many looks in a row found another program on its port. */
  let waitingSince = null;
  let taken = 0;
  /** Which look this is (several ids may be tried in one), and the last one that found the port taken. */
  let looks = 0;
  let lastTaken = -1;
  /** While a start is held: a run must be over by then, and none begins after it until `started()`: one still going keeps the server's database, and the server would not start. */
  let holdUntil = Infinity;

  const save = () => {
    if (file === null) return;
    try {
      if (pending.size === 0) fs.rmSync(file, { force: true });
      else writeWhole(file, `${JSON.stringify([...pending])}\n`);
    } catch (error) {
      log(`server session: could not note the old session to revoke: ${error?.message ?? error}`);
    }
  };

  const complain = (reason) => {
    if (complained) return;
    complained = true;
    log(`server session: the old session could not be revoked yet (${reason}). The launcher no longer uses it, and tries again until it is revoked.`);
  };

  const wait = (reason) => {
    waitingSince ??= now();
    if (now() - waitingSince >= QUIET_WAIT_MS) complain(reason);
  };

  const finish = () => {
    clearTimeout(timer);
    timer = null;
    tries = 0;
    if (complained) log("server session: the old session is revoked");
    complained = false;
    waitingSince = null;
    taken = 0;
    const done = waiters;
    waiters = [];
    for (const tell of done) tell(true);
  };

  const attempt = async (id) => {
    const left = Math.min(ATTEMPT_MS, holdUntil - now());
    if (left <= 0) return;
    const state = server();
    if (state === "taken") {
      if (looks !== lastTaken) taken += 1;
      lastTaken = looks;
      if (taken > 1) complain("another program holds the server's port");
      return;
    }
    taken = 0;
    if (state === "away") return wait("this install's server doesn't answer on its port");
    try {
      await revoke(id, left);
      pending.delete(id);
      save();
    } catch (error) {
      const reason = String(error?.message ?? error);
      if (state === "none") complain(reason);
      else wait(reason);
    }
  };

  /** One run for `id`, or the one going on. Several ids run at once: a start waits for them all. */
  const run = (id) => {
    if (!runs.has(id)) {
      runs.set(
        id,
        attempt(id).finally(() => {
          runs.delete(id);
          if (pending.size === 0) return finish();
          if (runs.size > 0 || timer !== null) return;
          timer = setTimeout(() => {
            timer = null;
            looks += 1;
            for (const each of pending) void run(each);
          }, Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** tries));
          timer.unref?.();
          tries += 1;
        }),
      );
    }
    return runs.get(id);
  };

  return {
    /** Revokes `id`, for as long as it takes. The promise is over once it was tried: true when it is revoked. */
    async add(id) {
      pending.add(id);
      save();
      await run(id);
      return !pending.has(id);
    },
    /** Notes `id` for the next launcher (this one is stopping). */
    leave(id) {
      pending.add(id);
      save();
    },
    /** `id` was revoked by other means. */
    done(id) {
      if (pending.delete(id)) save();
    },
    /** The server was started: tries go on (through it, so only while it holds its port). */
    started() {
      holdUntil = Infinity;
    },
    /** True once nothing is left to revoke; false after `ms`, with no run going on and none beginning before `started()`. */
    async settled(ms) {
      if (pending.size === 0) return true;
      holdUntil = now() + ms;
      for (const id of pending) void run(id);
      let limit = null;
      await Promise.race([
        new Promise((resolve) => waiters.push(resolve)),
        new Promise((resolve) => {
          limit = setTimeout(resolve, ms);
        }),
      ]);
      clearTimeout(limit);
      await Promise.all(runs.values());
      return pending.size === 0;
    },
    pending: () => [...pending],
  };
}
