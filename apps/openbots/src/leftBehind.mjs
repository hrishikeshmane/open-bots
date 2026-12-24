// What a stop could not end, kept by pid and start in `<run>/left.json` until it is gone: whoever led
// it has exited and taken its own record along, and the next command must still find it. The run
// folders of the supervisor and of the Executor's sidecar each have their own.
import * as fs from "node:fs";
import * as path from "node:path";

import { groupIsOurs, groupProcesses, isRecorded, lookAt, signalOurs } from "./ownProcess.mjs";
import { writeWhole } from "./pidFile.mjs";
import { settleGroup } from "./processGroup.mjs";

const fileOf = (runDir) => path.join(runDir, "left.json");
const nap = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Those of the recorded processes that still run, each that very process (ownProcess.mjs). */
export function stillLeft(runDir) {
  let recorded = null;
  try {
    recorded = JSON.parse(fs.readFileSync(fileOf(runDir), "utf8"));
  } catch {
    // none
  }
  if (!Array.isArray(recorded)) return [];
  return recorded.map((each) => [lookAt(each?.pid), each?.start]).filter(([seen, start]) => isRecorded(seen, start)).map(([seen]) => seen);
}

/** Records `processes` (lookAt's) as left, or that none is. */
export function noteLeft(runDir, processes) {
  if (processes.length === 0) fs.rmSync(fileOf(runDir), { force: true });
  else writeWhole(fileOf(runDir), `${JSON.stringify(processes.map(({ pid, start }) => ({ pid, start })))}\n`);
}

/**
 * After the leader of group `pgid` was seen to exit: waits for the rest of its group and ends it
 * (processGroup.mjs settleGroup). Resolves the pids that still run, recorded in `runDir` beside what
 * an earlier stop left there: [] when none does (one that ended and isn't collected yet is none),
 * null when this computer can't tell.
 */
export async function settleAndNote(runDir, pgid, options) {
  const left = await settleGroup(pgid, options);
  const members = left !== null && left.length === 0 ? [] : groupProcesses(pgid);
  if (members === null) return null;
  const earlier = stillLeft(runDir).filter((each) => !members.some((member) => member.pid === each.pid));
  const processes = [...earlier, ...members];
  // Recorded to be ended later only where the group is known to be ours; else only named.
  noteLeft(runDir, members.length === 0 || groupIsOurs(pgid, null) === true ? processes : earlier);
  return processes.map(({ pid }) => pid);
}

/** Ends what an earlier stop left, each alone and only while it is that process. Resolves the pids that still run. */
export async function endLeft(runDir, { waitMs = 10_000 } = {}) {
  for (const name of ["SIGTERM", "SIGKILL"]) {
    for (const each of stillLeft(runDir)) signalOurs(each, name);
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline && stillLeft(runDir).length > 0) await nap(100);
  }
  const left = stillLeft(runDir);
  noteLeft(runDir, left);
  return left.map(({ pid }) => pid);
}
