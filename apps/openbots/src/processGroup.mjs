// What is left of a process group once its leader exited. The supervisor leads its own group, and
// everything it starts stays in it unless started detached: a run of the server's CLI it began as it
// stopped (the notifier revoking its session) outlives it by about a second and writes the server's
// database meanwhile. `openbots stop` waits for the group, not only for the supervisor's pid.
import { spawnSync } from "node:child_process";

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

/** The pids in group `pgid`, from `ps` (Linux and macOS print the same columns): [] when it can't tell. */
export function groupMembers(pgid, run = spawnSync) {
  const result = run("/bin/ps", ["-ax", "-o", "pid=,pgid="], { encoding: "utf8", timeout: 5000, env: { PATH: "/usr/bin:/bin" } });
  if (result.error || result.status !== 0) return [];
  return String(result.stdout ?? "")
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter(([pid, group]) => Number.isInteger(pid) && group === pgid)
    .map(([pid]) => pid);
}

/**
 * Waits until group `pgid` is empty (its leader has exited), up to `settleMs`; then signals what is
 * left, SIGTERM and then SIGKILL, as a stop that outlasts its wait does. Resolves to the pids still
 * there after all of it ([] when the group is gone), so the caller can say what it left.
 */
export async function settleGroup(pgid, { settleMs = GROUP_SETTLE_MS, termMs = TERM_GRACE_MS, killMs = KILL_GRACE_MS, kill = process.kill, members = groupMembers, sleep = nap, step = 100 } = {}) {
  const until = async (ms) => {
    for (let waited = 0; waited < ms; waited += step) {
      if (!groupAlive(pgid, kill)) return true;
      await sleep(step);
    }
    return !groupAlive(pgid, kill);
  };
  if (await until(settleMs)) return [];
  for (const [signal, grace] of [["SIGTERM", termMs], ["SIGKILL", killMs]]) {
    try {
      kill(-pgid, signal);
    } catch (error) {
      // EPERM: what is there now is someone else's, never signalled again.
      return error?.code === "EPERM" ? members(pgid) : [];
    }
    if (await until(grace)) return [];
  }
  return members(pgid);
}

/** What `stop` says about pids that are still there after settleGroup: plain, with the command that stops them. */
export function leftWords(pids) {
  const one = pids.length === 1;
  return `${one ? "One of its processes" : `${pids.length} of its processes`} did not stop (pid ${pids.join(", ")}): \`kill ${pids.join(" ")}\` stops ${one ? "it" : "them"}.`;
}
