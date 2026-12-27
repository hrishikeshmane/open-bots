// Sandbox helpers that a stop would leave for good. Claude Code runs its own reads of a folder in a
// `bwrap`, some in a session of their own. When it is stopped while one starts, bwrap's first process
// can go before it lets its second one on; that one then waits for a word nobody can send, and never
// gets to run anything. The stop's signal to the supervisor's group doesn't reach it.
//
// The chat server leaves another (agentScope.ts HOLD_SCRIPT, from v0.1.18): where a user systemd runs, each
// agent is in a scope of its own, with a `sleep` of 68 years beside it that keeps the scope loaded. The
// server stops the scope once the agent has gone, but not always when it is going itself.
//
// Which ones are ours is known by a mark, and by nothing else: each supervisor makes one at random,
// writes it to `<run>/server-marks.json` before it starts the server, and gives it to the server in
// SERVER_MARK_ENV, which every process under it inherits. Nobody else is given it (env.mjs drops one
// that came in from outside). Of the marked ones, only a bwrap still in that wait is ended, and that
// sleep once nothing else is in its scope: anything else, whatever it is, is not this file's.
//
// Linux only: elsewhere no bwrap runs, and nothing is looked for.
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { everyProcess, isRecorded, lookAt, signalOurs } from "./ownProcess.mjs";
import { writeWhole } from "./pidFile.mjs";

/** The variable the server's children carry the mark in. */
export const SERVER_MARK_ENV = "OPEN_BOTS_SERVER_MARK";
const MARK = /^[0-9a-f-]{36}$/;
const fileOf = (runDir) => path.join(runDir, "server-marks.json");
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The marks of the supervisors no stop has cleaned up after yet. */
function marksIn(runDir) {
  try {
    const marks = JSON.parse(fs.readFileSync(fileOf(runDir), "utf8"));
    return Array.isArray(marks) ? marks.filter((mark) => typeof mark === "string" && MARK.test(mark)) : [];
  } catch {
    return [];
  }
}

/** Whether a supervisor ran here that no stop has cleaned up after (a service manager's restart, a crash). */
export const helpersMayBeLeft = (runDir) => marksIn(runDir).length > 0;

/**
 * A new supervisor's mark, recorded in `runDir` beside those of earlier ones that no stop followed.
 * One that can't be recorded (a full disk) never keeps the server down: a stop then proves nothing by it.
 */
export function newServerMark(runDir) {
  const mark = randomUUID();
  try {
    writeWhole(fileOf(runDir), `${JSON.stringify([...marksIn(runDir).slice(-19), mark])}\n`);
  } catch {
    // what the server leaves then stays, as unproven
  }
  return mark;
}

const under = (procRoot, pid, name) => path.join(procRoot, String(pid), name);

/** Whether `pid` was started under a server with one of `marks`; null when it can't be read. */
function carries(pid, marks, procRoot) {
  try {
    const held = fs.readFileSync(under(procRoot, pid, "environ"), "utf8").split("\0");
    return marks.some((mark) => held.includes(`${SERVER_MARK_ENV}=${mark}`));
  } catch {
    return null;
  }
}

/** The file a process runs, as it was named when it started (an update may have removed it since), or null. */
function programOf(pid, procRoot) {
  try {
    return fs.readlinkSync(under(procRoot, pid, "exe")).replace(/ \(deleted\)$/, "");
  } catch {
    return null;
  }
}

/**
 * Whether `pid` is a bwrap in the wait it can't leave: it holds the counter bwrap's second process
 * waits on (an eventfd that blocks; the first one's own, while it runs a program, doesn't). The first
 * one holds it too for a moment, but has a child then: the caller looks at that.
 */
function waits(pid, procRoot) {
  if (path.basename(programOf(pid, procRoot) ?? "") !== "bwrap") return false;
  try {
    return fs.readdirSync(under(procRoot, pid, "fd")).some((fd) => {
      if (fs.readlinkSync(under(procRoot, pid, `fd/${fd}`)) !== "anon_inode:[eventfd]") return false;
      const flags = /^flags:\s*([0-7]+)$/m.exec(fs.readFileSync(under(procRoot, pid, `fdinfo/${fd}`), "utf8"))?.[1];
      return flags !== undefined && (Number.parseInt(flags, 8) & fs.constants.O_NONBLOCK) === 0;
    });
  } catch {
    return false; // gone, or not ours to read
  }
}

/** What the server starts beside an agent, word for word. */
const HOLDER = ["sleep", "2147483647"];
/** A scope the server made for an agent, in its slice for one home (`agentScope.ts` unitName, ownedAgentSlice). */
const AGENT_SCOPE = /\/app-t3code-agents-[0-9a-f]{12}\.slice\/t3code-[^/]+-[0-9a-f]{8}\.scope$/;

/** The systemd unit's control group of `pid`, or null. */
function groupOf(pid, procRoot) {
  try {
    // cgroup v2's line, or on a computer still on v1 the one systemd keeps for itself.
    return /^\d+:(?:name=systemd)?:(\/.*)$/m.exec(fs.readFileSync(under(procRoot, pid, "cgroup"), "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
}

/** The scope `pid` holds, when it is the server's sleep in an agent's scope, else null. */
function heldScope(pid, procRoot) {
  const args = lookAt(pid, { procRoot })?.args;
  if (args?.length !== HOLDER.length || !HOLDER.every((word, index) => args[index] === word)) return null;
  const scope = groupOf(pid, procRoot);
  return scope !== null && AGENT_SCOPE.test(scope) ? scope : null;
}

/** Whether `pid` is that sleep and nothing else runs in its scope, or in a group below it. */
function holdsAlone(pid, procRoot) {
  const scope = heldScope(pid, procRoot);
  if (scope === null) return false;
  return !(everyProcess({ procRoot }) ?? []).some((each) => {
    if (each.pid === pid || each.ended) return false;
    const group = groupOf(each.pid, procRoot);
    return group === scope || group?.startsWith(`${scope}/`) === true;
  });
}

/** The marked sleeps in agents' scopes: `alone`, and `beside` one that still has company (an agent that is ending, or one that stays). */
function holders(marks, procRoot) {
  const found = { alone: [], beside: [] };
  for (const each of everyProcess({ procRoot }) ?? []) {
    if (each.ended || heldScope(each.pid, procRoot) === null || carries(each.pid, marks, procRoot) !== true) continue;
    const seen = lookAt(each.pid, { procRoot });
    if (seen !== null && isRecorded(seen, each.start)) found[holdsAlone(each.pid, procRoot) ? "alone" : "beside"].push(seen);
  }
  return found;
}

/** The bwraps in that wait whose parent has gone: `{ marked, unmarked }`, each lookAt's; `unmarked` only those that run `ownBwrap`. */
function stuck(marks, { ownBwrap = null, procRoot = "/proc" } = {}) {
  const all = everyProcess({ procRoot }) ?? [];
  const byPid = new Map(all.map((each) => [each.pid, each]));
  const parents = new Set(all.filter((each) => !each.ended).map((each) => each.ppid));
  const found = { marked: [], unmarked: [] };
  for (const each of all) {
    if (each.ended || parents.has(each.pid) || !waits(each.pid, procRoot)) continue;
    // Its bwrap still runs: it may yet be let on.
    if (byPid.get(each.ppid)?.ended === false && path.basename(programOf(each.ppid, procRoot) ?? "") === "bwrap") continue;
    const seen = lookAt(each.pid, { procRoot });
    if (seen === null || !isRecorded(seen, each.start)) continue;
    if (carries(each.pid, marks, procRoot) === true) found.marked.push(seen);
    else if (ownBwrap !== null && programOf(each.pid, procRoot) === ownBwrap) found.unmarked.push(seen);
  }
  return found;
}

/**
 * Once this install's supervisor and server are gone: ends the helpers of theirs that wait for good and
 * the sleeps their agents' scopes were held with, each alone, after looking once more that it is that
 * process, still marked and still waiting (or still alone in its scope). SIGKILL: neither has anything
 * to put away. Resolves `{ ended, left, unproven }`, pids each: `left`, ours but still there;
 * `unproven`, a bwrap in the same wait and running this install's own (`ownBwrap`) without a mark, so
 * left alone (one from a version before the mark, or someone else's).
 * `kill`, `procRoot` and the times are for tests.
 */
export async function endStuckHelpers(runDir, { ownBwrap = null, waitMs = 2_000, step = 100, kill = process.kill, procRoot = "/proc", platform = process.platform } = {}) {
  if (platform !== "linux") return { ended: [], left: [], unproven: [] };
  const marks = marksIn(runDir);
  const own = ownBwrap === null ? null : realOr(ownBwrap);
  const look = () => ({ ...stuck(marks, { ownBwrap: own, procRoot }), ...holders(marks, procRoot) });
  const ended = new Set();
  let found = look();
  const some = () => found.marked.length + found.alone.length + found.beside.length > 0;
  for (const until = Date.now() + waitMs; some() && Date.now() < until; found = look()) {
    for (const [list, still] of [[found.marked, waits], [found.alone, holdsAlone]]) {
      for (const seen of list) {
        if (carries(seen.pid, marks, procRoot) === true && still(seen.pid, procRoot) && signalOurs(seen, "SIGKILL", { kill, procRoot }) !== null) ended.add(seen.pid);
      }
    }
    await nap(step);
  }
  const left = [...found.marked, ...found.alone].map(({ pid }) => pid);
  // Kept while one is left, so the next stop still knows it.
  if (!some()) fs.rmSync(fileOf(runDir), { force: true });
  return { ended: [...ended].filter((pid) => !left.includes(pid)), left, unproven: found.unmarked.map(({ pid }) => pid) };
}

function realOr(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
}
