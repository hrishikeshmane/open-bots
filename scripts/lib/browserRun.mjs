// One scripts/qa/browser.mjs run from an e2e, as a child the e2e awaits. Never execFileSync: an
// e2e whose stub model (codexOffline.mjs startResponsesStub) answers from its own process would
// hold every model request while the browser runs, so a tab could never see a reply live.
import { spawn } from "node:child_process";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const BROWSER = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "qa", "browser.mjs");

/**
 * Runs `browser.mjs` with `args` (`--steps`, `--url`, `--timeout`…) and resolves its report
 * (`{ evals, pageErrors, error? }`); output that isn't a report reads as `error`. `script`: the
 * browser runner (a test's stand-in).
 */
export function runBrowser(args, { script = BROWSER } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { stdio: ["ignore", "pipe", "inherit"] });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("error", (error) => resolve({ evals: [], pageErrors: [], error: String(error) }));
    child.on("close", () => {
      try {
        resolve(JSON.parse(stdout));
      } catch {
        resolve({ evals: [], pageErrors: [], error: `unreadable browser report: ${stdout.slice(0, 400)}` });
      }
    });
  });
}
