#!/usr/bin/env node
// Runs one bwrap trial for sandbox.mjs (bwrapTrial) and looks at it from the host while it runs
// (security review of fix/sandbox-trial: every other check is printed output, which a fake that
// only prints the answers passes). The trial command prints its answers, then a ready line, then
// waits on stdin. Meanwhile this walks every process under the bwrap it started
// (/proc/<pid>/task/*/children), keeps those that hold the trial's own stdin and stdout (their
// /proc/<pid>/fd/0 and fd/1 are the pipes this made, read before bwrap ran, from a /bin/sh stand-in
// that execs it at the runner's go, TRIAL_HOLD: a decoy child with other stdio does not count, and
// a bwrap that swaps its fd 0 and 1 at once can't pick others), reads their /proc/<pid>/ns/{pid,mnt,net,user} and compares them
// with the launcher's; then it lets the command finish. It raises the bar against a wrong or
// passthrough binary; one built to fool it can still hand a namespaced child its pipes. The
// sha256 pin in sandbox-tools.json is what stops that.
//
// The trial runs in a process group of its own: a timeout, too much output, or the end of the
// trial kills the whole group, so nothing it started outlives it. bwrapTrial runs this with
// spawnSync, so the launcher stays synchronous; one run takes ~15 ms plus Node's start.
//
//   node bwrapTrialRunner.mjs '{"file":…,"args":[…],"env":{…},"timeoutMs":5000,"own":{"pid":"pid:[…]",…}}'
//
// It prints one JSON line: { status, signal, stdout, stderr, error, timedOut, overflow, ns }, `ns`
// null when the ready line never came, else { pipes, walked, holders, pid, depth, same, unreadable }
// (`pid` etc.: the pipe holder the trial is judged by, `pickAnswering`).
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/** The namespaces the sandboxed command must not share with the launcher. */
export const TRIAL_NAMESPACES = Object.freeze(["pid", "mnt", "net", "user"]);
/** What the trial command prints once it has answered, before it waits on stdin. */
export const TRIAL_READY = "openbots-sandbox-ready";
/** The most the trial may print on stdout (and is kept of stderr): more ends it. */
export const TRIAL_OUTPUT_LIMIT = 64 * 1024;
/** How long after the trial's own process exits its output may still arrive. */
const EXIT_GRACE_MS = 150;
/** The most processes walked under bwrap. */
const MAX_TREE = 64;
/**
 * How the trial starts: /bin/sh holds the trial's stdin and stdout and waits for the runner's go,
 * one line on that stdin, then execs bwrap in the same process with the same fds. The runner
 * reads which pipes they are while only this stand-in holds them, so nothing bwrap does at its
 * start (a dup2 over fd 0 and 1) picks the pipes the walk looks for. Not the runner's own ends:
 * Node's stdio pipes are socket pairs, whose two ends are different sockets. The go comes on
 * stdin itself because a `read <&3` would put fd 3 on fd 0 while it waits; `read` takes no more
 * than its line from a pipe or socket, so the rest of stdin is the trial's.
 */
export const TRIAL_HOLD = 'IFS= read -r _ || exit 125; exec "$0" "$@"';
const HOLD_SHELL = "/bin/sh";

/** The children of `pid`, from /proc/<pid>/task/<tid>/children; else (no such file) from every process's ppid. */
export function childrenOf(pid, { procRoot = "/proc" } = {}) {
  const found = [];
  let tasks;
  try {
    tasks = fs.readdirSync(path.join(procRoot, String(pid), "task"));
  } catch {
    return found;
  }
  let readable = false;
  for (const tid of tasks) {
    try {
      const text = fs.readFileSync(path.join(procRoot, String(pid), "task", tid, "children"), "utf8").trim();
      readable = true;
      if (text !== "") found.push(...text.split(/\s+/).map(Number));
    } catch {
      // gone, or a kernel without CONFIG_PROC_CHILDREN
    }
  }
  if (readable) return found;
  for (const entry of fs.readdirSync(procRoot)) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = fs.readFileSync(path.join(procRoot, entry, "stat"), "utf8");
      if (Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) === pid) found.push(Number(entry));
    } catch {
      // gone
    }
  }
  return found;
}

/** Every process under `pid` (breadth first, `pid` itself first), each with its depth; at most MAX_TREE. */
export function processTree(pid, options = {}) {
  const tree = [{ pid, depth: 0 }];
  for (let index = 0; index < tree.length && tree.length < MAX_TREE; index += 1) {
    for (const child of childrenOf(tree[index].pid, options)) {
      if (tree.length >= MAX_TREE) break;
      if (!tree.some((entry) => entry.pid === child)) tree.push({ pid: child, depth: tree[index].depth + 1 });
    }
  }
  return tree;
}

/** `/proc/<pid>/fd/<fd>`'s target (`pipe:[…]`, `socket:[…]`), or null. */
export function fdLink(pid, fd, { procRoot = "/proc" } = {}) {
  try {
    return fs.readlinkSync(path.join(procRoot, String(pid), "fd", String(fd)));
  } catch {
    return null;
  }
}

/** `/proc/<pid>/ns/<name>` for each of TRIAL_NAMESPACES (null when unreadable). */
export function namespaceLinks(pid, { procRoot = "/proc" } = {}) {
  return Object.fromEntries(
    TRIAL_NAMESPACES.map((name) => {
      try {
        return [name, fs.readlinkSync(path.join(procRoot, String(pid), "ns", name))];
      } catch {
        return [name, null];
      }
    }),
  );
}

/** Which of `theirs` are the same as `own` (the launcher's), and which could not be read on either side. */
export function compareNamespaces(own, theirs) {
  const unreadable = TRIAL_NAMESPACES.filter((name) => typeof own?.[name] !== "string" || typeof theirs?.[name] !== "string");
  const same = TRIAL_NAMESPACES.filter((name) => !unreadable.includes(name) && own[name] === theirs[name]);
  return { same, unreadable };
}

/**
 * The processes under `root` that hold the trial's stdin and stdout (`pipes`, as fd 0 and 1 were
 * before bwrap ran: TRIAL_HOLD), each with how its namespaces compare with `own`.
 */
export function trialPipeHolders(root, pipes, own, options = {}) {
  const tree = processTree(root, options);
  const holders = tree
    .filter((entry) => fdLink(entry.pid, 0, options) === pipes.stdin && fdLink(entry.pid, 1, options) === pipes.stdout)
    .map((entry) => ({ ...entry, ...compareNamespaces(own, namespaceLinks(entry.pid, options)) }));
  return { walked: tree.length, holders };
}

/**
 * The pipe holder the trial is judged by: one in four namespaces of its own if there is one, else
 * the one that shares the fewest (the deepest of those), else null (no process holds the pipes).
 */
export function pickAnswering(holders) {
  const isolated = holders.find((holder) => holder.same.length === 0 && holder.unreadable.length === 0);
  if (isolated) return isolated;
  const ranked = [...holders].sort((a, b) => a.same.length + a.unreadable.length - (b.same.length + b.unreadable.length) || b.depth - a.depth);
  return ranked[0] ?? null;
}

function main() {
  const { file, args, env, timeoutMs, own } = JSON.parse(process.argv[2]);
  const result = { status: null, signal: null, stdout: "", stderr: "", error: null, timedOut: false, overflow: false, ns: null };
  let child;
  let done = false;
  let killed = false;
  const killGroup = () => {
    if (killed || !child?.pid) return;
    killed = true;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // the group is gone
    }
  };
  const finish = () => {
    if (done) return;
    done = true;
    killGroup();
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exit(0);
  };
  // What spawning it directly would have said of a binary that isn't there (the stand-in would only exit 127).
  if (typeof file === "string" && path.isAbsolute(file)) {
    try {
      fs.accessSync(file, fs.constants.X_OK);
    } catch (error) {
      result.error = `spawn ${file} ${error.code ?? error.message}`;
      return finish();
    }
  }
  try {
    // Its own process group (detached), so a timeout or the end of the trial can kill all of it.
    child = spawn(HOLD_SHELL, ["-c", TRIAL_HOLD, file, ...args], { env, stdio: ["pipe", "pipe", "pipe"], detached: true });
  } catch (error) {
    result.error = error.message;
    return finish();
  }
  // The trial's own stdin and stdout, read while the stand-in holds them and waits (TRIAL_HOLD); then bwrap starts.
  const pipes = child.pid ? { stdin: fdLink(child.pid, 0), stdout: fdLink(child.pid, 1) } : null;
  child.stdin.on("error", () => {}); // EPIPE: it exited without reading
  child.stdin.write("\n");
  const timer = setTimeout(() => {
    result.timedOut = true;
    killGroup();
    setTimeout(finish, EXIT_GRACE_MS);
  }, timeoutMs);
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    if (result.stdout.length + chunk.length > TRIAL_OUTPUT_LIMIT) {
      result.stdout += chunk.slice(0, TRIAL_OUTPUT_LIMIT - result.stdout.length);
      result.overflow = true;
      clearTimeout(timer);
      killGroup();
      setTimeout(finish, EXIT_GRACE_MS);
      return;
    }
    result.stdout += chunk;
    if (result.ns === null && result.stdout.includes(TRIAL_READY)) {
      if (!pipes?.stdin || !pipes?.stdout) {
        result.ns = { pipes, walked: 0, holders: 0, pid: null, depth: null, same: [], unreadable: [] };
      } else {
        const { walked, holders } = trialPipeHolders(child.pid, pipes, own);
        const answering = pickAnswering(holders);
        result.ns = { pipes, walked, holders: holders.length, pid: answering?.pid ?? null, depth: answering?.depth ?? null, same: answering?.same ?? [], unreadable: answering?.unreadable ?? [] };
      }
      child.stdin.end("\n");
    }
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    if (result.stderr.length < TRIAL_OUTPUT_LIMIT) result.stderr += chunk.slice(0, TRIAL_OUTPUT_LIMIT - result.stderr.length);
  });
  child.on("error", (error) => {
    clearTimeout(timer);
    result.error = error.code === "ENOENT" ? `spawn ${file} ENOENT` : error.message;
    finish();
  });
  // Exit, not close: a process it left behind may hold the pipes open; its output gets a short grace.
  child.on("exit", (status, signal) => {
    clearTimeout(timer);
    result.status = status;
    result.signal = signal;
    setTimeout(finish, EXIT_GRACE_MS);
  });
  child.on("close", () => {
    if (result.status !== null || result.signal !== null) finish();
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
