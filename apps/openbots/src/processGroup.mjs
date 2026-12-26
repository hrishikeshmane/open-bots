// What is left of a process group once its leader exited. The supervisor leads its own group, and
// everything it starts stays in it unless started detached: a run of the server's CLI it began as it
// stopped (the notifier revoking its session) outlives it by about a second and writes the server's
// database meanwhile. `openbots stop` waits for the group, not only for the supervisor's pid.
import { spawnSync } from "node:child_process";

import { groupIsOurs, groupProcesses, hasEnded } from "./ownProcess.mjs";

/** How long `stop` waits for the group after its leader exited, before it signals what is left. */
export const GROUP_SETTLE_MS = 10_000;
/** After SIGTERM, how long before SIGKILL; after SIGKILL, how long before it says what is left. */
const TERM_GRACE_MS = 2_000;
const KILL_GRACE_MS = 1_000;

const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Whether any process is in group `pgid` (an EPERM answer is a process there, someone else's). */
export function groupAlive(pgid, kill = process.kill) {
  if (!Number.isInteger(pgid) || pgid <= 1) return false;
  try {
    kill(-pgid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/** Whether a process with pid `pid` lives (an EPERM answer is a process there, someone else's). One that has ended and isn't collected yet answers too, and doesn't. */
function alive(pid, kill) {
  try {
    kill(pid, 0);
    return !hasEnded(pid);
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/** The pids in group `pgid`, from `ps` (Linux and macOS print the same columns); null when `ps` can't tell. */
export function groupMembers(pgid, run = spawnSync) {
  const result = run("/bin/ps", ["-ax", "-o", "pid=,pgid="], { encoding: "utf8", timeout: 5000, env: { PATH: "/usr/bin:/bin" } });
  if (result.error || result.status !== 0) return null;
  return String(result.stdout ?? "")
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(([pid, group]) => Number.isInteger(pid) && group === pgid)
    .map(([pid]) => pid);
}

/**
 * Waits until group `pgid` is empty, up to `settleMs`; then signals what is left, SIGTERM and then
 * SIGKILL, as a stop that outlasts its wait does. Called only once the group's leader (the
 * supervisor, whose pid is the group id) has been seen to exit. Resolves to what is still there:
 * [] (nothing of ours), the pids, or null (something is, and `ps` could not say which).
 *
 * It never signals a group that is not ours, and the check is exact: while any process of our group
 * lives, the system never hands its id out again as a pid (Linux and macOS both keep a pid in use as
 * long as a group carries it), and our leader has exited, so a live process whose pid IS the group
 * id means our group emptied and that id now belongs to a new process, which may lead a group of its
 * own (someone's editor, a build) under the same number. So before every look that could lead to a
 * signal, and again right before each signal: a live process with pid `pgid` means nothing of ours is
 * left, and nothing is signalled. Nor when anyone in the group was not started by our leader (`mine`,
 * ownProcess.mjs groupIsOurs): the group emptied, and another took its number and lost its leader too.
 * Where that can't be told, nothing is signalled and what is there is named.
 * A leader that ended and that nobody collected (a container whose first process collects none)
 * isn't live: its pid is still its own, so its group is still ours, and is waited for and ended.
 * `onSignal(name)` is told each signal it sent (stop's timings).
 */
export async function settleGroup(pgid, { settleMs = GROUP_SETTLE_MS, termMs = TERM_GRACE_MS, killMs = KILL_GRACE_MS, kill = process.kill, members = groupMembers, mine = (id) => groupIsOurs(id, null), sleep = nap, step = 100, onSignal = () => {} } = {}) {
  if (!Number.isInteger(pgid) || pgid <= 1) return [];
  // "gone": no process of ours is in the group (it emptied, or its id is someone else's now).
  // A leader that isn't collected answers for its group by itself: then only who still runs in it counts.
  const gone = () => alive(pgid, kill) || !groupAlive(pgid, kill) || (hasEnded(pgid) && groupProcesses(pgid)?.length === 0);
  const until = async (ms) => {
    for (let waited = 0; waited < ms; waited += step) {
      if (gone()) return true;
      await sleep(step);
    }
    return gone();
  };
  if (await until(settleMs)) return [];
  for (const [signal, grace] of [["SIGTERM", termMs], ["SIGKILL", killMs]]) {
    if (gone()) return [];
    const ours = mine(pgid);
    if (ours !== true) return ours === null ? members(pgid) : [];
    try {
      kill(-pgid, signal);
    } catch (error) {
      // EPERM: what is there now is someone else's, never signalled again.
      return error?.code === "EPERM" ? members(pgid) : [];
    }
    onSignal(signal);
    if (await until(grace)) return [];
  }
  return members(pgid);
}

/**
 * What `stop` says about what settleGroup left: the pids with the command that stops them, or, when
 * `ps` could not say which (null), that some may still run and how to find them.
 */
export function leftWords(pids, pgid) {
  if (pids === null) return `Some of its processes may still be running, and this computer would not list them: \`ps -ax -o pid,pgid,command\` shows them as group ${pgid}.`;
  const one = pids.length === 1;
  return `${one ? "One of its processes" : `${pids.length} of its processes`} did not stop (pid ${pids.join(", ")}): \`kill ${pids.join(" ")}\` stops ${one ? "it" : "them"}.`;
}
