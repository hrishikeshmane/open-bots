// Log rotation (docs/design/install-v04.md §4.3): an always-on install's logs would otherwise grow
// without limit (the supervisor and the server append to theirs). At 10 MB a log is copied to
// `<log>.1` (the older `.1` to `.2`, two kept) and truncated in place: copy-truncate, because the
// server, the sidecars' children, the service manager and the supervisor's own stdout each hold the
// file open in append mode on a descriptor OpenBots can't reopen, so their next write lands at the
// new end. Every copy stays 0600: the server prints its startup secrets into its log (FOUNDATION
// "Known fragility"); `openbots logs` is still the only reader and redacts them.
//
// The copy reads the live file through one descriptor until a read comes back empty and truncates
// that descriptor at once, so what a writer appends while the copy runs is copied too. The bulk is
// copied a chunk at a time, giving the thread back, up to a bound (twice the file: a writer faster
// than that copy is not chased forever); then one last pass that keeps the thread, at most one more
// chunk past wherever the bulk stopped, and the truncate. A writer outpacing the bulk is the main
// loss: before the last pass had a bound of its own, everything past the bulk's bound was dropped.
// Measured under a stress writer (400,000 numbered 100-byte lines, rotation at 200 KB tried every
// 2 ms, about 95 rotations, six runs each): 83 to 125 lines lost in all, about 1 a rotation; 912 to
// 2,073 with the last pass on the bulk's bound, as with no last pass (docs/design/install-v04.md
// §4.3). What is left is the gap between the last empty read and the truncate: a line written
// inside it is lost. Closing that needs every
// writer to reopen its file, which the service manager's and the server's descriptors never do.
import * as fs from "node:fs";
import { promisify } from "node:util";

export const ROTATE_AT_BYTES = 10 * 1024 * 1024;
export const KEEP_ROTATED = 2;
export const ROTATE_EVERY_MS = 60 * 60_000;

const CHUNK_BYTES = 1024 * 1024;
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;
const readAsync = promisify(fs.read);
const writeAsync = promisify(fs.write);
const rotating = new Set();

/**
 * Appends what `from` holds after `position` to `to`, a chunk at a time, until a read comes back
 * empty or `limit` bytes are read (a writer faster than the copy is cut there, not chased forever);
 * the position it read up to. `sync` keeps the thread to itself: only for the short last pass.
 */
const copyFrom = async (from, to, position, limit, buffer, sync) => {
  while (position < limit) {
    const length = Math.min(buffer.length, limit - position);
    const read = sync ? fs.readSync(from, buffer, 0, length, position) : (await readAsync(from, buffer, 0, length, position)).bytesRead;
    if (read === 0) return position;
    let written = 0;
    while (written < read) written += sync ? fs.writeSync(to, buffer, written, read - written) : (await writeAsync(to, buffer, written, read - written)).bytesWritten;
    position += read;
  }
  return position;
};

/**
 * Rotates `file` when it is at least `maxBytes`. Resolves true when it rotated. Never follows a
 * symbolic link (a planted link would truncate or overwrite its target), never rejects, never
 * leaves the live log missing. The bulk of the copy gives the thread back between chunks (the
 * supervisor's thread answers every Bot's permission check); only the last pass, what arrived
 * while it copied, and the truncate run in one go, so nothing can land between them but the gap of
 * one system call.
 */
export async function rotateLog(file, { maxBytes = ROTATE_AT_BYTES, keep = KEEP_ROTATED, copyLimitBytes } = {}) {
  if (rotating.has(file)) return false;
  rotating.add(file);
  let live;
  let copy;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size < maxBytes) return false;
    live = fs.openSync(file, fs.constants.O_RDWR | NOFOLLOW);
    const opened = fs.fstatSync(live);
    if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino) return false;
    for (let index = keep; index >= 2; index -= 1) {
      const from = `${file}.${index - 1}`;
      if (fs.existsSync(from)) fs.renameSync(from, `${file}.${index}`);
    }
    // `.1` was just renamed away; one planted since is refused (O_EXCL never follows a link).
    try {
      copy = fs.openSync(`${file}.1`, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | NOFOLLOW, 0o600);
    } catch (error) {
      if (error?.code !== "EEXIST" || !fs.lstatSync(`${file}.1`).isFile()) throw error;
      copy = fs.openSync(`${file}.1`, fs.constants.O_WRONLY | fs.constants.O_TRUNC | NOFOLLOW, 0o600);
    }
    fs.fchmodSync(copy, 0o600);
    const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
    // `copyLimitBytes`: tests only (the bulk's bound).
    const limit = copyLimitBytes ?? 2 * Math.max(opened.size, maxBytes);
    const copied = await copyFrom(live, copy, 0, limit, buffer, false);
    // Its own bound, one chunk past where the bulk stopped: with the bulk's bound it copied nothing
    // when a writer had outpaced the bulk, and the truncate dropped all of it.
    await copyFrom(live, copy, copied, copied + buffer.length, buffer, true);
    fs.ftruncateSync(live, 0);
    fs.fchmodSync(live, 0o600);
    return true;
  } catch {
    return false;
  } finally {
    rotating.delete(file);
    for (const fd of [copy, live]) {
      if (fd === undefined) continue;
      try {
        fs.closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

/** Rotates each of `files`, one after another; the names of those it rotated. */
export const rotateLogs = async (files, options) => {
  const rotated = [];
  for (const file of files) if (await rotateLog(file, options)) rotated.push(file);
  return rotated;
};
