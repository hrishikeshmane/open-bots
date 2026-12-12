// The run files of the detached processes we start (the T3 supervisor, the Executor sidecar): written
// whole, and read as "ours and alive" with no false "none" while one is still starting. Both were
// wrong under load: a truncating rewrite of the pid file read as empty, and a process still in exec
// has an empty /proc/<pid>/cmdline. Either one made a second start begin another supervisor or
// sidecar, a start report one that had died, or a stop lose one that ran.
import * as fs from "node:fs";

/** Replaces `file` in one step, a temp file renamed over it: a reader sees the old or the new text, never an empty file. */
export function writeWhole(file, text, { mode = 0o600 } = {}) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode });
  fs.renameSync(tmp, file);
}

/** The pid `file` names, or null. */
export function readPidFile(file) {
  try {
    return Number(fs.readFileSync(file, "utf8").trim()) || null;
  } catch {
    return null;
  }
}

const NAP = new Int32Array(new SharedArrayBuffer(4));

/**
 * `pid` when it is alive and its argv names `marker` (the config file it was started with), else
 * null. An empty cmdline is a process in the middle of exec (spawn returns before the new image has
 * its argv, and a wrapper `node` script execs once more): looked at again for up to 200 ms; a
 * zombie or kernel thread stays empty and is not ours. No /proc (macOS): a live pid is trusted.
 */
export function ourLivePid(pid, marker) {
  if (pid === null) return null;
  try {
    process.kill(pid, 0);
  } catch {
    return null;
  }
  for (let look = 0; ; look += 1) {
    let cmdline;
    try {
      cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    } catch {
      return pid;
    }
    if (cmdline !== "" || look >= 20) return cmdline.includes(marker) ? pid : null;
    Atomics.wait(NAP, 0, 0, 10);
  }
}
