// A full disk under the state folder, said as one. With no room the server's database
// refuses every write, so its CLI (`auth session issue`, `auth pairing create`) fails with a JSON
// stack ending in ENOSPC or SQLITE_FULL, and `start` and `pair` used to end in SERVER_COMMAND_FAILED
// ("run it again with --verbose"), which a second run repeats. Pure but for `statfs`, which tests pass.
import * as fs from "node:fs";

/** Below this, a write the server makes (a session, a message, a migration) is likely to fail. */
export const LOW_DISK_BYTES = 64 * 1024 * 1024;

/** A server command's output that says its disk is full. */
const FULL_TEXT = /\bENOSPC\b|\bSQLITE_FULL\b|no space left on device|database or disk is full/i;

export const diskFullText = (text) => FULL_TEXT.test(String(text ?? ""));

/** Free bytes for an unprivileged writer on the disk holding `dir`, or null when that can't be read. */
export function freeBytes(dir, { statfs = fs.statfsSync } = {}) {
  try {
    const stats = statfs(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

/** Below this, a server that ended while it started ended for want of room, whatever its log could still take down (the log is often on that disk too). */
const NO_ROOM_BYTES = 1024 * 1024;

/** Why a server that didn't start didn't, when it was the disk (diskProblem's `{ bytes, text }`), else null. `serverLog`: what it logged since this start. */
export function startDiskProblem(dir, serverLog, { shown = dir, statfs } = {}) {
  const bytes = freeBytes(dir, { statfs });
  return diskFullText(serverLog) || (bytes !== null && bytes < NO_ROOM_BYTES) ? diskProblem(dir, { shown, failed: true, statfs }) : null;
}

/** "12 MB", "0 bytes": room as a person reads it. */
export function roomWords(bytes) {
  if (bytes < 1024 * 1024) return bytes <= 0 ? "no room" : "under 1 MB";
  return bytes < 1024 ** 3 ? `${Math.floor(bytes / 1024 ** 2)} MB` : `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/**
 * A disk under `dir` that is full or nearly: `{ bytes, text }` ("the disk holding <shown> is full
 * (12 MB left)"), or null when it has room or can't be read. `failed`: a command already failed with a
 * full-disk error (said even when some room came back since, e.g. a temp file was cleared).
 */
export function diskProblem(dir, { shown = dir, failed = false, statfs } = {}) {
  const bytes = freeBytes(dir, { statfs });
  if (!failed && (bytes === null || bytes >= LOW_DISK_BYTES)) return null;
  const room = bytes === null ? "" : ` (${roomWords(bytes)} left)`;
  return { bytes, text: `the disk holding ${shown} is ${bytes !== null && bytes > 0 && !failed ? "almost full" : "full"}${room}` };
}
