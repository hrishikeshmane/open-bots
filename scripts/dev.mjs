#!/usr/bin/env node
// `npm run dev`: make sure the shared dev server is up (the openbots launcher in dev mode:
// ~/opne-bots-dev, port 4773, fake provider), then run bot-web's Vite dev server in the
// foreground on OPEN_BOTS_WEB_PORT (default 5174).
//
// Stopping this process (Ctrl-C, SIGTERM from npm or a terminal tab, SIGHUP from a closed
// terminal) stops Vite and every process under it. pnpm runs `vp dev` in a process group of its
// own, so a signal to our group alone never reached Vite. The server keeps running for the other
// checkouts: `npm run openbots -- stop` stops it.
import { spawn } from "node:child_process";
import * as path from "node:path";

import { compatEnv } from "./lib/compat.mjs";
import { capture, fail, log, repoRoot, run, sanitizedEnv } from "./lib/common.mjs";

const node = process.execPath;
const launcher = path.join(repoRoot, "apps", "openbots", "bin", "openbots.mjs");

/** The launcher's own view: whether the dev stack runs, and the web port it recorded at its start. */
function devStack() {
  try {
    const status = JSON.parse(capture(node, [launcher, "--dev", "status", "--json"], { allowFailure: true }));
    return { running: status.running === true, webPort: status.ports?.web, recordedWebPort: status.ports?.recorded?.web ?? null };
  } catch {
    return { running: false };
  }
}

const stack = devStack();
if (stack.running && stack.recordedWebPort !== null && stack.recordedWebPort !== stack.webPort) {
  // `start` refuses a web port that differs from the running stack's, even with --no-web. A
  // worktree's own Vite needs nothing from `start` here: the server is already up.
  log(`dev server already running (its web port is :${stack.recordedWebPort}); this Vite uses :${stack.webPort}`);
  log(`pair a browser with it: npm run openbots -- pair --web-port ${stack.webPort}`);
} else {
  const started = await run(node, [launcher, "start", "--dev", "--no-web"]);
  if (started !== 0) fail("could not start the dev server (see above)");
}

/** Every live descendant of `root`, read from one `ps` snapshot (ppid links break once a parent exits). */
function descendants(root) {
  const children = new Map();
  for (const line of capture("ps", ["-A", "-o", "pid=,ppid="], { allowFailure: true }).split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (!pid) continue;
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  const found = [];
  for (let queue = [root]; queue.length > 0; ) {
    for (const child of children.get(queue.shift()) ?? []) {
      found.push(child);
      queue.push(child);
    }
  }
  return found;
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const signal = (pids, name) => {
  for (const pid of pids) {
    try {
      process.kill(pid, name);
    } catch {
      // already gone
    }
  }
};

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
  const tree = [vite.pid, ...descendants(vite.pid)];
  signal(tree, "SIGTERM");
  for (let waited = 0; waited < 5000 && tree.some(alive); waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
  signal(tree.filter(alive), "SIGKILL");
  process.exit(name === "SIGINT" ? 130 : name === "SIGHUP" ? 129 : 143);
}
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => void stop(name));

vite.on("exit", (code, killed) => {
  if (!stopping) process.exit(code ?? (killed ? 1 : 0));
});
