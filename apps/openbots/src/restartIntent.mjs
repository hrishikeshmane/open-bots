// `openbots restart` says it will come back (qa-fresh Q-05): before it stops the supervisor it
// leaves `<run>/restart-intent` (the time), the supervisor's shutdown reads it and says "restart"
// in /v1/health (control/server.mjs `stopping`), and the restart removes it once it started again
// or failed. A stop leaves none, so a browser says OpenBots isn't running at once.
import * as fs from "node:fs";
import * as path from "node:path";

import { writeWhole } from "./pidFile.mjs";

export const RESTART_INTENT = "restart-intent";
/** An intent older than this is a restart that died before it cleaned up: not this stop's. */
export const RESTART_INTENT_MAX_AGE_MS = 120_000;

const fileOf = (runDir) => path.join(runDir, RESTART_INTENT);

/** Leave the intent (owner-only; a failure to write only costs the browser its "Restarting…"). */
export function markRestartIntent(runDir, now = Date.now()) {
  try {
    writeWhole(fileOf(runDir), `${now}\n`);
  } catch {
    // the browser will say "not running" instead
  }
}

export function clearRestartIntent(runDir) {
  fs.rmSync(fileOf(runDir), { force: true });
}

/** Whether a restart left its intent in `runDir` under RESTART_INTENT_MAX_AGE_MS ago. */
export function restartIntended(runDir, now = Date.now()) {
  try {
    const at = Number(fs.readFileSync(fileOf(runDir), "utf8").trim());
    return Number.isFinite(at) && at <= now + 5_000 && now - at < RESTART_INTENT_MAX_AGE_MS;
  } catch {
    return false;
  }
}
