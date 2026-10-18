// An exclusive, crash-safe lockfile: `start`, `stop`, `restart` and `reset`
// hold it so concurrent invocations (several worktrees, retries) never spawn
// two supervisors on one T3 home.
//
// Acquire = write "<pid> <token>" to a private temp file, then link(2) it to
// the lock path. link is atomic and fails with EEXIST if the lock exists, so a
// competitor can never observe a half-written lock. A lock is only stolen when
// its holder is provably dead: it is renamed aside, and if what was renamed is
// not what we inspected (someone re-took it meanwhile) it is put back.
import * as crypto from "node:crypto";
import * as fs from "node:fs";

/** A lock younger than this is held even if its content looks stale (clock skew, pid reuse). */
const FRESH_MS = 2_000;
/** An empty or unreadable lock (a foreign/corrupt file) is held until it is this old. */
const UNREADABLE_STALE_MS = 30_000;

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** { raw, pid, ageMs } of the current lock, or null when there is none. */
function inspect(file) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    return { raw: null, pid: null, ageMs: 0 };
  }
  let raw = null;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    raw = null;
  }
  const pid = raw ? Number(raw.trim().split(/\s+/)[0]) || null : null;
  return { raw, pid, ageMs: Date.now() - stat.mtimeMs };
}

function isStale(holder) {
  if (holder.ageMs < FRESH_MS) return false;
  if (holder.raw === null || holder.raw.trim() === "" || holder.pid === null) {
    return holder.ageMs > UNREADABLE_STALE_MS;
  }
  return holder.pid !== process.pid && !pidAlive(holder.pid);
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
  const content = `${process.pid} ${crypto.randomUUID()} ${new Date().toISOString()}\n`;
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
    return await fn();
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
  const deadline = Date.now() + timeoutMs;
  let release = tryAcquireLock(file);
  let waited = false;
  while (release === null) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${file} (held by pid ${inspect(file)?.pid ?? "?"})`);
    }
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
 * `withLock` for short synchronous critical sections (a read-modify-write of one small file):
 * waits up to `timeoutMs`, sleeping without spinning (Atomics.wait), then throws.
 */
export function withLockSync(file, fn, { timeoutMs = 10_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const nap = new Int32Array(new SharedArrayBuffer(4));
  let release = tryAcquireLock(file);
  while (release === null) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${file} (held by pid ${inspect(file)?.pid ?? "?"})`);
    Atomics.wait(nap, 0, 0, 20 + Math.floor(Math.random() * 30));
    release = tryAcquireLock(file);
  }
  try {
    return fn();
  } finally {
    release();
  }
}
