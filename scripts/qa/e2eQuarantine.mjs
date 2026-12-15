// Checks of the by-hand e2e suite that are not yet stable on a GitHub runner, each named with its
// cause and the PR or issue that will fix it (e2e-all.mjs). A quarantined script still runs, after
// the others, and its result is reported; a failure whose every FAIL line is one of its named checks
// reads "quarantined" and doesn't fail the run. Any other failure of that script, a crash or a
// timeout still fails it. An entry without a cause or a fix fails scripts/test/e2eQuarantine.test.mjs.
//
//   { script: "x-e2e.ts", check: "the start of the FAIL line's check name", cause: "…", fix: "#123" }

export const QUARANTINE = [];

/** What is wrong with the list (an empty array when nothing is). */
export function quarantineProblems(list, scripts) {
  const problems = [];
  for (const [index, entry] of list.entries()) {
    const at = `entry ${index + 1} (${entry?.script ?? "no script"})`;
    if (typeof entry?.script !== "string" || !scripts.includes(entry.script)) problems.push(`${at}: no such script`);
    if (typeof entry?.check !== "string" || entry.check.trim().length < 8) problems.push(`${at}: name the check (the start of its FAIL line)`);
    if (typeof entry?.cause !== "string" || entry.cause.trim().length < 20) problems.push(`${at}: say the cause (what was measured)`);
    if (typeof entry?.fix !== "string" || !/^#\d+$|^https:\/\/github\.com\/[^/]+\/[^/]+\/(issues|pull)\/\d+$/.test(entry.fix.trim())) problems.push(`${at}: name the PR or issue that will fix it (#123 or its URL)`);
  }
  return problems;
}

/** The FAIL lines' check names, out of a script's output ("FAIL name: detail", "FAIL name {json}"). */
const failedChecks = (fails) => fails.map((line) => line.trim().replace(/^\d+\.\s*/, "").replace(/^FAIL\s+/, ""));

/**
 * A finished script's row, quarantine applied: a fail whose FAIL lines are all named checks of
 * its entries becomes "quarantined" (with them in `why`); anything else is left as it was.
 */
export function applyQuarantine(row, fails, list = QUARANTINE) {
  const entries = list.filter((entry) => entry.script === row.script);
  if (row.status !== "fail" || entries.length === 0 || fails.length === 0) return row;
  const named = (check) => entries.find((entry) => check.startsWith(entry.check));
  const checks = failedChecks(fails);
  if (!checks.every((check) => named(check) !== undefined)) return row;
  const excused = [...new Set(checks.map((check) => named(check)))];
  return { ...row, status: "quarantined", why: `${excused.map((entry) => `${entry.check}: ${entry.cause} (${entry.fix})`).join(" ;; ")} ;; ${row.why ?? ""}` };
}
