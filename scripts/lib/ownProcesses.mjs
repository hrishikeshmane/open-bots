// The one place under scripts/ (and apps/desktop/scripts/) that signals a process by its pid. A
// check once ended every process of one program on a shared machine by its name; nothing here can.
//
// First choice: what the run started itself, by the handle `spawn` gave it.
//   treeOf(child), stopTree(child)   the child and what is under it, seen while the child lives
//   groupOf(child), signalGroup(child, signal)   the process group of a child spawned `detached`;
//                                    the signal reaches what is under it in another group too
//   rememberChild(child, file), rememberedChild(file)   the same child, from a later process
//
// Only for what gets away from that (a wrapper's detached collector, a sandbox helper that outlives
// its parent), a search by a folder this very run made:
//   ownFolder(prefix)                 mkdtemp, and the folder is registered as this run's
//   reapOwnProcesses(folder)          signals every process that carries the folder
//   ownProcess(folder, pid)           the same test for one pid read from the run's own state
// A process is one of them only when ALL of this holds: the folder came from ownFolder (anything
// else throws before any process is looked at); the process is this user's; it started after this
// run did; its environment (or, for a `bwrap`, an argument) names a path in that folder.
//
// Every signal goes through `send`, which reads the pid's start time again right before it, so a
// pid that now belongs to another process is left alone, and says pid, program and start time on
// stderr. scripts/test/ownProcessesOnly.test.mjs fails on a signal by pid anywhere else.
//
// Without /proc (macOS) no process's environment can be read. The search finds nothing there, so such
// a leftover stays; a pid from the run's own state is taken when its process is this user's and began
// after the run; the tree and the group come from `ps` and work the same.
import { ChildProcess, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

/** Names a folder of this run in the environment of what it starts, where none of the others does. */
export const RUN_VAR = "OPEN_BOTS_QA_RUN";
/** The variables whose value marks a process as a run's: each names a folder of its own state. */
export const MARK_VARS = Object.freeze(["CODEX_HOME", "CLAUDE_CONFIG_DIR", "OPEN_BOTS_DEV_DIR", "OPEN_BOTS_HOME", "HOME", RUN_VAR]);

/**
 * A process as it was seen. `start`: when it began, as the system counts it (Linux: clock ticks
 * since boot; else `ps`'s date), which with the pid names one process and no later one.
 * @typedef {{ readonly pid: number, readonly ppid: number, readonly pgrp: number, readonly start: string, readonly name: string }} Seen
 */

const hasProc = () => fs.existsSync("/proc/self/stat");

/** @returns {Seen & { state: string }} */
function fromStat(stat) {
  // "pid (comm) state ppid pgrp … start …": comm may hold spaces and brackets, so read after the last ")".
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return { pid: Number(stat.slice(0, stat.indexOf(" "))), ppid: Number(fields[1]), pgrp: Number(fields[2]), start: fields[19], name: stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")")), state: fields[0] };
}

const PS_COLUMNS = ["pid=", "ppid=", "pgid=", "uid=", "stat=", "lstart=", "comm="].flatMap((column) => ["-o", column]);
/** The processes in `ps` output of PS_COLUMNS. */
export function fromPs(text) {
  return text.split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\S+\s+[\d:]+\s+\d+)\s+(.*)$/.exec(line);
    return match === null ? [] : [{ pid: Number(match[1]), ppid: Number(match[2]), pgrp: Number(match[3]), uid: Number(match[4]), start: match[6].replace(/\s+/g, " "), name: path.basename(match[7].trim()), state: match[5][0] }];
  });
}
/** @param {ReadonlyArray<string>} which */
const ps = (which) => fromPs(spawnSync("ps", [...which, ...PS_COLUMNS], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } }).stdout ?? "");

/** The process `pid` is right now, or null. */
function look(pid) {
  if (!hasProc()) return ps(["-p", String(pid)])[0] ?? null;
  try {
    return fromStat(fs.readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return null;
  }
}
/** Every process there is. */
function everyProcess() {
  if (!hasProc()) return ps(["-A"]);
  return fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(look).filter((seen) => seen !== null);
}

// ---- signalling -----------------------------------------------------------------------------------

/** What this module found itself: nothing else can be signalled through it. */
const issued = new WeakSet();
/** @returns {Seen} */
const issue = ({ pid, ppid, pgrp, start, name }) => {
  const seen = Object.freeze({ pid, ppid, pgrp, start, name });
  issued.add(seen);
  return seen;
};
const say = (line) => process.stderr.write(`[own processes] ${line}\n`);
const words = (seen) => `pid ${seen.pid} (${seen.name}, started ${seen.start})`;

/** Whether `seen` is still running: that very process, not a later one with its pid. */
export function stillRuns(seen) {
  const now = look(seen.pid);
  return now !== null && now.start === seen.start && now.state !== "Z";
}

/** One signal to one process, when the pid is still that process's. */
function send(seen, signal) {
  if (!issued.has(seen)) throw new Error(`not a process this module found: ${JSON.stringify(seen)}`);
  if (!stillRuns(seen)) return false;
  try {
    process.kill(seen.pid, signal);
  } catch {
    return false; // gone meanwhile
  }
  say(`${signal} to ${words(seen)}`);
  return true;
}

/**
 * Sends `signal` to each of `processes` that is still the process it was. Returns the pids it reached.
 * @param {ReadonlyArray<Seen>} processes
 * @param {NodeJS.Signals} [signal]
 */
export const signalEach = (processes, signal = "SIGTERM") => processes.filter((seen) => send(seen, signal)).map((seen) => seen.pid);

// ---- what the run started, by its handle ----------------------------------------------------------

/** The child's process while it lives, else null: once it has exited its pid can be anyone's. */
function live(child) {
  if (!(child instanceof ChildProcess)) throw new Error("a child process this run started is needed, not a pid");
  return child.pid === undefined || child.exitCode !== null || child.signalCode !== null ? null : look(child.pid);
}

/**
 * The child and everything under it, deepest first; nothing once the child has exited.
 * @param {ChildProcess} child
 */
export function treeOf(child) {
  const top = live(child);
  if (top === null) return [];
  const under = Map.groupBy(everyProcess(), (seen) => seen.ppid);
  const found = [];
  const walk = (seen) => {
    for (const each of under.get(seen.pid) ?? []) walk(each);
    found.push(issue(seen));
  };
  walk(top);
  return found;
}

/**
 * Stops the child and everything under it, one process at a time.
 * @param {ChildProcess} child
 * @param {NodeJS.Signals} [signal]
 */
export function stopTree(child, signal = "SIGTERM") {
  const reached = signalEach(treeOf(child), signal);
  // No list of processes here (Windows, no ps): the child alone, by its handle.
  if (reached.length === 0 && child.exitCode === null && child.signalCode === null) child.kill(signal);
  return reached;
}

/** The child as the leader of a process group of its own (spawned `detached`), or null. */
const leader = (child) => {
  const seen = live(child);
  return seen !== null && seen.pgrp === seen.pid ? seen : null;
};
/**
 * The processes in the group of a child spawned `detached`; nothing once the child has exited, so a
 * run that must stop what outlives the child looks before the child goes.
 * @param {ChildProcess} child
 */
export function groupOf(child) {
  const top = leader(child);
  return top === null ? [] : everyProcess().filter((seen) => seen.pgrp === top.pid).map(issue);
}
/**
 * Signals the whole group of a child spawned `detached`, at once, then each process under it that has
 * moved to a group of its own (pnpm gives what it runs one). False when it did not: the child
 * has exited (its number may be another group's by now) or leads no group.
 * @param {ChildProcess} child
 * @param {NodeJS.Signals} [signal]
 */
export function signalGroup(child, signal = "SIGTERM") {
  const top = leader(child);
  if (top === null) return false;
  // Seen before anything is signalled: once a parent goes, what was under it can't be told.
  const moved = treeOf(child).filter((seen) => seen.pgrp !== top.pid);
  try {
    process.kill(-top.pid, signal);
  } catch {
    return false; // gone meanwhile
  }
  say(`${signal} to the group of ${words(top)}`);
  signalEach(moved, signal);
  return true;
}

/** Writes which process `child` is, for a later process of the same run (rememberedChild). */
export function rememberChild(child, file) {
  const seen = live(child);
  if (seen !== null) fs.writeFileSync(file, `${JSON.stringify({ pid: seen.pid, start: seen.start })}\n`);
}
/** The process rememberChild wrote down, while it is still that one; else null. */
export function rememberedChild(file) {
  let noted;
  try {
    noted = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  const seen = look(noted.pid);
  return seen !== null && seen.start === noted.start && seen.state !== "Z" ? issue(seen) : null;
}

// ---- what got away: a search by a folder of this run ---------------------------------------------

/** Each folder of this run → its spellings (as made, and as the system resolves it). */
const folders = new Map();

/**
 * A new folder of this run's: mkdtemp(`prefix`), registered, its real path returned. The only way a
 * folder becomes one that processes can be found by.
 * @param {string} prefix
 */
export function ownFolder(prefix) {
  if (!path.isAbsolute(prefix)) throw new Error(`a folder of this run needs an absolute path, not ${JSON.stringify(prefix)}`);
  const made = path.normalize(fs.mkdtempSync(prefix));
  const real = fs.realpathSync(made);
  folders.set(real, [...new Set([made, real])]);
  return real;
}
/** @returns {ReadonlyArray<string>} */
function spellings(folder) {
  const known = folders.get(folder);
  if (known === undefined) throw new Error(`${JSON.stringify(folder)} is not a folder this run made (ownFolder): no process is looked for by it`);
  return known;
}

const ticks = (start) => Number(start);
/** Whether `seen` carries one of `dirs`: `{ sandbox }`, or null. Reads nothing of another user's or an older process. */
function carries(seen, dirs, { names = MARK_VARS, sandboxes = false }) {
  const inside = (value) => {
    const at = path.normalize(value);
    return dirs.some((dir) => at === dir || at.startsWith(`${dir}${path.sep}`));
  };
  try {
    if (fs.statSync(`/proc/${seen.pid}`).uid !== process.getuid?.()) return null;
    if (!(ticks(seen.start) > ticks(look("self").start))) return null;
    const marked = fs.readFileSync(`/proc/${seen.pid}/environ`, "utf8").split("\0").some((pair) => {
      const at = pair.indexOf("=");
      return at > 0 && names.includes(pair.slice(0, at)) && inside(pair.slice(at + 1));
    });
    if (marked) return { sandbox: false };
    if (!sandboxes) return null;
    const args = fs.readFileSync(`/proc/${seen.pid}/cmdline`, "utf8").split("\0");
    return path.basename(args[0] ?? "") === "bwrap" && args.some(inside) ? { sandbox: true } : null;
  } catch {
    return null; // gone, or not ours to read
  }
}
function search(folder, options) {
  const dirs = spellings(folder);
  if (!hasProc()) return [];
  return everyProcess().flatMap((seen) => {
    const mark = carries(seen, dirs, options);
    return mark === null ? [] : [{ seen: issue(seen), ...mark }];
  });
}

/**
 * The processes that carry `folder` (from ownFolder) in one of `names`.
 * @param {string} folder
 * @param {{ names?: ReadonlyArray<string> }} [options]
 */
export const ownProcesses = (folder, { names } = {}) => search(folder, { names }).map(({ seen }) => seen);

/**
 * `pid`, read from this run's own state (a pid file, `status`), when that process carries `folder`;
 * else null: the pid is stale, or its process isn't this run's. (Without /proc: see the top.)
 * @param {string} folder
 * @param {number | null | undefined} pid
 * @param {{ names?: ReadonlyArray<string> }} [options]
 */
export function ownProcess(folder, pid, { names } = {}) {
  const dirs = spellings(folder);
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return null;
  const seen = look(pid);
  if (seen !== null && !hasProc()) return seen.uid === process.getuid?.() && Date.parse(seen.start) > Date.parse(look(process.pid)?.start ?? "") ? issue(seen) : null;
  return seen !== null && carries(seen, dirs, { names }) !== null ? issue(seen) : null;
}

/**
 * Stops what a run left behind, by its folder: a wrapper may start a detached OTel collector per
 * CODEX_HOME or CLAUDE_CONFIG_DIR that outlives the run, and inside a network namespace it keeps
 * that namespace alive. With `sandboxes`, also a `bwrap` with an argument in the folder: Codex
 * 0.166's file-system helpers run under one with only PATH and TMPDIR in its environment, and one a
 * closed app-server leaves behind lives on (measured: 1 to 11 a run). It ignores SIGTERM, so it
 * gets SIGKILL. Returns the pids it signalled.
 * @param {string} folder
 * @param {{ names?: ReadonlyArray<string>, signal?: NodeJS.Signals, sandboxes?: boolean }} [options]
 */
export const reapOwnProcesses = (folder, { names, signal = "SIGTERM", sandboxes = false } = {}) =>
  search(folder, { names, sandboxes }).filter(({ seen, sandbox }) => send(seen, sandbox ? "SIGKILL" : signal)).map(({ seen }) => seen.pid);

// ---- a process a person names ---------------------------------------------------------------------

/**
 * Asks the Node process a person named to open its inspector (SIGUSR1). Refused unless it is this
 * user's, its command line has `expect`, and it handles the signal: SIGUSR1 ends a program that doesn't.
 */
export function openInspector(pid, expect) {
  const seen = look(pid);
  if (seen === null || !hasProc()) throw new Error(`no process ${pid} to be read here`);
  const command = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ");
  const caught = BigInt(`0x${/^SigCgt:\s*([0-9a-f]+)$/m.exec(fs.readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? "0"}`);
  if (!expect || !command.includes(expect)) throw new Error(`process ${pid} is \`${command}\`, not one with ${expect}`);
  if (fs.statSync(`/proc/${pid}`).uid !== process.getuid?.()) throw new Error(`process ${pid} is another user's`);
  if ((caught & (1n << 9n)) === 0n) throw new Error(`process ${pid} does not handle SIGUSR1, which would end it: not a Node process`);
  if (!send(issue(seen), "SIGUSR1")) throw new Error(`process ${pid} ended`);
}
