#!/usr/bin/env node
// Fails unless the three records of "which T3 we build against" agree:
//   1. the commit the superproject records for vendor/t3code (what bot-web compiles against),
//   2. t3-pin.json (tag + commit),
//   3. the exact `t3` npm dependency of apps/openbots (the server we run), and what is installed.
// `npm run t3:bump` updates all of them together.
import * as fs from "node:fs";
import * as path from "node:path";

import { checkedOutT3Commit, fail, log, readJson, readPin, recordedT3Commit, repoRoot } from "./lib/common.mjs";
import { launcherInstallState } from "./lib/launcher.mjs";

const problems = [];
const pin = readPin();
if (!pin) fail("t3-pin.json is missing");
const recorded = recordedT3Commit();
if (recorded !== pin.commit) {
  problems.push(`vendor/t3code is recorded at ${recorded}, but t3-pin.json says ${pin.commit} (${pin.tag})`);
}
const checkedOut = checkedOutT3Commit();
if (checkedOut !== null && checkedOut !== recorded) {
  problems.push(`vendor/t3code is checked out at ${checkedOut}, not the recorded ${recorded}; run \`npm run setup\``);
}
const expected = pin.tag.replace(/^v/, "");
const launcher = readJson(path.join(repoRoot, "apps", "openbots", "package.json"));
const declared = launcher.dependencies?.t3;
if (declared !== expected) {
  problems.push(`apps/openbots pins the server package at ${declared}, expected exactly ${expected}`);
}
// When the launcher is installed at all, t3 and its platform package must both be the pin.
if (fs.existsSync(path.join(repoRoot, "apps", "openbots", "node_modules"))) {
  const state = launcherInstallState();
  if (!state.ok) problems.push(`apps/openbots install: ${state.reason}; run \`npm run setup\``);
}
if (problems.length > 0) fail(`The server's versions are out of lockstep:\n- ${problems.join("\n- ")}`);
log(`lockstep ok: vendor/t3code, t3-pin.json and the launcher's server package are all ${pin.tag} (${pin.commit.slice(0, 10)})`);
