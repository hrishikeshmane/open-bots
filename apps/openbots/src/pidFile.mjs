// The run files of the detached processes we start (the T3 supervisor, the Executor sidecar): written
// whole, and read as "ours and alive" with no false "none" while one is still starting. Both were
// wrong under load: a truncating rewrite of the pid file read as empty, and a process still in exec
// has an empty /proc/<pid>/cmdline. Either one made a second start begin another supervisor or
// sidecar, a start report one that had died, or a stop lose one that ran.
//
// The same rule holds for every launcher file another process (or the next start) reads: it is
// replaced whole, never rewritten in place, so a full disk or a crash mid-write leaves the old file
// as it was (a cut server settings.json once stopped the next start). `writeManaged`
// (control/fsguard.mjs) is the same step for files inside a managed root.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";

/**
 * Replaces `file` in one step, a temp file renamed over it: a reader sees the old or the new text,
 * never an empty or half-written file. The temp file is flushed to disk before the rename (a power
 * cut can't leave an empty file under the name) and removed again when the write fails (a full disk).
 */
export function writeWhole(file, text, { mode = 0o600 } = {}) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    const fd = fs.openSync(tmp, "w", mode);
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

/**
 * Moves a file that can't be read as what it should be (cut off mid-write, say) out of the way, to
 * `<file>.cut-<time>` beside it, so a start can go on without it and nothing of it is lost. Returns
 * that path. Never deletes anything.
 */
export function setAsideCut(file, { now = new Date() } = {}) {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  let aside = `${file}.cut-${stamp}`;
  for (let n = 2; fs.existsSync(aside); n += 1) aside = `${file}.cut-${stamp}-${n}`;
  fs.renameSync(file, aside);
  return aside;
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
 * A process's argv as one string, from `ps` (macOS has no /proc): "" when `ps` names none (gone,
 * or in the middle of exec), null when `ps` itself can't be run.
 */
function psArgs(pid, run) {
  const result = run("/bin/ps", ["-ww", "-o", "args=", "-p", String(pid)], { encoding: "utf8", timeout: 5000, env: { PATH: "/usr/bin:/bin" } });
  if (result.error) return null;
  return result.status === 0 ? String(result.stdout ?? "").trim() : "";
}

/**
 * `pid` when it is alive and its argv names `marker` (the config file it was started with), else
 * null. An empty cmdline is a process in the middle of exec (spawn returns before the new image has
 * its argv, and a wrapper `node` script execs once more): looked at again for up to 200 ms; a
 * zombie or kernel thread stays empty and is not ours. No /proc (macOS): its argv from `ps`, so a
 * pid the system gave to another program since (after a restart, say) is never ours to stop; only
 * where `ps` can't run either is a live pid trusted.
 */
export function ourLivePid(pid, marker, { platform = process.platform, run = spawnSync, procRoot = "/proc" } = {}) {
  if (pid === null) return null;
  try {
    process.kill(pid, 0);
  } catch {
    return null;
  }
  for (let look = 0; ; look += 1) {
    let cmdline;
    try {
      cmdline = fs.readFileSync(`${procRoot}/${pid}/cmdline`, "utf8");
    } catch {
      cmdline = platform === "linux" ? null : psArgs(pid, run);
      if (cmdline === null) return pid;
    }
    if (cmdline !== "" || look >= 20) return cmdline.includes(marker) ? pid : null;
    Atomics.wait(NAP, 0, 0, 10);
  }
}
