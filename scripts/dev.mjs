#!/usr/bin/env node
// `npm run dev`: make sure the shared dev server is up (the openbots launcher in dev mode:
// ~/opne-bots-dev, port 4773, fake provider), then run bot-web's Vite dev server in the
// foreground on OPEN_BOTS_WEB_PORT (default 5174).
//
// Stopping this process (Ctrl-C, SIGTERM from npm or a terminal tab, SIGHUP from a closed
// terminal) stops Vite and every process under it. pnpm runs `vp dev` in a process group of its
// own, so a signal to our group alone never reached Vite: the pids under Vite come from one `ps`
// snapshot (scripts/lib/ownProcesses.mjs) taken before anything is signalled. The server keeps
// running for the other checkouts: `npm run openbots -- stop` stops it.
import { spawn } from "node:child_process";
import * as path from "node:path";

import { compatEnv } from "./lib/compat.mjs";
import { fail, repoRoot, run, sanitizedEnv } from "./lib/common.mjs";
import { signalEach, stillRuns, treeOf } from "./lib/ownProcesses.mjs";

const node = process.execPath;
const launcher = path.join(repoRoot, "apps", "openbots", "bin", "openbots.mjs");

// A running stack is left as it is (its web port may differ: this Vite's); start pairs a browser with this one.
const started = await run(node, [launcher, "start", "--dev", "--no-web"]);
if (started !== 0) fail("could not start the dev server (see above)");

const vite = spawn(node, [path.join(repoRoot, "scripts", "ws.mjs"), "dev", "@open-bots/bot-web"], {
  cwd: repoRoot,
  env: sanitizedEnv(compatEnv()),
  stdio: "inherit",
});
vite.on("error", (error) => fail(`could not start Vite: ${error.message}`));

let stopping = false;
async function stop(name) {
  if (stopping) return;
  stopping = true;
  const tree = treeOf(vite);
  signalEach(tree, "SIGTERM");
  if (tree.length === 0) vite.kill("SIGTERM");
  for (let waited = 0; waited < 5000 && tree.some(stillRuns); waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
  signalEach(tree, "SIGKILL");
  process.exit(name === "SIGINT" ? 130 : name === "SIGHUP" ? 129 : 143);
}
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => void stop(name));

vite.on("exit", (code, killed) => {
  if (!stopping) process.exit(code ?? (killed ? 1 : 0));
});
