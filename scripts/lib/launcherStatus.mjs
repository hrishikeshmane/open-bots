// `openbots status --json` for a QA script that starts the stack when it is stopped. The command
// exits 1 while the stack is not running (so a shell can test the code alone) and still prints the
// whole status, so a script that read it with execFileSync threw before it could start anything.

/**
 * The status `status --json` printed, running or not. Any other failure (another exit code, no
 * JSON) is the launcher's own error and is thrown with what it said.
 *
 * @param {(args: ReadonlyArray<string>) => string} exec runs the launcher with these arguments and returns its stdout; throws as execFileSync does (`status`, `stdout`, `stderr` on the error)
 */
export function launcherStatus(exec) {
  let stdout;
  try {
    stdout = exec(["status", "--json"]);
  } catch (error) {
    if (error?.status !== 1 || typeof error.stdout !== "string" || error.stdout.trim() === "") throw error;
    stdout = error.stdout;
  }
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error(`\`openbots status --json\` printed no status: ${String(stdout).slice(0, 300)}`);
  }
}
