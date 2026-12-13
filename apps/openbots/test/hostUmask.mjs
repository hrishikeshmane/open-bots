// The mode a file created now with `mode` gets: the host's umask applies (077 on some hosts, 022 on
// most). A test that checks a created file's mode asserts this, never a host's umask by accident.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

let umask = null;

/** The process's umask, read from a probe file (process.umask() without an argument is deprecated). */
export function hostUmask() {
  if (umask === null) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "umask-"));
    try {
      const probe = path.join(dir, "probe");
      fs.writeFileSync(probe, "", { mode: 0o777 });
      umask = 0o777 & ~(fs.statSync(probe).mode & 0o777);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  return umask;
}

/** `mode` as a file created with it ends up. */
export const createdMode = (mode) => mode & ~hostUmask();
