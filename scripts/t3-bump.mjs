#!/usr/bin/env node
// Moves the T3 pin forward and re-runs every check.
//
//   npm run t3:bump                      newest v*-nightly.* tag
//   npm run t3:bump -- v0.0.46-nightly.20261013.3080
//   npm run t3:bump -- --dry-run         print the target and stop
//   npm run t3:bump -- --main            T3 main HEAD, compile-only (nightly CI canary;
//                                        no npm release exists, so the launcher is untouched)
//
// Updates together: vendor/t3code (submodule checkout) and t3-pin.json, and drops
// the npm `t3` dependency of apps/openbots (T3 .3203 on publishes no platform
// package: the server is the release archive). t3-pin.json's `server` block pins the
// release's archives (docs/hld/t3-runtime-fetch.md): SHA256SUMS is downloaded once,
// its own sha256 and every platform's line recorded (a platform missing from it
// fails the bump), then this host's archive is downloaded into the shared cache
// and checked against the pin just written. Then: overlay install, lockstep,
// typecheck, test, build, and the bot-ui copy report. apps/bot-mobile's package.json follows the
// versions T3's mobile app pins at the new commit (scripts/lib/mobileDeps.mjs), before the install.
// It never commits; it prints the commit command when everything passes.
import * as fs from "node:fs";
import * as path from "node:path";

import { capture, fail, log, readJson, repoRoot, requireSubmodule, run, t3Root } from "./lib/common.mjs";
import { followMobileVersions } from "./lib/mobileDeps.mjs";
import { recordPins } from "./lib/phoneParsers.mjs";
import { install, restoreVendorLockfile } from "./overlay.mjs";

const args = process.argv.slice(2);
const mainMode = args.includes("--main");
const explicitTag = args.find((arg) => !arg.startsWith("--")) ?? null;
requireSubmodule();

function nightlyKey(tag) {
  const match = /^v(\d+)\.(\d+)\.(\d+)-nightly\.(\d{8})\.(\d+)$/.exec(tag);
  return match ? match.slice(1).map(Number) : null;
}

function newestNightlyTag() {
  const out = capture("git", ["ls-remote", "--tags", "--refs", "origin", "v*-nightly.*"], { cwd: t3Root });
  const tags = out
    .split("\n")
    .map((line) => line.split("\trefs/tags/")[1])
    .filter((tag) => tag && nightlyKey(tag));
  tags.sort((a, b) => {
    const [ka, kb] = [nightlyKey(a), nightlyKey(b)];
    for (let i = 0; i < ka.length; i += 1) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return 0;
  });
  if (tags.length === 0) fail("no nightly tags found on origin");
  return tags.at(-1);
}

async function step(label, command, commandArgs, options = {}) {
  log(`${label} …`);
  const code = await run(command, commandArgs, { gentle: true, ...options });
  if (code !== 0) {
    fail(
      `${label} failed (exit ${code}). Nothing was committed. To return to the previous pin: ` +
        "`git restore --staged vendor/t3code && git restore t3-pin.json apps/openbots/package.json && npm run setup` " +
        "(setup checks vendor/t3code out at the commit the index records).",
    );
  }
}

restoreVendorLockfile();
let tag = null;
let commit;
if (mainMode) {
  log("fetching T3 main (shallow) …");
  capture("git", ["fetch", "--depth", "1", "origin", "main"], { cwd: t3Root });
  commit = capture("git", ["rev-parse", "FETCH_HEAD"], { cwd: t3Root });
} else {
  tag = explicitTag ?? newestNightlyTag();
  log(`target tag ${tag}`);
  if (args.includes("--dry-run")) process.exit(0);
  capture("git", ["fetch", "--depth", "1", "origin", "tag", tag], { cwd: t3Root });
  commit = capture("git", ["rev-parse", `${tag}^{commit}`], { cwd: t3Root });
}
capture("git", ["checkout", "--detach", commit], { cwd: t3Root });
// Stage the gitlink: lockstep and setup read the index, so the new pin is the recorded one.
if (!mainMode) capture("git", ["add", "vendor/t3code"], { cwd: repoRoot });
log(`vendor/t3code now at ${commit.slice(0, 10)}${tag ? ` (${tag})` : " (main)"}`);

// T3 renames its patched react-native tarballs when it re-patches them, and pnpm resolves every
// workspace manifest: bot-mobile must name the new commit's files, or no install here succeeds.
{
  const manifestPath = path.join(repoRoot, "apps", "bot-mobile", "package.json");
  const { text, changes } = followMobileVersions(fs.readFileSync(manifestPath, "utf8"), readJson(path.join(t3Root, "apps", "mobile", "package.json")));
  if (changes.length > 0) {
    fs.writeFileSync(manifestPath, text);
    log(`apps/bot-mobile follows T3's mobile versions: ${changes.map(({ name, to }) => `${name} ${to.replace(/^file:.*\//, "")}`).join(", ")}`);
  }
}
// The code parsers that commit's markdown library builds from: a digest for each file it names.
if (!mainMode) await recordPins();

if (!mainMode) {
  const { cachedArchive, checkArchiveFile, downloadArchive, fetchSums, platformKey, privateServerCache, serverArchivePin, serverBlockFromSums } = await import("../apps/openbots/src/serverFetch.mjs");
  let server;
  try {
    log(`pinning the ${tag} release archives (its SHA256SUMS) …`);
    server = serverBlockFromSums(tag, await fetchSums(tag));
    const host = serverArchivePin({ tag, server });
    privateServerCache();
    const cached = cachedArchive(host);
    if (fs.existsSync(cached)) checkArchiveFile(cached, host);
    else await downloadArchive(host, cached, { log });
    server.archives[platformKey()].size = fs.statSync(cached).size;
    log(`pinned ${Object.keys(server.archives).join(", ")}; this host's ${host.name}: ${fs.statSync(cached).size} bytes in ${cached}`);
  } catch (error) {
    fail(`${error.message}. Nothing was committed; \`git restore --staged vendor/t3code && git restore t3-pin.json && npm run setup\` returns to the previous pin.`);
  }
  const pin = { tag, commit, pinnedAt: new Date().toISOString().slice(0, 10), server };
  fs.writeFileSync(path.join(repoRoot, "t3-pin.json"), `${JSON.stringify(pin, null, 2)}\n`);
  // The bytes the battery runs are the pin's: checked against the file just written.
  const written = serverArchivePin(readJson(path.join(repoRoot, "t3-pin.json")));
  checkArchiveFile(cachedArchive(written), written);
}

if (!mainMode) {
  // The server is the archive now: the launcher depends on nothing from npm.
  const launcherDir = path.join(repoRoot, "apps", "openbots");
  const manifestPath = path.join(launcherDir, "package.json");
  const manifest = readJson(manifestPath);
  if (manifest.dependencies?.t3 !== undefined) {
    delete manifest.dependencies.t3;
    if (Object.keys(manifest.dependencies).length === 0) delete manifest.dependencies;
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    log("dropped the launcher's npm `t3` dependency (the server is the pinned release archive)"); // t3-copy-ok: the bump's log, for a contributor
  }
  // The new pin's runtime for the dev stack, from the archive just cached (npm run setup does the
  // same): its --version trial runs these bytes before the battery does.
  const { resolveLayout } = await import("../apps/openbots/src/paths.mjs");
  const { installServerRuntime } = await import("../apps/openbots/src/runtime.mjs");
  try {
    const server = await installServerRuntime(resolveLayout({ dev: true }), { log });
    log(`the pinned server runs: ${server.dir}`);
  } catch (error) {
    fail(`the pinned server does not install here: ${error.message}. Nothing was committed.`);
  }
}

await install();
if (!mainMode) await step("lockstep", process.execPath, [path.join(repoRoot, "scripts", "check-lockstep.mjs")]);
await step("typecheck", process.execPath, [path.join(repoRoot, "scripts", "ws.mjs"), "typecheck"]);
await step("test", process.execPath, [path.join(repoRoot, "scripts", "ws.mjs"), "test"]);
// The launcher's suite: t3Tools.test.mjs fails here when the new T3 defines a tool nobody classified.
// computer-mcp.test.mjs hangs on macOS hosts (CI runs it on Linux).
{
  const launcherDir = path.join(repoRoot, "apps", "openbots");
  const launcherTests = fs
    .readdirSync(path.join(launcherDir, "test"))
    .filter((name) => name.endsWith(".test.mjs") && !(process.platform === "darwin" && name === "computer-mcp.test.mjs"))
    .map((name) => path.join("test", name));
  await step("launcher tests", process.execPath, ["--import", "./test/standInPath.mjs", "--test", ...launcherTests], { cwd: launcherDir });
}
// A restore writes the server's own tables by name (check-chats-copy.mjs). T3's main has no archive to ask.
if (!mainMode) await step("going back a version, on the new server's database", process.execPath, [path.join(repoRoot, "scripts", "check-chats-copy.mjs")]);
await step("build", process.execPath, [path.join(repoRoot, "scripts", "ws.mjs"), "build"]);
// Codex Bots against the new T3's parameters and the installed Codex (no model: loopback stubs in a
// netns). Exit 2 = no native Codex here: skipped, said so. A pass re-stamps the binary (codexVerify.mjs).
{
  log("Codex Bots offline suite …");
  const code = await run(process.execPath, [path.join(repoRoot, "scripts", "verify-codex-bots-offline.mjs")], { gentle: true });
  if (code === 2) log("Codex Bots offline suite skipped: no native Codex on this host");
  else if (code !== 0) fail("verify:codex-bots-offline failed: Codex Bots must not ship on this bump until it passes (nothing was committed)");
}
log("bot-ui copies vs upstream (review these):");
await run(process.execPath, [path.join(repoRoot, "scripts", "sync-ui.mjs"), "check"]);

if (mainMode) {
  log("T3 main compiles with our code. This is a canary only; `git restore apps/bot-mobile/package.json && npm run setup` restores the pin.");
} else {
  log(`all checks passed for ${tag}. Next:`);
  log("  npm run sync-ui -- update        # refresh bot-ui copies if any changed, then re-run checks");
  log("  npm run t3 -- restart            # run the new server; smoke: npm run smoke:fake");
  log("  Codex Bots through the new T3 (stub model, private ports; bot-web's build is fresh):");
  log("    OPEN_BOTS_WEB_PORT=5241 npm run preview:web &   # then, against it:");
  log("    node scripts/qa/codex-bots-stub-e2e.ts --web-port 5241   # the approval gate");
  log("    node scripts/qa/codex-honesty-e2e.ts --web-port 5241     # tokens in the pane, the model card");
  log(`  git add vendor/t3code t3-pin.json apps/openbots/package.json apps/bot-mobile/package.json packages/bot-ui`);
  log(`  git commit -m "chore(t3): bump to ${tag}"`);
}
