#!/usr/bin/env node
// `npm run check`: everything a builder must pass before handing work over.
//   1. vendor/t3code is clean, and the submodule, t3-pin.json and the cached server archive
//      agree (check-lockstep.mjs)
//   2. every package is mounted and installed (else typecheck/test would skip it silently)
//   3. the T3 import boundary: only packages/t3-adapter imports @t3tools/*; no user-facing
//      string names T3 (an internal abstraction) or says its "thread" (check-no-t3-copy.mjs);
//      every status word is in the troubleshooting table (check-status-words.mjs); nothing a
//      person reads says `npx openbots` (check-no-npx.mjs); the layer rules, what each package
//      and app may import (check-layers.mjs, docs/dev/architecture.md)
//   4. bot-ui copies are not hand-edited; no private word in a tracked file, and only GitHub noreply
//      addresses on the commits github/main doesn't have (scan-private.mjs: the dev root's
//      config/private-words.txt; CI skips the terms out loud, OPEN_BOTS_PRIVATE_SCAN=skip); the avatar's
//      generated animations and the phone's copy of its art are current (check-avatars.mjs)
//   5. typecheck and unit tests of every @open-bots/* package (incl. connectors-mcp's
//      `tsc` and `node --test`), the typecheck of scripts/ (check-scripts-types.mjs), the
//      launcher's, the desktop app's and the repo scripts' node tests
//   6. a notice when the installed Codex is not the one verify:codex-bots-offline passed on
// Add --build to also build bot-web, --smoke to run a fake turn against the
// isolated server (`npm run t3 -- start` first).
import * as fs from "node:fs";
import * as path from "node:path";

import { fail, log, repoRoot, run } from "./lib/common.mjs";
import { unmountedPackages, vendorDirt } from "./overlay.mjs";
import { outsideTestArgs } from "./lib/wsArgs.mjs";

const args = new Set(process.argv.slice(2));
// Every scripts/test/*.test.mjs, listed here rather than by a shell glob, so a new test runs
// without anyone adding it to a list (one test file sat outside the old hand-kept list for a day).
const SCRIPT_TESTS = fs
  .readdirSync(path.join(repoRoot, "scripts", "test"))
  .filter((name) => name.endsWith(".test.mjs"))
  .sort()
  .map((name) => path.join("scripts", "test", name));
const node = (script, ...rest) => {
  if (script === "--test-launcher" || script === "--test-desktop") {
    // The same arguments `node scripts/ws.mjs test openbots` (or @open-bots/desktop) runs. The
    // desktop app's own tests need nothing installed (electron is only for its build).
    const dir = script === "--test-launcher" ? "apps/openbots" : "apps/desktop";
    const tests = fs.readdirSync(path.join(repoRoot, dir, "test")).filter((name) => name.endsWith(".test.mjs")).sort();
    return run(process.execPath, outsideTestArgs(dir, [], tests), { gentle: true, cwd: path.join(repoRoot, dir) });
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
  ["layer rules", "check-layers.mjs"],
  ["no user-facing T3, thread or a Bot's run", "check-no-t3-copy.mjs"],
  ["status words", "check-status-words.mjs"],
  ["no npx openbots", "check-no-npx.mjs"],
  ["environment variables documented", "check-env-docs.mjs"],
  ["bot-ui copies", "sync-ui.mjs", "check"],
  ["avatar animations and the phone's avatar art", "check-avatars.mjs"],
  ["private-word scan", "scan-private.mjs"],
  ["typecheck", "ws.mjs", "typecheck"],
  ["typecheck of scripts/", "check-scripts-types.mjs"],
  ["test", "ws.mjs", "test"],
  ["launcher tests", "--test-launcher"],
  ["desktop app tests", "--test-desktop"],
  ["script tests", "--test-scripts"],
  ["going back a version, on the pinned server's own database", "check-chats-copy.mjs"],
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
