// Log rotation (docs/design/install-v04.md §4.3): an always-on install's logs would otherwise grow
// without limit (the supervisor and the server append to theirs). At 10 MB a log is copied to
// `<log>.1` (the older `.1` to `.2`, two kept) and truncated in place: copy-truncate, because the
// server, the service manager and the supervisor's own stdout keep the file open in append mode,
// so their next write lands at the new end. Every copy stays 0600: the server prints its startup
// secrets into its log (FOUNDATION "Known fragility"); `openbots logs` is still the only reader
// and redacts them.
import * as fs from "node:fs";

export const ROTATE_AT_BYTES = 10 * 1024 * 1024;
export const KEEP_ROTATED = 2;
export const ROTATE_EVERY_MS = 60 * 60_000;

/**
 * Rotates `file` when it is at least `maxBytes`. Returns true when it rotated. Never follows a
 * symbolic link (a planted link would truncate its target), never fails the caller.
 */
export function rotateLog(file, { maxBytes = ROTATE_AT_BYTES, keep = KEEP_ROTATED } = {}) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size < maxBytes) return false;
    for (let index = keep; index >= 1; index -= 1) {
      const from = index === 1 ? file : `${file}.${index - 1}`;
      const to = `${file}.${index}`;
      if (index === 1) {
        fs.copyFileSync(from, to);
        fs.chmodSync(to, 0o600);
      } else if (fs.existsSync(from)) {
        fs.renameSync(from, to);
      }
    }
    fs.truncateSync(file, 0);
    fs.chmodSync(file, 0o600);
    return true;
  } catch {
    return false;
  }
}

/** Rotates each of `files`; the names of those it rotated. */
export const rotateLogs = (files, options) => files.filter((file) => rotateLog(file, options));
