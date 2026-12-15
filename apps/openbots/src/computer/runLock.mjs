// The run lock: one browser per Bot profile (`<state>/computer/<bot>/run.json`), so two launchers on
// one state never open the same profile. host.mjs takes it before a browser starts and gives it back
// when the browser goes.
import * as fs from "node:fs";

import { HostError } from "./hostArgs.mjs";

// -------------------------------------------------------------- the run lock (one browser per profile)

export function acquireRunLock(cp) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      fs.writeFileSync(cp.runJson, `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`, { flag: "wx", mode: 0o600 });
      return;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    let held = null;
    try {
      held = JSON.parse(fs.readFileSync(cp.runJson, "utf8"));
    } catch {
      // torn or empty: stale
    }
    if (held && Number.isInteger(held.pid) && held.pid !== process.pid && launcherAlive(held.pid)) {
      throw new HostError("browser_failed", "This Bot's browser is already open in another OpenBots launcher.");
    }
    fs.rmSync(cp.runJson, { force: true });
  }
  throw new HostError("browser_failed", "This Bot's browser could not be locked.");
}

export const releaseRunLock = (cp) => {
  try {
    const held = JSON.parse(fs.readFileSync(cp.runJson, "utf8"));
    if (held?.pid === process.pid) fs.rmSync(cp.runJson, { force: true });
  } catch {
    // gone
  }
};

/** Whether `pid` is a live launcher (a node process) that may hold a run lock. */
function launcherAlive(pid) {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code !== "EPERM") return false;
  }
  try {
    return /node/.test(fs.readFileSync(`/proc/${pid}/cmdline`, "utf8"));
  } catch {
    return true;
  }
}
