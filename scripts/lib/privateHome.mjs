// Gives the script that imports it a home of its own (ownHome.mjs), before anything else reads one.
// It must be the script's FIRST import: the modules after it, and everything the script starts, then
// see only that home. Removed when the script ends; kept with `--keep`, which leaves its stack up.
//
//   import "../lib/privateHome.mjs";
//
// A script e2e-all.mjs started, or the copy of itself a script runs in a namespace, already has one
// and keeps it. `--real` (a run on the person's own sign-in, asked for by hand) is left as it is.
import * as os from "node:os";

import { makeOwnHome, OWN_HOME } from "./ownHome.mjs";

const given = process.env[OWN_HOME];
if (!process.argv.includes("--real") && !(given && given === process.env.HOME)) {
  const own = makeOwnHome();
  for (const name of Object.keys(process.env)) if (!(name in own.env)) delete process.env[name];
  Object.assign(process.env, own.env);
  process.on("exit", () => {
    if (process.argv.includes("--keep")) process.stderr.write(`kept ${own.home} (this run's home)\n`);
    else own.remove();
  });
  // A signal ends Node without its exit hooks. A script with a handler of its own ends itself, and then they run.
  for (const signal of /** @type {const} */ (["SIGINT", "SIGTERM", "SIGHUP"])) {
    process.on(signal, () => {
      if (process.listenerCount(signal) === 1) process.exit(128 + os.constants.signals[signal]);
    });
  }
}
