// An exclusive, crash-safe lockfile: `start`, `stop`, `restart` and `reset`
// hold it so concurrent invocations (several worktrees, retries) never spawn
// two supervisors on one T3 home.
//
// Acquire = write "<pid> <token>" to a private temp file, then link(2) it to
// the lock path. link is atomic and fails with EEXIST if the lock exists, so a
// competitor can never observe a half-written lock. A lock is only stolen when
// its holder is provably dead: it is renamed aside, and if what was renamed is
// not what we inspected (someone re-took it meanwhile) it is put back. A lock taken before this
// boot is stale whatever its pid: after a power cut pids start again, so an unrelated process may
// own that number now. Linux names the boot (its boot_id, the lock's fourth field), which no clock
// change moves; elsewhere the lock's time is compared with the boot time. Since the boot a number can be
// given out again too, in a container at every start of it: so a lock says when its holder began (its fifth
// field, ownProcess.mjs), and one whose number now belongs to another process is stale. A lock without that
// (an older version's), or a holder that can't be looked at, counts as held.
//
// `withLock` holds a lock for the async calls `fn` makes: one of them acquiring the same file again
// throws at once, where it would wait for itself.
//
// LOCK ORDER. A process that holds one of these locks and takes another takes them in this order,
// never the reverse, so two processes can never each hold what the other waits for:
//   1. `<control>/grant-<botId>.lock` (control/grants.mjs: a Bot's grant apply, revoke or refresh),
//   2. `<control>/bots-settings.lock` (control/botsSettings.mjs: every ensure of the Bots' settings;
//      a grant write ends with one).
// An ensure is one synchronous pass (in the launcher, in a worker thread, the lock held by the thread
// that started it) and never starts a grant write, so 2 is never held while 1 is taken
// (test/grantsWriters.test.mjs runs both orders across two processes).
//   3. A store's own lock, LAST: it may be taken while 1 or 2 is held, and while one is held no
//      other lock is taken (its holder only reads, changes and writes its one small file,
//      synchronously). They are:
//        `<control>/audit-heads.lock` (control/auditChain.mjs; an ensure takes it inside 2, a revoke inside 1),
//        `<control>/devices.lock` (control/devices.mjs), `<control>/browsers.lock` (control/browsers.mjs),
//        `<control>/origins.lock` (control/token.mjs), `<control>/remote.lock` (remote/config.mjs),
//        `<notifications>/secrets/webpush.lock` (notify/subscriptions.mjs),
//        `<channels>/redact.json.lock` and `redact-telegram.json.lock` (channels/journal.mjs).
// The locks a whole command or worker holds are outside this order: `<run>/start.lock` (a start takes
// origins and browsers inside it), `<run>/sidecar.lock`, `install.lock`, the crontab's, a gateway's or
// a worker's own. None of them is taken while 1, 2 or 3 is held.
import { AsyncLocalStorage } from "node:async_hooks";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { hasEnded, isRecorded, lookAt, ownStart } from "./ownProcess.mjs";
import { StatusError } from "./statusWords.mjs";

/** A lock younger than this is held even if its content looks stale (clock skew, pid reuse). */
const FRESH_MS = 2_000;
/** An empty or unreadable lock (a foreign/corrupt file) is held until it is this old. */
const UNREADABLE_STALE_MS = 30_000;
/** os.uptime() counts whole seconds on some systems: a lock this close to the boot is not judged by it. */
const BOOT_SLACK_MS = 5_000;
/** The lock files the current async call chain holds (`withLock`). */
const held = new AsyncLocalStorage();
const BOOT_ID = (() => {
  try {
    return fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() || null;
  } catch {
    return null;
  }
})();

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** { raw, pid, ageMs, at, boot, start } of the current lock (`at`: when it was taken, its third field else its mtime; `boot`: its boot_id; `start`: when its holder began), or null when there is none. */
function inspect(file) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    return { raw: null, pid: null, ageMs: 0, at: Date.now(), boot: null, start: null };
  }
  let raw = null;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    raw = null;
  }
  const fields = raw ? raw.trim().split(/\s+/) : [];
  const pid = Number(fields[0]) || null;
  const at = Date.parse(fields[2] ?? "");
  return { raw, pid, ageMs: Date.now() - stat.mtimeMs, at: Number.isFinite(at) ? at : stat.mtimeMs, boot: fields[3] === undefined || fields[3] === NO_BOOT ? null : fields[3], start: fields[4] ?? null };
}

/** In the boot's place where the system names none. */
const NO_BOOT = "-";
/** The last lock looked at and its answer: a wait asks many times a second, and on a Mac each look runs `ps`. */
let looked = { raw: null, until: 0, another: false };
/** Whether the lock's pid is known to belong to another process now, or to one that has ended (nobody collected it yet). */
function heldByAnother({ raw, pid, start }) {
  if (start === null) return false;
  if (pid === process.pid) return ownStart() !== null && ownStart() !== start;
  if (looked.raw !== raw || performance.now() >= looked.until) {
    const seen = lookAt(pid);
    looked = { raw, until: performance.now() + 2_000, another: seen === null ? hasEnded(pid) : !isRecorded(seen, start) };
  }
  return looked.another;
}

function isStale(holder) {
  if (holder.ageMs < FRESH_MS) return false;
  if (holder.raw === null || holder.raw.trim() === "" || holder.pid === null) {
    return holder.ageMs > UNREADABLE_STALE_MS;
  }
  if (BOOT_ID !== null && holder.boot !== null ? holder.boot !== BOOT_ID : holder.at < Date.now() - os.uptime() * 1000 - BOOT_SLACK_MS) return true;
  return (holder.pid !== process.pid && !pidAlive(holder.pid)) || heldByAnother(holder);
}

/** Moves a stale lock out of the way; returns false if the lock changed under us. */
function steal(file, inspected) {
  const aside = `${file}.stale-${process.pid}-${crypto.randomUUID()}`;
  try {
    fs.renameSync(file, aside);
  } catch (error) {
    if (error.code === "ENOENT") return true; // already gone; just retry the link
    return false;
  }
  let content = null;
  try {
    content = fs.readFileSync(aside, "utf8");
  } catch {
    content = null;
  }
  if (content !== inspected.raw) {
    // We renamed a lock someone took after we looked. Put it back.
    try {
      fs.linkSync(aside, file);
    } catch {
      // Someone else holds the path now; their lock stands, ours was never taken.
    }
    fs.rmSync(aside, { force: true });
    return false;
  }
  fs.rmSync(aside, { force: true });
  return true;
}

/** Tries once. Returns a release function, or null when the lock is held. */
export function tryAcquireLock(file) {
  const content = `${process.pid} ${crypto.randomUUID()} ${new Date().toISOString()} ${BOOT_ID ?? NO_BOOT}${ownStart() === null ? "" : ` ${ownStart()}`}\n`;
  const tmp = `${file}.${process.pid}-${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        fs.linkSync(tmp, file);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const holder = inspect(file);
        if (holder === null) continue; // released between link and inspect
        if (!isStale(holder)) return null;
        if (!steal(file, holder)) return null;
        continue;
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        // Remove only our own lock (never one that replaced it).
        try {
          if (fs.readFileSync(file, "utf8") === content) fs.rmSync(file, { force: true });
        } catch {
          // already gone
        }
      };
    }
    return null;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Runs `fn` while holding the lock, waiting up to `timeoutMs` for another holder. */
export async function withLock(file, fn, options = {}) {
  const release = await acquireLock(file, options);
  try {
    return await held.run(new Set([...(held.getStore() ?? []), path.resolve(file)]), fn);
  } finally {
    release();
  }
}

/**
 * Waits up to `timeoutMs` for the lock (`onWait(pid)` once, if it has to) and returns its
 * release, which also runs if the process exits first: for holders that can't be one `fn`
 * (a script's own top-level try/finally).
 */
export async function acquireLock(file, { timeoutMs = 120_000, onWait = () => {} } = {}) {
  if (held.getStore()?.has(path.resolve(file))) throw new Error(`${file} is already held by this call; a nested acquire would wait for itself`);
  const deadline = Date.now() + timeoutMs;
  let release = tryAcquireLock(file);
  let waited = false;
  while (release === null) {
    if (Date.now() > deadline) throw lockTimeout(file);
    if (!waited) {
      onWait(inspect(file)?.pid ?? null);
      waited = true;
    }
    await new Promise((resolve) => setTimeout(resolve, 100 + Math.floor(Math.random() * 150)));
    release = tryAcquireLock(file);
  }
  const releaseOnExit = () => release();
  process.once("exit", releaseOnExit);
  return () => {
    process.removeListener("exit", releaseOnExit);
    release();
  };
}

/**
 * Who holds `file` now, as `{ pid, at, ours }` (`at`: when it was taken, ms; `ours`: this process),
 * or null when nobody does, or only a holder that is provably gone (the next take steals it). An
 * unreadable lock counts as held (by pid null) until lock.mjs would steal it.
 */
export function lockHolder(file) {
  const holder = inspect(file);
  if (holder === null || isStale(holder)) return null;
  return { pid: holder.pid, at: holder.at, ours: holder.pid === process.pid };
}

/** The error a lock not taken in time throws (StatusError TIMEOUT); `lock` names the file and its holder. */
export function lockTimeout(file) {
  const holder = inspect(file);
  return Object.assign(new StatusError("TIMEOUT", `timed out waiting for ${file} (held by pid ${holder?.pid ?? "?"})`), { lock: { file: path.resolve(file), pid: holder?.pid ?? null, at: holder?.at ?? null } });
}

/** Whether `error` is a lock of `file` not taken in time (withLockSync, waitForLockFree). */
export const isLockTimeout = (error, file) => error?.lock?.file === path.resolve(file);

/**
 * Waits, off this thread (timers, never Atomics.wait), until nobody else holds `file`, up to
 * `timeoutMs`; then throws a lock timeout. Takes nothing: a caller that must hold it tries once
 * (withLockSync with `timeoutMs: 0`) right after, and comes back here if another took it first.
 * `onWait(holder)` once, if it has to wait.
 */
export async function waitForLockFree(file, { timeoutMs = 60_000, onWait = () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const deadline = Date.now() + timeoutMs;
  let waited = false;
  for (;;) {
    const holder = lockHolder(file);
    if (holder === null || holder.ours) return;
    if (Date.now() >= deadline) throw lockTimeout(file);
    if (!waited) {
      onWait(holder);
      waited = true;
    }
    await sleep(100 + Math.floor(Math.random() * 150));
  }
}

/**
 * `withLock` for short synchronous critical sections (a read-modify-write of one small file):
 * waits up to `timeoutMs`, sleeping without spinning (Atomics.wait), then throws (isLockTimeout).
 * `timeoutMs: 0` tries once and never sleeps: for a thread that must not stop (waitForLockFree).
 */
export function withLockSync(file, fn, { timeoutMs = 10_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const nap = new Int32Array(new SharedArrayBuffer(4));
  let release = tryAcquireLock(file);
  while (release === null) {
    if (Date.now() >= deadline) throw lockTimeout(file);
    Atomics.wait(nap, 0, 0, 20 + Math.floor(Math.random() * 30));
    release = tryAcquireLock(file);
  }
  try {
    return fn();
  } finally {
    release();
  }
}
