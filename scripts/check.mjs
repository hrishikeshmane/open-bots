#!/usr/bin/env node
// `npm run check`: everything a builder must pass before handing work over.
//   1. vendor/t3code is clean, and the submodule, t3-pin.json and the cached server archive
//      agree (check-lockstep.mjs)
//   2. every package is mounted and installed (else typecheck/test would skip it silently)
//   3. the T3 import boundary: only packages/t3-adapter imports @t3tools/*; no user-facing
//      string names T3 (an internal abstraction) or says its "thread" (check-no-t3-copy.mjs);
//      every status word is in the troubleshooting table (check-status-words.mjs); nothing a
//      person reads says `npx openbots` (check-no-npx.mjs)
//   4. bot-ui copies are not hand-edited; no private word in a tracked file (scan-private.mjs:
//      the dev root's config/private-words.txt; CI skips it out loud, OPEN_BOTS_PRIVATE_SCAN=skip); the avatar's
//      generated animations and the phone's copy of its art are current (check-avatars.mjs)
//   5. typecheck and unit tests of every @open-bots/* package (incl. connectors-mcp's
//      `tsc` and `node --test`), the launcher's and the repo scripts' node tests
//   6. a notice when the installed Codex is not the one verify:codex-bots-offline passed on
// Add --build to also build bot-web, --smoke to run a fake turn against the
// isolated server (`npm run t3 -- start` first).
import * as path from "node:path";

import { fail, log, repoRoot, run } from "./lib/common.mjs";
import { unmountedPackages, vendorDirt } from "./overlay.mjs";

const args = new Set(process.argv.slice(2));
// Explicit file lists: no shell globs.
const SCRIPT_TESTS = ["scripts/test/check-t3-imports.test.mjs", "scripts/test/check-no-t3-copy.test.mjs", "scripts/test/homeCanary.test.mjs", "scripts/test/hostIsolation.test.mjs", "scripts/test/install-cli.test.mjs", "scripts/test/sandbox-tools.test.mjs", "scripts/test/codexRetry.test.mjs", "scripts/test/privateStack.test.mjs", "scripts/test/serverPort.test.mjs", "scripts/test/turnBudget.test.mjs", "scripts/test/check-secret-patterns.test.mjs", "scripts/test/check-status-words.test.mjs", "scripts/test/check-no-npx.test.mjs", "scripts/test/ci-permissions.test.mjs", "scripts/test/scan-private.test.mjs", "scripts/test/toolchain.test.mjs", "scripts/test/sync-ui.test.mjs", "scripts/test/browserRun.test.mjs", "scripts/test/nativeFinders.test.mjs", "scripts/test/webVersion.test.mjs", "scripts/test/overlay.test.mjs", "scripts/test/release.test.mjs", "scripts/test/qaScripts.test.mjs", "scripts/test/install-sh-terminal.test.mjs"];
const node = (script, ...rest) => {
  if (script === "--test-launcher") {
    return run(process.execPath, ["--import", "./test/standInPath.mjs", "--test", "test/*.test.mjs"], { gentle: true, cwd: path.join(repoRoot, "apps", "openbots") });
  }
  if (script === "--test-scripts") {
    // The launcher's stand-ins too (a scratch HOME, no host tools, the live ports refused): standInPath.mjs.
    return run(process.execPath, ["--import", "./apps/openbots/test/standInPath.mjs", "--test", ...SCRIPT_TESTS.map((file) => path.join(repoRoot, file))], { gentle: true, cwd: repoRoot });
  }
  return run(process.execPath, [path.join(repoRoot, "scripts", script), ...rest], { gentle: true });
};

const dirt = vendorDirt();
if (dirt.length > 0) fail(`vendor/t3code has local changes (never edit it):\n${dirt.join("\n")}`);
const unmounted = unmountedPackages();
if (unmounted.length > 0) fail(`not mounted/installed in T3's workspace: ${unmounted.join(", ")}; run \`npm run setup\``);
for (const [label, script, ...rest] of [
  ["lockstep", "check-lockstep.mjs"],
  ["T3 import boundary", "check-t3-imports.mjs"],
  ["no user-facing T3, thread or a Bot's run", "check-no-t3-copy.mjs"],
  ["status words", "check-status-words.mjs"],
  ["no npx openbots", "check-no-npx.mjs"],
  ["bot-ui copies", "sync-ui.mjs", "check"],
  ["avatar animations and the phone's avatar art", "check-avatars.mjs"],
  ["private-word scan", "scan-private.mjs"],
  ["typecheck", "ws.mjs", "typecheck"],
  ["test", "ws.mjs", "test"],
  ["launcher tests", "--test-launcher"],
  ["script tests", "--test-scripts"],
  ...(args.has("--build") ? [["build", "ws.mjs", "build"]] : []),
  ...(args.has("--smoke") ? [["fake turn smoke", "smoke-fake.mjs"]] : []),
]) {
  const code = await node(script, ...rest);
  if (code !== 0) fail(`${label} failed`);
  log(`${label}: ok`);
}
// A notice, never a failure: Codex can update on its own, and until the offline suite
// passes on the new binary Codex Bots offer Allow once only (Fable round 2, change 2).
await node("check-codex-pin.mjs");
log("all checks passed");
