#!/usr/bin/env node
// Fails unless the three records of "which T3 we build against" agree:
//   1. the commit the superproject records for vendor/t3code (what bot-web compiles against),
//   2. t3-pin.json (tag + commit),
//   3. the server we run: t3-pin.json's release archive for this host, in the download cache
//      (`npm run setup` puts it there), with no npm `t3` dependency left in apps/openbots.
// `npm run t3:bump` updates all of them together.
import * as fs from "node:fs";
import * as path from "node:path";

import { checkedOutT3Commit, fail, log, readJson, readPin, recordedT3Commit, repoRoot } from "./lib/common.mjs";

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
const launcher = readJson(path.join(repoRoot, "apps", "openbots", "package.json"));
const { cachedArchive, checkArchiveFile, serverArchivePin } = await import("../apps/openbots/src/serverFetch.mjs");
if (launcher.dependencies?.t3 !== undefined) problems.push(`apps/openbots still depends on the npm server package (${launcher.dependencies.t3}); t3-pin.json pins the release archive, so drop it`);
try {
  const archive = serverArchivePin(pin);
  if (archive === null) problems.push(`t3-pin.json (${pin.tag}) has no server block: \`npm run t3:bump\` writes it`);
  else checkArchiveFile(cachedArchive(archive), archive);
} catch (error) {
  problems.push(`the pinned server archive: ${error.message}; run \`npm run setup\``);
}
if (problems.length > 0) fail(`The server's versions are out of lockstep:\n- ${problems.join("\n- ")}`);
log(`lockstep ok: vendor/t3code, t3-pin.json and the cached server archive are all ${pin.tag} (${pin.commit.slice(0, 10)})`);
