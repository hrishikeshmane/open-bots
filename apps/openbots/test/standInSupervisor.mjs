// A stand-in for a background process the launcher starts: a program of its own by the real one's
// name (`supervisor.mjs`, `sidecar.mjs`), so its command line ends as the real one's does, in its
// script and its config file. The launcher takes no other process for its own (src/ownProcess.mjs).
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { scratchDir } from "./scratch.mjs";

/** Spawns `code` (it may `require`) as the process of `config` (`…/run/supervisor.json`, `…/run/sidecar.json`). */
export function spawnStandIn(config, code, options = { stdio: "ignore" }) {
  const script = path.join(scratchDir("openbots-stand-in-"), `${path.basename(config, ".json")}.mjs`);
  fs.writeFileSync(script, `import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\n${code}\n`);
  return spawn(process.execPath, [script, config], options);
}
