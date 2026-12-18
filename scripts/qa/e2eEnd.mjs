// How a run of the end-to-end suite (e2e-all.mjs) ends: its results in, the lines it prints last and
// its exit code out. Pure, so a script test holds the rule (scripts/test/e2eEnd.test.mjs): a run
// fails when a script failed or timed out, when a script left scratch in its temp folder after it
// exited and its stack was stopped (even though all its checks passed), and when a script never ran
// because its lanes were retired (`laneRetired`: a run of nothing is never a pass).
import { suiteLeftLine } from "./removeState.mjs";

/**
 * `results`: e2e-all's rows ({ script, status, scratchLeft? }); `out`: the run's folder (the re-run
 * line names it). Returns { code, lines }: 1 when anything failed, timed out, was left, or was not
 * run because its lanes were retired, else 0.
 */
export function suiteEnd(results, { out }) {
  const count = (status) => results.filter((row) => row.status === status).length;
  const leftBy = results.filter((row) => row.scratchLeft);
  const failed = count("fail") + count("timeout");
  const lines = [JSON.stringify({ pass: count("pass"), fail: count("fail"), timeout: count("timeout"), skip: count("skip"), notRun: count("not run"), quarantined: count("quarantined"), scratchLeft: leftBy.length })];
  // A leftover fails the run, never the script's own result: its checks passed, what it left is said by name.
  if (leftBy.length > 0) lines.push(`scratch left by ${leftBy.length} ${leftBy.length === 1 ? "script" : "scripts"} (their temp folders after they exited and their stacks were stopped):`, ...leftBy.map((row) => suiteLeftLine(row.script, row.scratchLeft)));
  if (count("quarantined") > 0) lines.push(`quarantined (failed only on named checks, e2eQuarantine.mjs): ${results.filter((row) => row.status === "quarantined").map((row) => row.script).join(", ")}`);
  if (failed > 0) lines.push(`re-run the failures: node scripts/qa/e2e-all.mjs --out <new dir> --rerun ${out} <the same lanes>`);
  // A script its retired lanes never ran could have run: the run proved nothing about it.
  const unrun = results.filter((row) => row.laneRetired === true);
  if (unrun.length > 0) lines.push(`not run because their lanes were retired (the run fails: re-run them on free ports): ${unrun.map((row) => row.script).join(", ")}`);
  return { code: failed + leftBy.length + unrun.length > 0 ? 1 : 0, lines };
}
