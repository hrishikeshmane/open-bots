// Which process a recorded pid is, before anything is signalled. A pid alone names nobody: after a
// restart of the computer (or enough new processes) the system gives it to another program, someone's
// editor on a file of this install among them. So the supervisor and the Executor's sidecar record
// when each process they started began (`startOf`) beside its pid in their run folder's state.json,
// and a recorded pid is ours only while that same process holds it.
//
//   lookAt(pid)            the process that has the pid now, or null
//   startOf(pid)           when it began, for the record: a pid and its start name one process
//   isRecorded(seen, start)   whether it is the process a record names
//   endsWithArgs(seen, args)  for a record without a start (an older version's): its command line
//   groupIsOurs(leader, ours)   whether everyone in the group that pid led was started by it
//   signalOurs(seen, signal, { leader })   one signal, after looking once more
//
// Linux: /proc. Elsewhere (macOS): `ps`, which gives a start to the second and a command line as one
// string.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";

const PS_COLUMNS = ["pid=", "ppid=", "pgid=", "stat=", "lstart=", "args="].flatMap((column) => ["-o", column]);

/** This boot's id, or "" where it can't be read. Start times count from the boot, so they repeat after one. */
function bootId(procRoot) {
  try {
    return fs.readFileSync(`${procRoot}/sys/kernel/random/boot_id`, "utf8").trim();
  } catch {
    return "";
  }
}

/**
 * `/proc/<pid>/stat`: "pid (comm) state ppid pgrp session … num_threads … starttime …"; comm may hold
 * spaces and brackets. One whose first thread has ended while others still run has not: it still holds its files.
 */
function fromStat(stat) {
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return { pid: Number(stat.slice(0, stat.indexOf(" "))), ppid: Number(fields[1]), pgid: Number(fields[2]), session: Number(fields[3]), start: fields[19], ended: fields[0] === "X" || (fields[0] === "Z" && Number(fields[17]) <= 1) };
}

/** The processes in `ps` output of PS_COLUMNS (LC_ALL=C, TZ=UTC). It can't tell a session: null. */
export function fromPs(text) {
  return String(text ?? "")
    .split("\n")
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+\S+\s+(\S+)\s+(\d+)\s+([\d:]+)\s+(\d+)(?:\s+(.*))?$/.exec(line);
      if (match === null) return [];
      const began = Date.parse(`${match[5]} ${match[6]} ${match[8]} ${match[7]} UTC`);
      if (Number.isNaN(began)) return [];
      return [{ pid: Number(match[1]), ppid: Number(match[2]), pgid: Number(match[3]), session: null, start: new Date(began).toISOString(), ended: match[4].startsWith("Z"), command: (match[9] ?? "").trim() }];
    });
}

const hasProc = (procRoot) => fs.existsSync(`${procRoot}/self/stat`);
/** `ps`'s processes; null when `ps` can't be run. */
function ps(which, run) {
  const result = run("/bin/ps", ["-ww", ...which, ...PS_COLUMNS], { encoding: "utf8", timeout: 5000, maxBuffer: 64 * 1024 * 1024, env: { PATH: "/usr/bin:/bin", LC_ALL: "C", TZ: "UTC" } });
  return result.error ? null : fromPs(result.stdout);
}

/**
 * The process that has `pid` now: `{ pid, ppid, pgid, session, start, args | command }`, or null when
 * none has (one that ended and isn't collected yet is none).
 */
export function lookAt(pid, { run = spawnSync, procRoot = "/proc" } = {}) {
  if (!Number.isInteger(pid) || pid <= 1) return null;
  if (!hasProc(procRoot)) {
    const seen = ps(["-p", String(pid)], run)?.find((each) => each.pid === pid);
    return seen === undefined || seen.ended ? null : seen;
  }
  try {
    const seen = fromStat(fs.readFileSync(`${procRoot}/${pid}/stat`, "utf8"));
    if (seen.ended) return null;
    const boot = bootId(procRoot);
    const args = fs.readFileSync(`${procRoot}/${pid}/cmdline`, "utf8").split("\0").slice(0, -1);
    return { ...seen, start: boot === "" ? seen.start : `${seen.start}@${boot}`, args };
  } catch {
    return null;
  }
}

/**
 * Whether `pid` is one that has ended and whose parent hasn't collected it: only when it is seen to
 * be. lookAt's null can't tell it from a pid nobody has, or one that can't be read (false here).
 * In a container whose first process collects nobody, every process that ends stays like this.
 */
export function hasEnded(pid, { run = spawnSync, procRoot = "/proc" } = {}) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  if (!hasProc(procRoot)) return ps(["-p", String(pid)], run)?.find((each) => each.pid === pid)?.ended === true;
  try {
    return fromStat(fs.readFileSync(`${procRoot}/${pid}/stat`, "utf8")).ended;
  } catch {
    return false;
  }
}

/** When the process `pid` began, as a record keeps it, or null. */
export const startOf = (pid, options) => lookAt(pid, options)?.start ?? null;

let own;
/** When this process began, as startOf says it, also for the first process of a container (pid 1, which lookAt never gives); null when it can't be told. */
export function ownStart() {
  if (own === undefined) {
    try {
      const boot = bootId("/proc");
      own = hasProc("/proc") ? `${fromStat(fs.readFileSync("/proc/self/stat", "utf8")).start}${boot === "" ? "" : `@${boot}`}` : startOf(process.pid);
    } catch {
      own = null;
    }
  }
  return own;
}

/** Whether `seen` is the process a record names by `start` (without a boot id on either side, by the time alone). */
export function isRecorded(seen, start) {
  if (seen === null || typeof start !== "string" || start === "") return false;
  const [now, nowBoot] = seen.start.split("@");
  const [then, thenBoot] = start.split("@");
  return now === then && (nowBoot === undefined || thenBoot === undefined || nowBoot === thenBoot);
}

/**
 * Whether the command line of `seen` ends with exactly `args`, each an argument of its own (what runs
 * them, a Node or a shell, may come first). `ps` gives one string, so there it is the same words at its end.
 */
export function endsWithArgs(seen, args) {
  if (seen === null || args.length === 0) return false;
  if (seen.args === undefined) return ` ${seen.command}`.endsWith(` ${args.join(" ")}`);
  return seen.args.length >= args.length && args.every((arg, index) => seen.args[seen.args.length - args.length + index] === arg);
}

/** Every process there is; null when it can't be told. */
export function everyProcess({ run = spawnSync, procRoot = "/proc" } = {}) {
  if (!hasProc(procRoot)) {
    const all = ps(["-A"], run);
    return all === null || all.length === 0 ? null : all;
  }
  return fs
    .readdirSync(procRoot)
    .filter((name) => /^\d+$/.test(name))
    .flatMap((name) => {
      try {
        return [fromStat(fs.readFileSync(`${procRoot}/${name}/stat`, "utf8"))];
      } catch {
        return []; // gone
      }
    });
}

/** The processes in group `pgid` that still run (one that ended and isn't collected yet doesn't), as `lookAt` gives them; null when it can't be told. */
export function groupProcesses(pgid, options = {}) {
  const all = everyProcess(options);
  if (all === null) return null;
  return all
    .filter((each) => each.pgid === pgid && !each.ended)
    .map((each) => lookAt(each.pid, options))
    .filter((seen) => seen !== null && seen.pgid === pgid);
}

/**
 * Whether the process group `leader` is the one our supervisor (or sidecar) made for itself (it is
 * started `detached`: a session and a group of its own) and everyone in it was started by it: true,
 * false, or null when it can't be told. `ours`: a process known to be ours, which must be in it: a
 * group's number is not given out again while anyone is in it, so then it is still that group. Null:
 * none is known (settleGroup, whose leader was just seen to exit), and only who is in it is looked at.
 * Signalling the group is right only when this is true.
 *
 * Linux says who is in it exactly: a session is joined only by being started in it. macOS shows no
 * session, so there each one's parents lead to the leader or, once those are gone, to the system
 * (launchd, pid 1): anyone a shell or another program started there has that program as its parent.
 */
export function groupIsOurs(leader, ours, options = {}) {
  if (!Number.isInteger(leader) || leader <= 1) return false;
  const all = everyProcess(options);
  if (all === null) return null;
  const members = new Map(all.filter((each) => each.pgid === leader && !each.ended).map((each) => [each.pid, each]));
  if (members.size === 0 || (ours !== null && !isRecorded(members.get(ours.pid) ?? null, ours.start))) return false;
  const started = (each) => {
    if (each.session !== null) return each.session === leader;
    for (let at = each, steps = 0; steps < 100; steps += 1) {
      if (at.pid === leader || at.ppid === leader || at.ppid === 1) return true;
      at = members.get(at.ppid);
      if (at === undefined) return false;
    }
    return false;
  };
  return [...members.values()].every(started);
}

/**
 * Sends `signal` to `seen` (lookAt's) if that very process still has its pid, looked at right before:
 * to the whole group `leader` when it is in it and all of it is ours, else to it alone. Returns
 * "group", "process", or null when nothing was signalled.
 */
export function signalOurs(seen, signal, { leader = null, kill = process.kill, ...options } = {}) {
  const now = lookAt(seen.pid, options);
  if (!isRecorded(now, seen.start)) return null;
  const group = leader !== null && now.pgid === leader && groupIsOurs(leader, now, options) === true;
  try {
    kill(group ? -leader : now.pid, signal);
    return group ? "group" : "process";
  } catch {
    return null; // gone meanwhile
  }
}
