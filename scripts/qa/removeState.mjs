// How a QA script removes the scratch it made (a stack's state folder, a scratch home): once, at its
// end, with Node's own retries. A folder that still cannot be removed is said in ONE line that names
// what is left and, when this machine can tell, the process that holds or writes it; it never throws,
// so a script whose checks all passed is not turned into a failure after its result line. The
// leftover is not hidden: the folder stays, and the suite (e2e-all.mjs) counts what a script left
// under its temp folder and names the script.
//
//   import { removeState } from "./removeState.mjs";
//   removeState(scratch);            // { removed: true } or { removed: false, left, holders, line }
import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";

/** The line's fixed start: the suite and a person grep for it. */
export const LEFT_PREFIX = "state left:";

// stderr: a script whose stdout is a report (browser.mjs) keeps it whole; the suite logs both.
const say = (line) => process.stderr.write(`${line}\n`);

/** Makes a tree the owner can remove again (the launcher leaves parts of its runtime read-only). */
function makeWritable(dir) {
  const walk = (at) => {
    let stat;
    try {
      stat = fs.lstatSync(at);
    } catch {
      return;
    }
    if (!stat.isDirectory()) return;
    try {
      fs.chmodSync(at, stat.mode | 0o700);
    } catch {
      // not ours to change: the removal says what is left
    }
    let names = [];
    try {
      names = fs.readdirSync(at);
    } catch {
      return;
    }
    for (const name of names) walk(path.join(at, name));
  };
  walk(dir);
}

/** Up to `limit` paths under `dir` (relative, folders first as they are met), and how many there are. */
export function leftUnder(dir, limit = 8, { skipTop = [] } = {}) {
  const names = [];
  let count = 0;
  const walk = (rel, depth) => {
    let entries = [];
    try {
      entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (rel === "" && skipTop.includes(entry.name)) continue;
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      count += 1;
      if (names.length < limit) names.push(entry.isDirectory() ? `${child}/` : child);
      if (entry.isDirectory() && !entry.isSymbolicLink() && depth < 6) walk(child, depth + 1);
    }
  };
  walk("", 0);
  return { count, names };
}

/**
 * Processes other than this one whose working folder or command line names `dir` (and, on Linux, whose
 * environment does: a stack's children carry its state folder there): `[{ pid, how, command }]`.
 * `procRoot` is for tests.
 */
export function holdersOf(dir, { procRoot = "/proc", platform = process.platform } = {}) {
  const found = [];
  const inside = (value) => value === dir || value.startsWith(`${dir}/`) || value.startsWith(`${dir} `);
  if (platform === "linux") {
    let pids = [];
    try {
      pids = fs.readdirSync(procRoot).filter((name) => /^\d+$/.test(name));
    } catch {
      return found;
    }
    for (const pid of pids) {
      if (Number(pid) === process.pid) continue;
      let command;
      try {
        command = fs.readFileSync(path.join(procRoot, pid, "cmdline"), "utf8").replaceAll("\0", " ").trim();
      } catch {
        continue;
      }
      const how = [];
      try {
        // A removed folder reads back as "<path> (deleted)".
        if (inside(fs.readlinkSync(path.join(procRoot, pid, "cwd")))) how.push("cwd");
      } catch {
        // not readable: someone else's
      }
      if (command.includes(dir)) how.push("command");
      try {
        if (fs.readFileSync(path.join(procRoot, pid, "environ"), "utf8").split("\0").some((entry) => entry.slice(entry.indexOf("=") + 1).includes(dir))) how.push("environment");
      } catch {
        // not readable: someone else's
      }
      if (how.length > 0) found.push({ pid: Number(pid), how: how.join("+"), command: command.slice(0, 120) });
    }
    return found;
  }
  try {
    const table = execFileSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" });
    for (const line of table.split("\n")) {
      const match = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (match && Number(match[1]) !== process.pid && match[2].includes(dir)) found.push({ pid: Number(match[1]), how: "command", command: match[2].slice(0, 120) });
    }
  } catch {
    // no process table: the line says what is left without who
  }
  return found;
}

/** The one line for a folder that is still there. */
export function leftLine(dir, left, holders, why) {
  const what = left.count === 0 ? "the folder itself" : `${left.count} ${left.count === 1 ? "entry" : "entries"} (${left.names.join(", ")}${left.count > left.names.length ? ", …" : ""})`;
  const who = holders.length === 0 ? "no process of this machine names it" : `named by ${holders.map((holder) => `pid ${holder.pid} [${holder.how}] ${holder.command}`).join("; ")}`;
  return `${LEFT_PREFIX} ${dir}: ${what}; ${who} (${why})`;
}

/**
 * Removes `dir` and everything in it, with Node's retries (`maxRetries`, `retryDelay`: about 3 s in
 * all), making read-only parts writable when a removal is refused. A folder that is gone already is
 * removed. Never throws. `rm` and `log` are for tests.
 */
export function removeState(dir, { maxRetries = 5, retryDelay = 200, rm = fs.rmSync, log = say } = {}) {
  const target = path.resolve(dir);
  const attempt = () => rm(target, { recursive: true, force: true, maxRetries, retryDelay });
  let error;
  try {
    attempt();
    return { removed: true };
  } catch (first) {
    error = first;
  }
  if (error?.code === "EACCES" || error?.code === "EPERM") {
    makeWritable(target);
    try {
      attempt();
      return { removed: true };
    } catch (second) {
      error = second;
    }
  }
  const left = leftUnder(target);
  const holders = holdersOf(target);
  const line = leftLine(target, left, holders, String(error?.code ?? error?.message ?? error));
  log(line);
  return { removed: false, left, holders, line };
}

/**
 * Not a script's scratch: Node's compile cache, which npm turns on (`module.enableCompileCache()`,
 * whose default folder is `<os.tmpdir()>/node-compile-cache`) when a script runs it (`ws.mjs preview`).
 */
export const TOOL_CACHES = Object.freeze(["node-compile-cache"]);

/**
 * The folder every server on a computer shares for its update locks and "at work" leases
 * (providerMaintenanceCommandCoordinator.ts, from v0.1.18 made on every start). The server takes its own
 * locks out and leaves the folder: empty it is nobody's scratch, with a lock still in it it is.
 */
export const SERVER_LOCKS = "t3code-provider-updates";
const isEmptyDir = (dir) => {
  try {
    return fs.readdirSync(dir).length === 0;
  } catch {
    return false;
  }
};

/**
 * The processes that still name `dir` after up to `ms`: what was only on its way out when the script
 * exited (a preview server, a browser's helper) gets that long to go. `holders` is for tests.
 */
export async function holdersStaying(dir, { ms = 10_000, every = 250, holders = holdersOf } = {}) {
  const until = Date.now() + ms;
  for (;;) {
    const found = holders(dir);
    if (found.length === 0 || Date.now() >= until) return found;
    await new Promise((resolve) => setTimeout(resolve, every));
  }
}

/**
 * What a script left once it exited and its stack was stopped (e2e-all.mjs): every script removes
 * the scratch it made with removeState, so anything in its own temp dir is a leftover, and so is a
 * folder elsewhere that removeState said it could not remove (its `state left:` lines in the
 * script's log). So is a process that still names the temp dir, with its files or without: a sandbox
 * helper whose parent was stopped while it started waits for good, and the removal doesn't end it.
 * `staying`: what holdersStaying found. `{ count, names, holders, said }`, or null when there is none.
 */
export function scratchLeftOf(scriptTmp, logText, staying) {
  const left = leftUnder(scriptTmp, 8, { skipTop: isEmptyDir(path.join(scriptTmp, SERVER_LOCKS)) ? [...TOOL_CACHES, SERVER_LOCKS] : TOOL_CACHES });
  const said = String(logText).split("\n").filter((line) => line.startsWith(LEFT_PREFIX)).map((line) => line.slice(0, 400));
  if (left.count === 0 && said.length === 0 && staying.length === 0) return null;
  return { count: left.count, names: left.names, holders: staying.map((holder) => `pid ${holder.pid} [${holder.how}] ${holder.command}`), said };
}

/** The suite's line for it: `LEFT    handoffs-e2e.ts   2 entries in its temp folder (a/, a/b); named by pid 12 [cwd] node …`. */
export function suiteLeftLine(script, left) {
  const noFile = left.holders.length === 0 ? null : `nothing in its temp folder, but still running and naming it: ${left.holders.join("; ")}`;
  const inTmp = left.count === 0 ? noFile : `${left.count} ${left.count === 1 ? "entry" : "entries"} in its temp folder (${left.names.join(", ")}${left.count > left.names.length ? ", …" : ""}); ${left.holders.length > 0 ? `named by ${left.holders.join("; ")}` : "no process names it"}`;
  return `${"LEFT".padEnd(7)} ${script.padEnd(32)} ${[inTmp, ...left.said].filter(Boolean).join(" ;; ")}`;
}
