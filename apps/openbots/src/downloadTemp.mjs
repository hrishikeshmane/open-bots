// A download's temp file beside its destination in the shared download cache (executorFetch.mjs,
// serverFetch.mjs): `<dest>.tmp-<pid>-<ms>`, renamed into place only when checked whole.
//
// The download's own `finally` removes it, but a launcher stopped mid-download (`openbots stop`)
// ends in process.exit (supervisor.mjs closeAll), which runs no pending `finally`: so this
// process's `exit` removes the temp files it still has open. A process killed outright (SIGKILL,
// a signal it has no handler for) leaves its file; the next ensure of that cache removes it with
// `sweepDeadTemps`: a name of that cache's exact pattern whose writer's pid is gone (lock.mjs
// `pidAlive`), never by age, never a live writer's (another state dir's download is a live one).
import * as fs from "node:fs";
import * as path from "node:path";

import { pidAlive } from "./lock.mjs";

/** Temp files this process is writing: removed if it exits first. */
const open = new Set();
let hooked = false;

function removeOpen() {
  for (const file of open) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      // exiting: nothing left to tell
    }
  }
}

/** A temp name beside `dest` (this pid and the time in it), removed when this process exits unless `dropTemp` came first. */
export function downloadTemp(dest) {
  const file = `${dest}.tmp-${process.pid}-${Date.now()}`;
  open.add(file);
  if (!hooked) {
    hooked = true;
    process.on("exit", removeOpen);
  }
  return file;
}

/** Removes `file` (renamed away already or not) and stops tracking it. */
export function dropTemp(file) {
  open.delete(file);
  fs.rmSync(file, { force: true });
}

/** Removes each file in `dir` whose name `pattern` matches (anchored; its first group the writer's pid) and whose writer is gone. */
export function sweepDeadTemps(dir, pattern) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return; // no cache yet
  }
  for (const name of names) {
    const match = pattern.exec(name);
    if (match === null || pidAlive(Number(match[1]))) continue;
    try {
      fs.rmSync(path.join(dir, name), { force: true });
    } catch {
      // not a file (rmSync refuses a folder without `recursive`): not ours to remove
    }
  }
}
