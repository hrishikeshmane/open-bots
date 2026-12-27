// A folder that only this user or root can change, all the way up, with room for a socket's path: what
// the launcher's private door needs (src/control/door.mjs), and what a temp folder under /tmp is not.
// The system's temp folder on a Mac is one; else the dev root when one is named (`OPEN_BOTS_DEV_DIR`),
// or a GitHub runner's own temp folder. Never the checkout: the launcher keeps no state in one.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { doorAt } from "../src/control/door.mjs";
import { scratchDir } from "./scratch.mjs";

/** Such a folder, removed at exit, or null where this computer has none (never on CI: there it throws). */
export function safeFolder() {
  const why = [];
  for (const base of [os.tmpdir(), process.env.OPEN_BOTS_DEV_DIR, process.env.RUNNER_TEMP]) {
    if (!base || !fs.existsSync(base)) continue;
    const dir = fs.realpathSync(scratchDir(`${path.resolve(base)}${path.sep}`));
    const control = path.join(dir, "control");
    fs.mkdirSync(control, { mode: 0o700 });
    const { problem } = doorAt(control, 65535);
    fs.rmSync(control, { recursive: true });
    if (problem === null) return dir;
    why.push(problem);
  }
  if (process.env.CI) throw new Error(`no folder for the private door's tests: ${why.join("; ")}`);
  return null;
}
