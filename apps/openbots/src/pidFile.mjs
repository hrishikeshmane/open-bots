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
import * as path from "node:path";

import { endsWithArgs, isRecorded, lookAt } from "./ownProcess.mjs";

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
 * `pid` when it is the background process started with the config file `marker` (run/supervisor.json,
 * run/sidecar.json), else null. Where neither /proc nor `ps` can be read, a live pid is trusted (it
 * is only reported then: what signals one uses ourProcess).
 */
export function ourLivePid(pid, marker, options) {
  const seen = look(pid, marker, options);
  return seen === null ? null : pid;
}

/** The same as the process itself (ownProcess.mjs lookAt), to signal it; null also when it can't be told. */
export function ourProcess(pid, marker, options) {
  const seen = look(pid, marker, options);
  return seen === UNREAD ? null : seen;
}

const UNREAD = Symbol("neither /proc nor ps can be read");

/**
 * The background process records its pid and when it began in the state.json beside its config: with
 * a record of this pid, only that very process is ours (ownProcess.mjs). Without one (it is still
 * starting, or an older version wrote the file) its command line must end in its own script and that
 * config, each an argument of its own, so an editor or a `tail` on the file never is. An empty
 * command line is a process in the middle of exec (spawn returns before the new image has its argv,
 * and a wrapper `node` script execs once more): looked at again for up to 200 ms.
 */
function look(pid, marker, { run = spawnSync, procRoot = "/proc" } = {}) {
  if (pid === null) return null;
  try {
    process.kill(pid, 0);
  } catch {
    return null;
  }
  const name = path.basename(marker, ".json");
  let record = null;
  try {
    record = JSON.parse(fs.readFileSync(path.join(path.dirname(marker), "state.json"), "utf8"));
  } catch {
    // none yet
  }
  const start = record?.[`${name}Pid`] === pid ? record[`${name}Started`] : null;
  let unread = false;
  const asked = (...args) => {
    const result = run(...args);
    // 1: no such process. Anything else: `ps` itself didn't work.
    if (result.error || (result.status !== 0 && result.status !== 1)) unread = true;
    return result;
  };
  for (let tries = 0; ; tries += 1) {
    const seen = lookAt(pid, { procRoot, run: asked });
    if (unread) return UNREAD;
    if (typeof start === "string") return isRecorded(seen, start) ? seen : null;
    const command = seen?.args ?? seen?.command ?? "";
    if (command.length > 0 || tries >= 20) return startedWith(seen, name, marker) ? seen : null;
    Atomics.wait(NAP, 0, 0, 10);
  }
}

/** `… <somewhere>/<name>.mjs <marker>`, the end of the command line the launcher starts it with. */
function startedWith(seen, name, marker) {
  if (seen === null) return false;
  if (seen.args === undefined) return seen.command.endsWith(`/${name}.mjs ${marker}`);
  const script = seen.args.at(-2) ?? "";
  return path.basename(script) === `${name}.mjs` && endsWithArgs(seen, [script, marker]);
}
