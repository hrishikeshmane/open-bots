#!/usr/bin/env node
// Moves the Executor pin forward and re-runs the checks that read it.
//
//   npm run executor:bump                       newest executor@* release
//   npm run executor:bump -- 2.0.0-beta.51      that release
//   npm run executor:bump -- --dry-run          print the target and stop
//
// Updates together: executor-pin.json (the release's SHA256SUMS, its own sha256, every
// platform's sha256 and size), EXECUTOR_VERSION in apps/openbots/src/control/executor.mjs, and
// APPS_FRAMEWORK in customApps.mjs (the app framework the downloaded runtime carries: an app that
// asks for another version is built from npm, not from Executor's own copy).
// Then this host's archive is downloaded into the shared cache, checked against the pin just
// written and tried (`executor --version`) in a scratch state dir. Then typecheck, the package
// tests and the launcher tests. It never commits; it prints the commit command when all pass.
// What it can't check: Executor's HTTP API itself (routes, shapes). Read the release notes, then
// run `node scripts/qa/custom-api-real.ts` and a real Connect (docs/dev/connectors.md) before
// shipping a bump. A bump goes forward only: a newer Executor migrates its data on its first start,
// and the older one refuses data it doesn't know.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { fail, log, repoRoot, run } from "./lib/common.mjs";

const args = process.argv.slice(2);
const explicit = args.find((arg) => !arg.startsWith("--")) ?? null;
const REPO = "UsefulSoftwareCo/executor";
const CONSTANT_FILE = path.join(repoRoot, "apps", "openbots", "src", "control", "executor.mjs");
const PIN_FILE = path.join(repoRoot, "executor-pin.json");
const FRAMEWORK_FILE = path.join(repoRoot, "apps", "openbots", "src", "control", "customApps.mjs");

const { EXECUTOR_PLATFORMS, OPTIONAL_EXECUTOR_PLATFORMS, ensureExecutorRuntime, executorArchiveName, executorPinFromSums, executorReleaseUrl, isExecutorVersion, readExecutorPin } = await import(
  "../apps/openbots/src/executorFetch.mjs"
);

/** The newest `executor@<version>` release (prereleases included: every 2.0 release is a beta), by publish date. */
async function newestVersion() {
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { accept: "application/vnd.github+json" } });
  if (!response.ok) fail(`GitHub releases for ${REPO}: HTTP ${response.status}`);
  const releases = (await response.json())
    .filter((release) => !release.draft && typeof release.tag_name === "string" && release.tag_name.startsWith("executor@"))
    .map((release) => ({ version: release.tag_name.slice("executor@".length), at: Date.parse(release.published_at) }))
    .filter((release) => isExecutorVersion(release.version))
    .sort((a, b) => b.at - a.at);
  if (releases.length === 0) fail(`no executor@ releases on ${REPO}`);
  return releases[0].version;
}

async function step(label, command, commandArgs, options = {}) {
  log(`${label} …`);
  const code = await run(command, commandArgs, { gentle: true, ...options });
  if (code !== 0) fail(`${label} failed (exit ${code}). Nothing was committed. To return to the previous pin: \`git restore executor-pin.json apps/openbots/src/control/executor.mjs apps/openbots/src/control/customApps.mjs\` (the code only: data a newer Executor has opened doesn't go back).`);
}

const previous = readExecutorPin(PIN_FILE).version;
const version = explicit ?? (await newestVersion());
if (!isExecutorVersion(version)) fail(`${JSON.stringify(version)} isn't an Executor version`);
log(`Executor ${previous} → ${version}`);
if (args.includes("--dry-run")) process.exit(0);
if (version === previous && !args.includes("--force")) {
  log("already pinned (pass --force to re-pin and re-run the checks)");
  process.exit(0);
}

// The pin: SHA256SUMS' own sha256 and each platform's line, plus each archive's size.
const base = executorReleaseUrl(version);
const sums = await fetch(`${base}/SHA256SUMS`);
if (!sums.ok) fail(`${base}/SHA256SUMS: HTTP ${sums.status}`);
const pin = executorPinFromSums(version, await sums.text());
for (const key of [...EXECUTOR_PLATFORMS, ...OPTIONAL_EXECUTOR_PLATFORMS]) {
  if (pin.archives[key] === undefined) continue;
  const head = await fetch(`${base}/${executorArchiveName(version, key)}`, { method: "HEAD", redirect: "follow" });
  const size = Number(head.headers.get("content-length"));
  if (!head.ok || !Number.isSafeInteger(size) || size <= 0) fail(`${executorArchiveName(version, key)}: no size (HTTP ${head.status})`);
  pin.archives[key].size = size;
}
fs.writeFileSync(PIN_FILE, `${JSON.stringify(pin, null, 2)}\n`);
log(`pinned ${Object.keys(pin.archives).join(", ")} in executor-pin.json`);

const source = fs.readFileSync(CONSTANT_FILE, "utf8");
const constant = /export const EXECUTOR_VERSION = "[^"]+";/;
if (!constant.test(source)) fail(`${path.relative(repoRoot, CONSTANT_FILE)} has no EXECUTOR_VERSION line`);
fs.writeFileSync(CONSTANT_FILE, source.replace(constant, `export const EXECUTOR_VERSION = "${version}";`));

// The bytes the launcher will run: downloaded, checked against the pin just written, tried here.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-executor-bump-"));
try {
  const runtime = await ensureExecutorRuntime({ root: scratch }, { pin: readExecutorPin(PIN_FILE), log });
  log(`Executor ${version} runs here: ${runtime.binary}`);
  // The framework version comes from a download: only a plain version string is written into code.
  const framework = /^apps@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)$/m.exec(fs.readFileSync(path.join(runtime.dir, "runtime-packages.txt"), "utf8"))?.[1];
  if (!framework) fail(`Executor ${version} lists no apps@<version> in runtime-packages.txt: APPS_FRAMEWORK (customApps.mjs) can't follow it`);
  const frameworkSource = fs.readFileSync(FRAMEWORK_FILE, "utf8");
  const frameworkLine = /export const APPS_FRAMEWORK = "[^"]+";/;
  if (!frameworkLine.test(frameworkSource)) fail(`${path.relative(repoRoot, FRAMEWORK_FILE)} has no APPS_FRAMEWORK line`);
  fs.writeFileSync(FRAMEWORK_FILE, frameworkSource.replace(frameworkLine, `export const APPS_FRAMEWORK = "${framework}";`));
  log(`its app framework is ${framework} (APPS_FRAMEWORK)`);
} catch (error) {
  fail(`Executor ${version} does not install here: ${error.message}. Nothing was committed; \`git restore executor-pin.json apps/openbots/src/control/executor.mjs\` returns to ${previous}.`);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

await step("typecheck", process.execPath, [path.join(repoRoot, "scripts", "ws.mjs"), "typecheck"]);
await step("test", process.execPath, [path.join(repoRoot, "scripts", "ws.mjs"), "test"]);
// computer-mcp.test.mjs hangs on macOS hosts (CI runs it on Linux).
const launcherDir = path.join(repoRoot, "apps", "openbots");
const launcherTests = fs
  .readdirSync(path.join(launcherDir, "test"))
  .filter((name) => name.endsWith(".test.mjs") && !(process.platform === "darwin" && name === "computer-mcp.test.mjs"))
  .map((name) => path.join("test", name));
await step("launcher tests", process.execPath, ["--import", "./test/standInPath.mjs", "--test", ...launcherTests], { cwd: launcherDir });

log(`all checks passed for Executor ${version}. Before committing:`);
log(`  read the release notes since ${previous}: https://github.com/${REPO}/releases`);
log("  grep the old version in comments and test fixtures: git grep -n " + JSON.stringify(previous));
log("  run a real Connect against the new runtime (docs/dev/connectors.md)");
log("  node scripts/qa/custom-api-real.ts   # own APIs against the new runtime (build bot-web first)");
log(`  git add executor-pin.json apps/openbots/src/control/executor.mjs apps/openbots/src/control/customApps.mjs`);
log(`  git commit -m "chore(executor): bump to ${version}"`);
