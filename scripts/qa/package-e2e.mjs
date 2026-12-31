#!/usr/bin/env node
// The release package end to end, on a throwaway state dir and private ports (never 3773/3774,
// never the dev stack's 4773/4779/5174, never ~/.openbots):
//
//   node scripts/qa/package-e2e.mjs [--tarball T] [--server-archive F] [--scratch DIR] [--ports 4961,5361,4962] [--only a,b] [--keep]
//                                   [--release-port 4963] [--node-cache DIR] [--print-stages]
//
// Stages (all but `cron` by default; `--only` picks some; `--print-stages` prints the stages a run
// would take and exits, before it packs or starts anything):
//   sums      the tarball's files match its SHA256SUMS, and its kits their manifest; the one-file
//             `openbots connect` (dist/openbots-connect.mjs) runs alone, on Node's built-ins only
//   suite     the launcher's own `node --test` suite against the PACKED launcher (its src/ and
//             bundled kits), in a layout that mirrors the checkout so the tests' own fixtures resolve
//   server    the pinned chat server from a local --server-archive (default: the copy `npm run setup`
//             cached), with every download blocked: `start` before setup refuses and names setup,
//             a truncated archive installs nothing, `setup --server-archive` installs the runtime
//             (any stage after it needs it, so it runs whenever they do)
//   lifecycle the packed launcher installed like `npm i` would: --version, start, status,
//             `pair --json` (what `openbots connect` reads, checked by its own parser), stop, and
//             `tools install` taking the package's own prebuilt sandbox tools (Linux x64)
//   setup     `openbots setup --yes` twice (no apps; a service and a phone URL are off unless asked for):
//             the second run changes nothing
//   run       `openbots run` in the foreground: up, SIGTERM stops it and exits 0; a killed
//             supervisor makes it exit non-zero (what a service manager restarts)
//   cron      the cron fallback for real: a crontab entry tagged with a throwaway name, the
//             supervisor killed by its pid, back within 5 minutes, a stop that sticks, and the
//             entry removed again (slow: up to ~3 minutes). It writes the crontab of the user who
//             runs it, so it runs only when named (`--only …,cron`), on a throwaway machine (a CI runner)
//   update    a second release (the same build packed as <v>-qa.1): a damaged --server-archive
//             refuses it and changes nothing; then installed beside, switched to, restarted on, the
//             previous one kept
//   uninstall removes the command and the versions, keeps the state dir
//   installer install.sh against a copy of the GitHub release site on 127.0.0.1:--release-port
//             (scripts/qa/release-server.mjs: this tarball under its version, SHA256SUMS, the
//             release list; GitHub's shapes), into a throwaway HOME: a non-loopback override is
//             refused, --dry-run writes nothing, a tarball that fails SHA256SUMS installs nothing,
//             the first run ends installed and running and answers a fake-agent turn (this
//             checkout's agent, registered on the installed server as `smoke-fake.mjs
//             --worktree-agent` does), a second run downloads nothing and changes nothing, plain
//             `openbots update` finds nothing newer, refuses a bad SHA256SUMS, moves to a newer
//             release (<v>-qa.1) and `openbots update <v>` goes back; then with no `node` on PATH
//             it installs the pinned Node from the mirror (refusing a tampered one), sets up and
//             runs on it, and `openbots uninstall` removes it. The Node tarball comes from
//             --node-cache (default <download cache>/node-runtime), downloaded once from nodejs.org
//             and checked against the sha256 install.sh pins when it isn't there.
// A stand-in `claude` is first on PATH: no real provider is ever run.
// Without --tarball it packs first (`node scripts/pack.mjs`). The scratch dir is removed at the
// end unless --keep (or a failure, which keeps it and says where).
import "../lib/privateHome.mjs";

import { spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { realHome } from "../lib/ownHome.mjs";
import { newerVersion as newerVersionOf } from "../../apps/openbots/src/install.mjs";
import { SERVER_ENV } from "../../apps/openbots/src/runtime.mjs";
import { repoRoot } from "../lib/common.mjs";
import { removeState } from "./removeState.mjs";
import { ownFolder, ownProcess, signalEach, stillRuns, treeOf } from "../lib/ownProcesses.mjs";

const { values } = parseArgs({
  options: {
    tarball: { type: "string" },
    "server-archive": { type: "string" },
    scratch: { type: "string" },
    ports: { type: "string", default: "4961,5361,4962" },
    only: { type: "string" },
    keep: { type: "boolean", default: false },
    "release-port": { type: "string", default: "4963" },
    "node-cache": { type: "string" },
    "print-stages": { type: "boolean", default: false },
  },
});
const STAGES = ["sums", "suite", "server", "lifecycle", "setup", "run", "cron", "update", "uninstall", "installer"];
// `cron` writes the real crontab of whoever runs this: never by default.
const only = values.only ? new Set(values.only.split(",")) : new Set(STAGES.filter((stage) => stage !== "cron"));
for (const stage of only) if (!STAGES.includes(stage)) throw new Error(`unknown stage ${stage}; one of ${STAGES.join(", ")}`);
// The pinned server (docs/hld/t3-runtime-fetch.md): every stage that runs the install needs its runtime.
const repoPin = JSON.parse(fs.readFileSync(path.join(repoRoot, "t3-pin.json"), "utf8"));
if (["lifecycle", "setup", "run", "cron", "update", "uninstall", "installer"].some((stage) => only.has(stage))) only.add("server");
if (values["print-stages"]) {
  process.stdout.write(`${STAGES.filter((stage) => only.has(stage)).join(",")}\n`);
  process.exit(0);
}
const [serverPort, webPort, controlPort] = values.ports.split(",").map(Number);
const releasePort = Number(values["release-port"]);
for (const port of [serverPort, webPort, controlPort, releasePort]) {
  if (!Number.isInteger(port) || [3773, 3774, 4773, 4779, 5174].includes(port)) throw new Error(`refusing port ${port}: pick private ports`);
}

if (values.scratch !== undefined) fs.mkdirSync(path.resolve(values.scratch), { recursive: true });
// Canonical once: install.sh and the launcher write real paths (the shim's `node='…'`, the
// supervisor's command), so a --scratch through a symlink (a symlinked home, macOS's /var) would
// fail the checks that compare them with a path spelled from here, with nothing wrong.
// With --scratch, a new folder in it: only a folder this run made says which processes are its own.
const scratch = ownFolder(values.scratch === undefined ? path.join(os.tmpdir(), "openbots-pkg-") : path.join(path.resolve(values.scratch), "run-"));
const say = (message) => process.stdout.write(`[package-e2e] ${message}\n`);
const results = [];
let failed = false;
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  if (!ok) failed = true;
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
};
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const sha256Bytes = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The tarball.
let tarball = values.tarball ? path.resolve(values.tarball) : null;
if (tarball === null) {
  const packed = spawnSync(process.execPath, [path.join(repoRoot, "scripts", "pack.mjs"), "--out", path.join(scratch, "pack")], { encoding: "utf8" });
  if (packed.status !== 0) throw new Error(`pack failed:\n${packed.stdout}\n${packed.stderr}`);
  tarball = fs.readdirSync(path.join(scratch, "pack")).filter((name) => name.endsWith(".tgz")).map((name) => path.join(scratch, "pack", name))[0];
}
say(`tarball ${tarball} (sha256 ${sha256(tarball)})`);

// Extracted once: <scratch>/layout/apps/openbots is the package; packages/, vendor/ and scripts/
// beside it are the checkout's (only the TESTS read them; the packed launcher loads its bundles).
const layout = path.join(scratch, "layout");
const pkg = path.join(layout, "apps", "openbots");
fs.mkdirSync(path.dirname(pkg), { recursive: true });
const untar = spawnSync("tar", ["-xzf", tarball, "-C", path.dirname(pkg)], { encoding: "utf8" });
if (untar.status !== 0) throw new Error(`tar failed: ${untar.stderr}`);
fs.renameSync(path.join(path.dirname(pkg), "package"), pkg);

if (only.has("sums")) {
  const lines = fs.readFileSync(path.join(pkg, "SHA256SUMS"), "utf8").trim().split("\n");
  const bad = lines.filter((line) => {
    const [sum, file] = line.split(/\s+/);
    return !fs.existsSync(path.join(pkg, file)) || sha256(path.join(pkg, file)) !== sum;
  });
  check("SHA256SUMS matches every file", bad.length === 0 && lines.length > 100, `${lines.length} files${bad.length ? `, ${bad.length} differ: ${bad.slice(0, 3).join("; ")}` : ""}`);
  const kitManifest = JSON.parse(fs.readFileSync(path.join(pkg, "dist", "kit", "manifest.json"), "utf8"));
  const kitBad = Object.entries(kitManifest.kits).filter(([, kit]) => sha256(path.join(pkg, "dist", "kit", kit.file)) !== kit.sha256);
  check("kit manifest matches the bundles", kitBad.length === 0, `${Object.keys(kitManifest.kits).length} kits`);
  const manifest = JSON.parse(fs.readFileSync(path.join(pkg, "package.json"), "utf8"));
  const carriedPin = fs.readFileSync(path.join(pkg, "t3-pin.json"), "utf8");
  check("the server is pinned exactly: the repo's t3-pin.json, in SHA256SUMS, and no npm dependency", carriedPin === fs.readFileSync(path.join(repoRoot, "t3-pin.json"), "utf8") && lines.some((line) => line.endsWith("  t3-pin.json")) && manifest.dependencies === undefined, repoPin.tag);
  // The launcher's whole source tree, not a list someone keeps: a folder a unit adds (proactive/, say) ships or this fails.
  const sourceRoot = path.join(repoRoot, "apps", "openbots", "src");
  const sources = fs.readdirSync(sourceRoot, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(sourceRoot, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
  const unshipped = sources.filter((file) => !lines.some((line) => line.endsWith(`  src/${file}`)));
  check("the package carries every launcher source file (in SHA256SUMS)", sources.length > 100 && unshipped.length === 0, `${sources.length} files, ${new Set(sources.map((file) => file.split("/")[0]).filter((name) => !name.endsWith(".mjs"))).size} folders${unshipped.length ? `, missing: ${unshipped.slice(0, 5).join(", ")}` : ""}`);
  // … and every kit the launcher imports by name is bundled, and the supervisor's own imports resolve in the package alone.
  const kitCheck = spawnSync(process.execPath, ["--input-type=module", "-e", "const k = await import('./src/kit.mjs'); const fs = await import('node:fs'); const missing = Object.keys(k.KIT_ENTRIES).filter((name) => !fs.existsSync(k.bundledKitFile(name))); await import('./src/proactive/service.mjs'); const kit = await k.importKit('bot-kit/proactive'); process.stdout.write(JSON.stringify({ packaged: k.PACKAGED, kits: Object.keys(k.KIT_ENTRIES).length, missing, proactive: typeof kit.proactiveStep }));"], { cwd: pkg, encoding: "utf8" });
  const kitResult = (() => { try { return JSON.parse(kitCheck.stdout); } catch { return null; } })();
  check("every kit the launcher names is bundled; the brief's worker loads from the package alone", kitCheck.status === 0 && kitResult?.packaged === true && kitResult.missing.length === 0 && kitResult.proactive === "function", kitResult ? `${kitResult.kits} kits${kitResult.missing.length ? `, missing: ${kitResult.missing.join(", ")}` : ""}` : kitCheck.stderr.trim().split("\n").slice(-2).join(" "));
  // The avatars' generated animations (packages/bot-ui/src/avatar/generated, one chunk each) and the notice for their player.
  const animations = fs.readdirSync(path.join(repoRoot, "packages", "bot-ui", "src", "avatar", "generated")).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -".json".length));
  const noAnimation = animations.filter((name) => !lines.some((line) => new RegExp(`  web/assets/${name}-[\\w-]+\\.js$`).test(line)));
  check("the web app in the package carries every avatar animation, and NOTICES.md names their player", animations.length > 0 && noAnimation.length === 0 && /lottie-web/.test(fs.readFileSync(path.join(pkg, "src", "notices", "NOTICES.md"), "utf8")), `${animations.length} animations${noAnimation.length ? `, missing: ${noAnimation.slice(0, 5).join(", ")}` : ""}`);
  // The launcher's WebSocket client is in the server client's bundle, in no file of the web app, and named in the notices.
  const inWs = (file) => /Sec-WebSocket-Extensions/.test(fs.readFileSync(path.join(pkg, file), "utf8"));
  const webWith = lines.map((line) => line.split("  ")[1]).filter((file) => /^web\/.*\.js$/.test(file ?? "") && inWs(file));
  check("the launcher's WebSocket client is bundled for the launcher only, and NOTICES.md names it", inWs("dist/kit/t3-adapter/script.mjs") && webWith.length === 0 && /^## ws$/m.test(fs.readFileSync(path.join(pkg, "src", "notices", "NOTICES.md"), "utf8")), webWith.join(", "));
  // Named files a release must carry: the browser installer, the restart intent, the agent installer
  // with the key it pins (the key parses and has the fingerprint beside it); nothing of the held
  // desktop-apps unit.
  const keyCheck = spawnSync(process.execPath, ["--input-type=module", "-e", "const m = await import('./src/providerInstall.mjs'); const k = m.readSigningKey(m.CLAUDE_RELEASE_KEY, { fingerprint: m.CLAUDE_RELEASE_FINGERPRINT }); process.stdout.write(JSON.stringify({ fingerprint: k.fingerprint, pinned: m.CLAUDE_RELEASE_FINGERPRINT, host: m.CLAUDE_RELEASES }));"], { cwd: pkg, encoding: "utf8" });
  const key = (() => { try { return JSON.parse(keyCheck.stdout); } catch { return null; } })();
  const named = ["src/computer/browserInstall.mjs", "src/restartIntent.mjs", "src/providerInstall.mjs", "src/pidFile.mjs", "src/control/serviceApi.mjs"].filter((file) => !lines.some((line) => line.endsWith(`  ${file}`)));
  // Settings' always-on switch writes through the launcher: the packaged service route has its PUT.
  const servicePut = /\["PUT", \["v1", "service"\]/.test(fs.readFileSync(path.join(pkg, "src", "control", "serviceApi.mjs"), "utf8"));
  check("the package carries the browser installer, the restart intent, the pid file writer, the service route with its PUT, and the agent installer with its pinned key; no src/desktop/", named.length === 0 && servicePut && !lines.some((line) => /  src\/desktop\//.test(line)) && key !== null && key.fingerprint === key.pinned && /^[0-9A-F]{40}$/.test(key.pinned) && key.host.startsWith("https://"), key ? `key ${key.pinned}, from ${new URL(key.host).host}${named.length ? `, missing: ${named.join(", ")}` : ""}` : keyCheck.stderr.trim().split("\n").slice(-2).join(" "));
  check("no server bytes in the package", !lines.some((line) => /node_modules|\.tar\.gz$|(^|\s)t3$/.test(line)), `${lines.length} files`);
  // The public release names its licence and the third-party notices its web app carries (T3 Code's copies, Ionic, Inter).
  check("the package carries LICENSE and NOTICES.md (src/notices/, in SHA256SUMS)", ["LICENSE", "NOTICES.md"].every((name) => lines.some((line) => line.endsWith(`  src/notices/${name}`)) && fs.readFileSync(path.join(pkg, "src", "notices", name), "utf8") === fs.readFileSync(path.join(repoRoot, name), "utf8")));
  check("no fake agent, tests or source maps in the package", !lines.some((line) => /fake-agent|\/test\/|\.map$|\.ts$/.test(line)));
  const { PREBUILT_SANDBOX_TOOLS } = await import(new URL(`file://${path.join(pkg, "src", "prebuiltTools.mjs")}`).href);
  const carried = Object.entries(PREBUILT_SANDBOX_TOOLS.x64.tools).every(([name, pin]) => lines.includes(`${pin.sha256}  sandbox-tools/linux-x64/${name}`));
  check("the package carries the pinned prebuilt sandbox tools (in SHA256SUMS)", carried && lines.some((line) => line.endsWith("  sandbox-tools/linux-x64/sandbox-tools-build.json")));
  // `openbots connect` as one file, for a laptop with only Node and ssh: alone in an empty folder.
  const connectFile = path.join(pkg, "dist", "openbots-connect.mjs");
  const connectText = fs.existsSync(connectFile) ? fs.readFileSync(connectFile, "utf8") : "";
  const imports = [...connectText.matchAll(/^import .* from "([^"]+)";$/gm)].map((match) => match[1]);
  check("the one-file connect is in the package, imports only Node's built-ins", lines.some((line) => line.endsWith("  dist/openbots-connect.mjs")) && connectText.startsWith("#!/usr/bin/env node\n") && imports.length > 0 && imports.every((name) => name.startsWith("node:")), imports.filter((name) => !name.startsWith("node:")).join(", "));
  const alone = path.join(scratch, "connect-alone");
  fs.mkdirSync(alone);
  fs.copyFileSync(connectFile, path.join(alone, "openbots-connect.mjs"));
  const help = spawnSync(process.execPath, ["openbots-connect.mjs", "--help"], { cwd: alone, encoding: "utf8" });
  const noHost = spawnSync(process.execPath, ["openbots-connect.mjs"], { cwd: alone, encoding: "utf8" });
  check("… and runs alone: --help, and a missing host refused in one line", help.status === 0 && /^Usage: node openbots-connect\.mjs \[user@\]host/.test(help.stdout) && noHost.status === 2 && noHost.stderr.trim().split("\n").length === 1, `${help.stderr}${noHost.stderr}`.trim());
}

if (only.has("suite")) {
  // The checkout's other files the tests read (dev-only cases start a stand-in Vite in apps/bot-web;
  // alwaysOn.test.mjs reads the desktop app's first-run setup flags from apps/desktop; wsl.test.mjs
  // runs install.sh; install.test.mjs checks the guide setup links to is in docs/guide).
  for (const dir of ["packages", "vendor", "scripts", "docs", "install.sh", path.join("apps", "bot-web"), path.join("apps", "desktop")]) fs.symlinkSync(path.join(repoRoot, dir), path.join(layout, dir));
  fs.cpSync(path.join(repoRoot, "apps", "openbots", "test"), path.join(pkg, "test"), { recursive: true });
  // Only where the checkout has one (the launcher has no dependencies): a link to nothing can't be made a folder by a test.
  const modules = path.join(repoRoot, "apps", "openbots", "node_modules");
  if (fs.existsSync(modules)) fs.symlinkSync(modules, path.join(pkg, "node_modules"));
  const tests = fs.readdirSync(path.join(pkg, "test")).filter((name) => name.endsWith(".test.mjs")).map((name) => path.join("test", name));
  const suite = spawnSync(process.execPath, ["--import", "./test/standInPath.mjs", "--test", "--test-timeout=180000", ...tests], { cwd: pkg, encoding: "utf8", env: { ...process.env, OPEN_BOTS_GENTLE: "1" } });
  const summary = (suite.stdout.match(/^ℹ (tests|pass|fail) \d+$/gm) ?? []).join(", ");
  if (suite.status !== 0) fs.writeFileSync(path.join(scratch, "suite.log"), `${suite.stdout}\n${suite.stderr}`);
  check("the launcher suite passes against the packed launcher", suite.status === 0, `${summary}${suite.status !== 0 ? ` (log: ${path.join(scratch, "suite.log")})` : ""}`);
  const packaged = spawnSync(process.execPath, ["-e", "import('./src/kit.mjs').then((k) => process.stdout.write(String(k.PACKAGED)))"], { cwd: pkg, encoding: "utf8" });
  check("the suite ran the packaged kits", packaged.stdout === "true");
}

// The installed command, as `npm i <tarball>` (and npx) lays it out.
const install = path.join(scratch, "npm");
const home = path.join(scratch, "home");
const bin = path.join(scratch, "bin");
// No real provider: a stand-in `claude` that knows only --version (the server's probe of the Bots'
// instance then reads "unknown"; nothing signs in), first on a PATH with nothing else of the shell's.
const stubBin = path.join(scratch, "stub-bin");
fs.mkdirSync(stubBin, { recursive: true });
fs.writeFileSync(path.join(stubBin, "claude"), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.1.296 (Claude Code)"; exit 0; fi\necho "stand-in claude: no provider in this test" >&2\nexit 1\n', { mode: 0o755 });
// A download cache of this run's own: the server archive is what the server stage puts in it. On an
// old glibc it is seeded with the pinned Debian glibc and patchelf the checkout's cache holds (every
// download is blocked here; compatFetch checks them by sha256).
const cache = path.join(scratch, "cache");
fs.mkdirSync(cache, { recursive: true, mode: 0o700 }); // a cache open to others is refused
const checkoutCache = process.env.OPEN_BOTS_CACHE_DIR || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "openbots");
for (const dir of ["debs", "patchelf"]) {
  if (fs.existsSync(path.join(checkoutCache, dir))) fs.cpSync(path.join(checkoutCache, dir), path.join(cache, dir), { recursive: true });
}
const env = {
  ...process.env,
  PATH: [stubBin, path.dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
  OPEN_BOTS_HOME: home,
  OPEN_BOTS_CACHE_DIR: cache,
  OPEN_BOTS_SERVER_PORT: String(serverPort),
  OPEN_BOTS_WEB_PORT: String(webPort),
  OPEN_BOTS_CONTROL_PORT: String(controlPort),
  OPEN_BOTS_BIN_DIR: bin,
  OPEN_BOTS_DEV: "0",
};
for (const name of Object.keys(env)) {
  // OPEN_BOTS_T3_PORT is OPEN_BOTS_SERVER_PORT's older name: a shell's value would disagree with the run's port.
  if (/^(OPEN_BOTS_DEV_DIR|OPEN_BOTS_SERVER_HOME|OPEN_BOTS_T3_HOME|OPEN_BOTS_T3_PORT$|OPEN_BOTS_SERVER_ARCHIVE|OPEN_BOTS_RELEASE_TEST_BASE_URL|CLAUDE_|ANTHROPIC_|AWS_|CLOUD_ML_)/.test(name)) delete env[name];
}
/** Every download refused (Node's fetch through a proxy that isn't there), loopback still direct. */
const NO_NETWORK = { NODE_USE_ENV_PROXY: "1", HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost,::1" };
const openbotsFrom = (launcher) => (args, options = {}) =>
  spawnSync(process.execPath, [launcher, ...args], { encoding: "utf8", env: { ...env, ...options.env }, timeout: options.timeout ?? 240_000, input: options.input ?? "" });
// setup's flags for a quiet offline run (no service, no phone URL, no apps); --no-first-bot only
// where the packed launcher knows it.
const packedHelp = spawnSync(process.execPath, [path.join(pkg, "bin", "openbots.mjs"), "--help"], { encoding: "utf8", env: { ...env, OPEN_BOTS_HOME: path.join(scratch, "help-home") } }).stdout ?? "";
const SETUP_FLAGS = ["--yes", "--no-service", "--url", "none", "--no-apps", ...(packedHelp.includes("--no-first-bot") ? ["--no-first-bot"] : [])];
let openbots = null;
if (["lifecycle", "setup", "run", "cron", "update", "uninstall", "installer"].some((stage) => only.has(stage))) {
  fs.mkdirSync(install, { recursive: true });
  const npm = spawnSync("npm", ["install", "--prefix", install, "--no-audit", "--no-fund", "--prefer-offline", "--loglevel=warn", tarball], { encoding: "utf8", env: { ...process.env, npm_config_userconfig: path.join(realHome(), ".npmrc"), npm_config_cache: path.join(realHome(), ".npm") } });
  check("npm installs the tarball", npm.status === 0, npm.status === 0 ? "" : npm.stderr.slice(-400));
  openbots = openbotsFrom(path.join(install, "node_modules", "openbots", "bin", "openbots.mjs"));
}

const supervisorPid = () => {
  try {
    return Number(fs.readFileSync(path.join(home, "run", "supervisor.pid"), "utf8").trim()) || null;
  } catch {
    return null;
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const runtimes = () => {
  try {
    return fs.readdirSync(path.join(home, "runtime")).filter((name) => name.startsWith("t3-") && !/\.(tmp|stale)-/.test(name));
  } catch {
    return [];
  }
};
const cachedServer = () => {
  try {
    return fs.readdirSync(path.join(cache, "server"));
  } catch {
    return [];
  }
};
let serverArchive = null;
let damagedArchive = null;
if (only.has("server") && openbots) {
  const { cachedArchive, serverArchivePin } = await import(new URL(`file://${path.join(pkg, "src", "serverFetch.mjs")}`).href);
  const want = serverArchivePin(repoPin);
  // A local file, as a person would pass it: the given one, else the checkout's cached copy.
  const source = values["server-archive"] ? path.resolve(values["server-archive"]) : cachedArchive(want, checkoutCache);
  const sourceOk = fs.existsSync(source) && sha256(source) === want.sha256;
  check(`a local copy of the pinned ${want.name}`, sourceOk, sourceOk ? `${fs.statSync(source).size} bytes` : `${source} is missing or not the pinned file (npm run setup caches it; or pass --server-archive)`);
  if (sourceOk) {
    serverArchive = path.join(scratch, "archives", want.name);
    fs.mkdirSync(path.dirname(serverArchive), { recursive: true });
    fs.copyFileSync(source, serverArchive);
    damagedArchive = path.join(scratch, "archives", `damaged-${want.name}`);
    fs.writeFileSync(damagedArchive, fs.readFileSync(serverArchive).subarray(0, 1_000_000));
    const early = openbots(["start"], { env: NO_NETWORK });
    check("start before setup refuses and names setup (it never downloads)", early.status !== 0 && /isn't installed for this OpenBots yet: run `openbots setup`/.test(early.stderr) && runtimes().length === 0 && cachedServer().length === 0, `${early.stderr}`.trim().split("\n").at(-1));
    // --no-service: a QA setup never installs a service or a crontab line on the machine that runs it.
    const flags = ["setup", "--yes", "--no-service", "--no-apps"];
    const damaged = openbots([...flags, "--server-archive", damagedArchive], { env: NO_NETWORK });
    check("setup with a truncated archive installs no server", damaged.status !== 0 && /^\[openbots\] error: The server couldn't be installed: .*a truncated download[^\n]*\n\[openbots\] [^\n]+ \(SETUP_FAILED\)$/m.test(damaged.stderr) && runtimes().length === 0 && cachedServer().length === 0, damaged.stderr.trim().split("\n")[0]?.slice(0, 200) ?? `${damaged.stdout}`.slice(-300));
    const installed = openbots([...flags, "--server-archive", serverArchive], { env: NO_NETWORK });
    fs.writeFileSync(path.join(scratch, "server-setup.log"), `${installed.stdout}\n${installed.stderr}`);
    const stamp = (() => {
      try {
        return JSON.parse(fs.readFileSync(path.join(home, "runtime", runtimes()[0], ".openbots-runtime.json"), "utf8"));
      } catch {
        return null;
      }
    })();
    check("setup --server-archive installs the pinned server with no download", installed.status === 0 && /✓ Server\s+\S+/.test(installed.stdout) && stamp?.sha256 === want.sha256, installed.status === 0 ? `${runtimes().join(", ")}` : `${installed.stdout}${installed.stderr}`.slice(-600));
    check("the archive is in the cache by its sha256", cachedServer().includes(`${want.sha256}.tar.gz`));
    // A Bot's browser starts only when the launcher's driver pin is the version the server runtime ships (computer/box.mjs loadPlaywright).
    const { PLAYWRIGHT_VERSION } = await import(new URL(`file://${path.join(pkg, "src", "computer", "box.mjs")}`).href);
    const shipped = runtimes().map((name) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(home, "runtime", name, "node_modules", "playwright-core", "package.json"), "utf8")).version;
      } catch {
        return "none";
      }
    });
    check("the packaged launcher's browser driver pin is the one the pinned server ships", shipped.length > 0 && shipped.every((version) => version === PLAYWRIGHT_VERSION), `launcher ${PLAYWRIGHT_VERSION}, server runtime ${shipped.join(", ") || "not installed"}`);
    const checkOnly = openbots(["setup", "--check"], { env: NO_NETWORK });
    check("setup --check sees the server", /✓ Server\s/.test(checkOnly.stdout));
    openbots(["stop"]);
  }
  if (!sourceOk || runtimes().length === 0) for (const stage of ["lifecycle", "setup", "run", "cron", "update", "uninstall", "installer"]) only.delete(stage);
}

if (only.has("lifecycle") && openbots) {
  const version = openbots(["--version"]);
  check("--version", version.status === 0 && /^openbots \d+\.\d+\.\d+/.test(version.stdout), version.stdout.trim());
  const started = openbots(["start"]);
  check("start", started.status === 0 && /is up/.test(started.stdout), started.status === 0 ? "" : `${started.stdout}${started.stderr}`.slice(-600));
  check("start serves the packaged web app", started.stdout.includes(`http://127.0.0.1:${webPort}`));
  const page = await fetch(`http://127.0.0.1:${webPort}/`).then((response) => response.text()).catch(() => "");
  check("the web app answers", /<html/i.test(page));
  const help = openbots(["connect", "--help"]);
  check("the installed command has connect", help.status === 0 && /^Usage: openbots connect \[user@\]host/.test(help.stdout), help.stderr.trim());
  const pairJson = openbots(["pair", "--json"]);
  const { pairingFromRemote } = await import(new URL(`file://${path.join(pkg, "src", "connect.mjs")}`).href);
  const pairing = (() => {
    try {
      return pairingFromRemote(JSON.parse(pairJson.stdout));
    } catch (error) {
      return error.message;
    }
  })();
  check("pair --json is one line connect accepts, on this install's ports", pairJson.status === 0 && pairJson.stdout.trim().split("\n").length === 1 && typeof pairing === "object" && pairing.ports.web === webPort && pairing.ports.server === serverPort && pairing.ports.control === controlPort && pairing.controlTicket !== null, typeof pairing === "string" ? pairing : pairJson.stderr.trim());
  const status = openbots(["status", "--json"]);
  const parsed = (() => {
    try {
      return JSON.parse(status.stdout);
    } catch {
      return null;
    }
  })();
  check("status says running", status.status === 0 && parsed?.running === true && parsed.ports.t3 === serverPort, status.stdout.slice(0, 200));
  // T3's switches for what it would send by itself (runtime.mjs SERVER_ENV: telemetry, relay traces,
  // OTLP), read from the running server's own environment.
  const serverEnv = (() => {
    try {
      const pid = JSON.parse(fs.readFileSync(path.join(home, "run", "state.json"), "utf8")).t3Pid;
      return fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0");
    } catch {
      return null;
    }
  })();
  const switchesOff = Object.entries(SERVER_ENV).map(([name, value]) => `${name}=${value}`);
  if (process.platform === "linux") check(`the server runs with telemetry off (${switchesOff.join(", ")})`, serverEnv !== null && switchesOff.every((entry) => serverEnv.includes(entry)), serverEnv === null ? "no server environment" : switchesOff.filter((entry) => !serverEnv.includes(entry)));
  const stopped = openbots(["stop"]);
  check("stop", stopped.status === 0 && /stopped/.test(stopped.stdout));
  const after = openbots(["status"]);
  check("status after stop says not running", after.status === 1 && /not running/.test(after.stdout));
  // Words a person can't use stay out (onboarding-2): "host settings: 0" was one.
  check("status prints no empty host settings line", !/host settings: 0/.test(after.stdout), after.stdout.split("\n").find((line) => /host settings/.test(line)));
}

if (only.has("lifecycle") && openbots && process.platform === "linux" && process.arch === "x64") {
  // `tools install` with no --from and no download host: the package's own copy, on a home of its own.
  const toolsHome = path.join(scratch, "tools-home");
  const installed = openbots(["tools", "install"], { env: { OPEN_BOTS_HOME: toolsHome } });
  const recorded = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(toolsHome, "tools", "sandbox-tools.json"), "utf8"));
    } catch {
      return null;
    }
  })();
  check("tools install takes the package's own prebuilt tools (no --from, nothing downloaded)", installed.status === 0 && recorded?.prebuilt?.from?.endsWith(path.join("sandbox-tools", "linux-x64")) === true, `${installed.stdout}${installed.stderr}`.trim().split("\n").slice(-2).join(" | "));
  check("and they pass their trials here", /sandbox trial with .*: works/.test(installed.stdout) && /relay trial with .*: works/.test(installed.stdout));
  spawnSync("chmod", ["-R", "u+w", toolsHome]);
}

if (only.has("setup") && openbots) {
  // --no-service: a QA setup never installs a service or a crontab line on the machine that runs it.
  const flags = ["setup", "--yes", "--no-service", "--no-apps"];
  const first = openbots(flags);
  fs.writeFileSync(path.join(scratch, "setup-1.log"), `${first.stdout}\n${first.stderr}`);
  check("setup --yes (first run)", first.status === 0, first.status === 0 ? "" : `${first.stdout}${first.stderr}`.slice(-800));
  const current = path.join(home, "app", "current");
  check("setup installed a version and the command", fs.existsSync(path.join(current, "bin", "openbots.mjs")) && fs.existsSync(path.join(bin, "openbots")));
  // A host without a working sandbox (no root, no package) gets the carried prebuilt tools, with no question.
  check("setup ends with a sandbox that passed its check", /✓ Sandbox\s+bubblewrap and socat passed/.test(first.stdout), first.stdout.split("\n").filter((line) => /Sandbox|sandbox|Bots' commands/.test(line)).join(" | ").slice(0, 300));
  check("setup says nothing is left for the sandbox", !/^\s+! Bots' commands/m.test(first.stdout));
  check("setup asks nothing and names no internals a newcomer can't act on", !/\[(Y\/n|y\/N)\]/.test(first.stdout) && !/supervisor pid|glibc-bookworm|patchelf \d/.test(first.stdout), first.stdout.split("\n").find((line) => /\[(Y\/n|y\/N)\]|supervisor pid/.test(line))?.slice(0, 160) ?? "");
  // Executor's workerd needs glibc 2.35: on an older host the apps step says so and turns nothing on.
  const glibc = process.report?.getReport?.().header?.glibcVersionRuntime ?? null;
  const [major, minor] = String(glibc ?? "9.99").split(".").map(Number);
  if (major === 2 && minor < 35) {
    // --no-apps here: apps are off and nothing was set up for them (on such a host they would run with OpenBots' own system libraries).
    check("with --no-apps setup says apps are off and sets nothing up for them", /- Apps\s+off \(--no-apps\)/.test(first.stdout) && !fs.existsSync(path.join(home, "control", "executor.json")), first.stdout.split("\n").find((line) => /Apps/.test(line))?.trim() ?? "no Apps row");
  }
  const second = openbots(flags);
  fs.writeFileSync(path.join(scratch, "setup-2.log"), `${second.stdout}\n${second.stderr}`);
  check("setup --yes (second run)", second.status === 0, second.status === 0 ? "" : `${second.stdout}${second.stderr}`.slice(-800));
  check("the second setup changes nothing", /nothing changed/i.test(second.stdout), second.stdout.split("\n").filter((line) => /changed|installed|wrote/i.test(line)).join(" | ").slice(0, 300));
  const shim = spawnSync(path.join(bin, "openbots"), ["status"], { encoding: "utf8", env });
  check("the installed command runs this install", /not running|running/.test(shim.stdout), shim.stdout.trim().slice(0, 200));
  const checkOnly = openbots(["setup", "--check"]);
  check("setup --check reports and changes nothing", checkOnly.status === 0 && /nothing changed/i.test(checkOnly.stdout));
  openbots(["stop"]);
  // The later stages run the installed copy: without a working setup they would only wait out their timeouts.
  if (first.status !== 0) for (const stage of ["run", "cron", "update", "uninstall"]) only.delete(stage);
}

/** The installed launcher (after setup), else npm's copy. */
const launcherNow = () => {
  const installed = path.join(home, "app", "current", "bin", "openbots.mjs");
  return fs.existsSync(installed) ? installed : path.join(install, "node_modules", "openbots", "bin", "openbots.mjs");
};
const waitRunning = async (cli, ms) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const status = cli(["status", "--json"]);
    if (status.status === 0) return true;
    await sleep(2_000);
  }
  return false;
};

if (only.has("run") && openbots) {
  const launcher = launcherNow();
  const cli = openbotsFrom(launcher);
  cli(["stop"]);
  const runChild = (name) => {
    const log = fs.openSync(path.join(scratch, `${name}.log`), "a");
    const child = spawn(process.execPath, [launcher, "run"], { env, stdio: ["ignore", log, log] });
    const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
    return { child, exited };
  };
  const within = (promise, ms) => Promise.race([promise, sleep(ms).then(() => null)]);
  const first = runChild("run-1");
  check("run brings OpenBots up in the foreground", await waitRunning(cli, 180_000));
  first.child.kill("SIGTERM");
  const stopped = await within(first.exited, 45_000);
  const leftAfterTerm = supervisorPid();
  check("SIGTERM stops it and run exits 0", stopped?.code === 0 && (leftAfterTerm === null || !alive(leftAfterTerm)), JSON.stringify(stopped));
  const second = runChild("run-2");
  check("run comes up again", await waitRunning(cli, 180_000));
  const pid = supervisorPid();
  // `run` keeps the supervisor as its child.
  signalEach(treeOf(second.child).filter((seen) => seen.pid === pid), "SIGKILL");
  const crashed = await within(second.exited, 60_000);
  check("a killed supervisor makes run exit non-zero (the service manager's cue)", crashed !== null && crashed.code !== 0, JSON.stringify(crashed));
  check("and leaves nothing running", cli(["status"]).status === 1);
  if (crashed === null) second.child.kill("SIGKILL");
}

if (only.has("cron") && openbots) {
  // A throwaway service name, so the crontab lines are this run's only; removed in `finally`.
  const name = `openbots-e2e-${process.pid}`;
  const installed = path.join(home, "app", "current", "bin", "openbots.mjs");
  const cli = fs.existsSync(installed) ? openbotsFrom(installed) : openbots;
  try {
    const service = cli(["service", "install", "--cron", "--name", name, "--yes"]);
    check("service install --cron", service.status === 0, `${service.stdout}${service.stderr}`.trim().split("\n").slice(-3).join(" | "));
    const crontab = spawnSync("crontab", ["-l"], { encoding: "utf8" }).stdout ?? "";
    check("the crontab holds this install's two lines", crontab.split("\n").filter((line) => line.includes(`# ${name}`)).length === 2);
    const up = cli(["status"]);
    check("status names the cron service", /cron/.test(up.stdout), up.stdout.split("\n").find((line) => /always on/i.test(line)) ?? "");
    const pid = supervisorPid();
    check("the service started the supervisor", pid !== null && alive(pid), `pid ${pid}`);
    if (pid !== null) {
      signalEach([ownProcess(scratch, pid)].filter((seen) => seen !== null), "SIGKILL");
      const killedAt = Date.now();
      let back = null;
      while (Date.now() - killedAt < 5 * 60_000) {
        await sleep(5_000);
        const next = supervisorPid();
        if (next !== null && next !== pid && alive(next)) {
          const status = cli(["status", "--json"]);
          if (status.status === 0) {
            back = next;
            break;
          }
        }
      }
      check("cron brought it back within 5 minutes", back !== null, back === null ? "not back" : `supervisor ${back} after ${Math.round((Date.now() - killedAt) / 1000)} s`);
    }
    const stop = cli(["stop"]);
    check("stop (through the service)", stop.status === 0, stop.stdout.trim().split("\n").at(-1));
    // The watchdog line, run by hand as cron would: a stop sticks.
    const tick = spawnSync("sh", ["-c", crontab.split("\n").find((line) => line.includes(`# ${name}`) && !line.startsWith("@reboot")).replace(/^\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+/, "")], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: os.homedir() } });
    await sleep(2_000);
    check("a stop sticks (the watchdog leaves it stopped)", tick.status === 0 && (supervisorPid() === null || !alive(supervisorPid())));
  } finally {
    const removed = cli(["service", "uninstall", "--name", name, "--yes"]);
    const left = (spawnSync("crontab", ["-l"], { encoding: "utf8" }).stdout ?? "").split("\n").filter((line) => line.includes(`# ${name}`));
    check("service uninstall removes the crontab lines", removed.status === 0 && left.length === 0, removed.stdout.trim().split("\n").at(-1));
    cli(["stop"]);
  }
}

if (only.has("update") && openbots) {
  const cli = openbotsFrom(launcherNow());
  const from = JSON.parse(fs.readFileSync(path.join(pkg, "package.json"), "utf8")).version;
  const [major, minor, patch] = from.split(/[.-]/).map(Number);
  const to = `${major}.${minor}.${patch + 1}-qa.1`;
  const packed = spawnSync(process.execPath, [path.join(repoRoot, "scripts", "pack.mjs"), "--out", path.join(scratch, "pack-next"), "--version", to], { encoding: "utf8" });
  check(`pack a second release (${to})`, packed.status === 0, packed.status === 0 ? "" : packed.stderr.slice(-300));
  if (packed.status === 0) {
    const next = path.join(scratch, "pack-next", `openbots-${to}.tgz`);
    if (cli(["status"]).status !== 0) cli(["start", "--quiet"]);
    // No argument and no network: GitHub's release list can't be reached, said in one line, nothing changes.
    const offline = cli(["update", "--yes"], { env: NO_NETWORK });
    check("update with no release and no network says it can't reach GitHub and changes nothing", offline.status !== 0 && /couldn't reach api\.github\.com for the release list/.test(offline.stderr) && fs.readlinkSync(path.join(home, "app", "current")).endsWith(from), offline.stderr.trim().split("\n")[0]);
    const wrongSum = cli(["update", next, "--sha256", "0".repeat(64), "--yes"]);
    check("update refuses a release whose sha256 isn't the one given", wrongSum.status !== 0 && /not the --sha256 given/.test(wrongSum.stderr));
    if (damagedArchive !== null) {
      const badServer = cli(["update", next, "--sha256", sha256(next), "--server-archive", damagedArchive, "--yes"], { env: NO_NETWORK });
      check("update refuses a release whose server archive fails its checksum, and nothing changes", badServer.status !== 0 && /a truncated download|has sha256 \S+, not the pinned/.test(badServer.stderr) && fs.readlinkSync(path.join(home, "app", "current")).endsWith(from) && !fs.existsSync(path.join(home, "app", "versions", to)) && cli(["status"]).status === 0, badServer.stderr.trim().split("\n").at(-1));
    }
    const updated = cli(["update", next, "--sha256", sha256(next), "--yes"], { timeout: 600_000 });
    fs.writeFileSync(path.join(scratch, "update.log"), `${updated.stdout}\n${updated.stderr}`);
    check("update installs, switches and restarts", updated.status === 0 && /is up/.test(updated.stdout), updated.stdout.trim().split("\n").slice(-2).join(" | "));
    check("current is the new version, the old one kept", fs.readlinkSync(path.join(home, "app", "current")).endsWith(to) && fs.existsSync(path.join(home, "app", "versions", from)));
    const pid = supervisorPid();
    const argv = pid === null ? "" : fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    check("the running supervisor is the new version's", argv.includes(`${path.sep}versions${path.sep}${to}${path.sep}`));
    const same = openbotsFrom(launcherNow())(["update", next, "--sha256", sha256(next), "--yes"]);
    check("updating to the current version changes nothing", same.status === 0 && /already the current version/.test(same.stdout));
    // A crash leaves the server running: an update (here back to the version before) and its start stop it.
    if (process.platform === "linux") {
      const recorded = () => JSON.parse(fs.readFileSync(path.join(home, "run", "state.json"), "utf8"));
      const [server, supervisor] = [ownProcess(scratch, recorded().t3Pid), ownProcess(scratch, supervisorPid())];
      const killed = signalEach([supervisor].filter((seen) => seen !== null), "SIGKILL").length === 1;
      await sleep(1_000);
      check("a killed supervisor leaves its server running", killed && server !== null && stillRuns(server));
      const back = openbotsFrom(launcherNow())(["update", tarball, "--sha256", sha256(tarball), "--yes"], { timeout: 600_000 });
      const started = openbotsFrom(launcherNow())(["start", "--quiet"]);
      check("an update over it (back to the version before) switches", back.status === 0, `${back.stdout}${back.stderr}`.trim().split("\n").slice(-3).join(" | "));
      check("… and the start after stops that server and comes up", started.status === 0 && server !== null && !stillRuns(server) && recorded().t3Pid !== server.pid, `${started.stdout}${started.stderr}`.trim().split("\n").slice(-3).join(" | "));
    }
  }
}

if (only.has("uninstall") && openbots) {
  const cli = openbotsFrom(launcherNow());
  const removed = cli(["uninstall", "--yes"]);
  fs.writeFileSync(path.join(scratch, "uninstall.log"), `${removed.stdout}\n${removed.stderr}`);
  check("uninstall --yes", removed.status === 0 && /uninstalled/.test(removed.stdout), removed.stdout.trim().split("\n").slice(-1)[0]);
  check("uninstall says it stops OpenBots first", /This stops OpenBots and removes:/.test(removed.stdout), removed.stdout.trim().split("\n")[0]);
  // A question whose input ends (Ctrl-D, a closed pipe) takes its default: never Node's unsettled-await warning.
  check("uninstall never leaves an unsettled question", !/unsettled top-level await/.test(`${removed.stdout}${removed.stderr}`));
  check("the versions and the command are gone", !fs.existsSync(path.join(home, "app")) && !fs.existsSync(path.join(bin, "openbots")));
  check("the data stays", fs.existsSync(path.join(home, "t3")) && fs.existsSync(path.join(home, "config", "install.json")));
  const reinstall = openbots(["setup", "--check"]);
  check("afterwards setup sees nothing installed (a bare npx openbots offers setup)", /not yet \(`openbots setup` installs this copy\)/.test(reinstall.stdout));
  const pid = supervisorPid();
  check("nothing runs after uninstall", pid === null || !alive(pid));
}

if (only.has("installer") && openbots && serverArchive !== null) {
  // Nothing else of this run may hold the ports: the stages before stop theirs, this makes sure.
  openbotsFrom(launcherNow())(["stop"]);
  const installSh = path.join(repoRoot, "install.sh");
  const from = JSON.parse(fs.readFileSync(path.join(pkg, "package.json"), "utf8")).version;
  const [major, minor, patch] = from.split(/[.-]/).map(Number);
  const to = `${major}.${minor}.${patch + 1}-qa.1`;
  // The release site: this tarball as release v<from>, a draft that must never be picked, no stable release yet.
  const site = path.join(scratch, "release-site");
  const publish = (version, bytes, { sum = sha256Bytes(bytes) } = {}) => {
    const dir = path.join(site, "download", `v${version}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `openbots-${version}.tgz`), bytes);
    fs.writeFileSync(path.join(dir, "SHA256SUMS"), `${"0".repeat(64)}  OpenBots-${version}-x86_64.AppImage\n${sum}  openbots-${version}.tgz\n`);
  };
  const ghRelease = (version, id, { draft = false } = {}) => ({ url: `https://api.github.com/repos/hrishikeshmane/open-bots/releases/${id}`, html_url: `https://github.com/hrishikeshmane/open-bots/releases/tag/v${version}`, id, author: { login: "someone", url: "https://api.github.com/users/someone" }, tag_name: `v${version}`, target_commitish: "main", name: `OpenBots ${version}, with a comma`, draft, prerelease: version.includes("-"), assets: [{ url: `https://api.github.com/repos/hrishikeshmane/open-bots/releases/assets/${id}0`, name: `openbots-${version}.tgz` }] });
  const list = (versions) => fs.writeFileSync(path.join(site, "releases.json"), `${JSON.stringify([ghRelease("9.9.9", 9, { draft: true }), ...versions.map((version, index) => ghRelease(version, 100 - index))], null, 2)}\n`);
  fs.mkdirSync(site, { recursive: true });
  const good = fs.readFileSync(tarball);
  publish(from, good);
  list([from]);
  fs.writeFileSync(path.join(site, "latest.json"), "{}\n"); // GitHub's answer with no stable release
  // The pinned Node for this computer, as install.sh picks it, mirrored from a checked download.
  const pins = Object.fromEntries([...fs.readFileSync(installSh, "utf8").matchAll(/^NODE_SHA256_(\w+)="([0-9a-f]{64})"$/gm)].map((match) => [match[1], match[2]]));
  const nodeVersion = /^NODE_VERSION="([^"]+)"$/m.exec(fs.readFileSync(installSh, "utf8"))[1];
  const glibc = process.report?.getReport?.().header?.glibcVersionRuntime ?? null;
  const oldGlibc = glibc !== null && newerVersionOf("2.28", glibc);
  const nodeKey = `${process.platform}_${process.arch}${process.platform === "linux" && process.arch === "x64" && oldGlibc ? "_glibc_217" : ""}`;
  const nodeFile = `node-v${nodeVersion}-${nodeKey.replace(/^(\w+?)_(\w+?)(_glibc_217)?$/, (_, os, arch, old) => `${os}-${arch}${old ? "-glibc-217" : ""}`)}.tar.gz`;
  const nodeCache = path.resolve(values["node-cache"] ?? path.join(checkoutCache, "node-runtime"));
  const cachedNode = path.join(nodeCache, nodeFile);
  if (pins[nodeKey] && !(fs.existsSync(cachedNode) && sha256(cachedNode) === pins[nodeKey])) {
    const url = nodeKey.endsWith("_glibc_217") ? `https://unofficial-builds.nodejs.org/download/release/v${nodeVersion}/${nodeFile}` : `https://nodejs.org/dist/v${nodeVersion}/${nodeFile}`;
    say(`downloading ${url} once into ${nodeCache} (checked against install.sh's pin)`);
    const bytes = await fetch(url).then((response) => (response.ok ? response.arrayBuffer() : null)).catch(() => null);
    if (bytes !== null && sha256Bytes(Buffer.from(bytes)) === pins[nodeKey]) {
      fs.mkdirSync(nodeCache, { recursive: true });
      fs.writeFileSync(cachedNode, Buffer.from(bytes));
    }
  }
  const nodeMirrored = Boolean(pins[nodeKey]) && fs.existsSync(cachedNode) && sha256(cachedNode) === pins[nodeKey];
  check(`the pinned ${nodeFile} for the Node mirror`, nodeMirrored, nodeMirrored ? `sha256 ${pins[nodeKey].slice(0, 12)}…` : `not in ${nodeCache} and not downloadable here`);
  if (nodeMirrored) {
    fs.mkdirSync(path.join(site, "node"), { recursive: true });
    fs.copyFileSync(cachedNode, path.join(site, "node", nodeFile));
  }
  // The site, in its own process (this one blocks in spawnSync while the installer runs).
  const requestsLog = path.join(site, "requests.log");
  const served = spawn(process.execPath, [path.join(repoRoot, "scripts", "qa", "release-server.mjs"), "--dir", site, "--port", String(releasePort)], { stdio: ["ignore", "pipe", "inherit"] });
  const up = await new Promise((resolve) => {
    served.stdout.on("data", (chunk) => String(chunk).includes("listening") && resolve(true));
    served.once("exit", () => resolve(false));
    setTimeout(() => resolve(false), 10_000);
  });
  const base = `http://127.0.0.1:${releasePort}`;
  check(`the release site copy is up on ${base}`, up);
  const requests = () => (fs.existsSync(requestsLog) ? fs.readFileSync(requestsLog, "utf8").trim().split("\n").filter(Boolean) : []);
  /** A throwaway HOME for the installer: its default state dir and command folder, nothing of this shell's. */
  const homeEnv = (dir, extra = {}) => {
    const next = { ...env, ...NO_NETWORK, HOME: dir, OPEN_BOTS_RELEASE_TEST_BASE_URL: base, ...extra };
    for (const name of ["OPEN_BOTS_HOME", "OPEN_BOTS_BIN_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "ZDOTDIR"]) delete next[name];
    return next;
  };
  const ihome = path.join(scratch, "ihome");
  fs.mkdirSync(ihome, { recursive: true });
  const istate = path.join(ihome, ".openbots");
  const ibin = path.join(ihome, ".local", "bin");
  const ienv = homeEnv(ihome);
  const installer = (args, { env: extra = {}, home: dir = ihome, timeout = 600_000 } = {}) => spawnSync("sh", [installSh, ...args], { encoding: "utf8", env: { ...homeEnv(dir), ...extra }, timeout, input: "" });
  const flagsAfter = ["--", ...SETUP_FLAGS.filter((flag) => flag !== "--yes"), "--server-archive", serverArchive];
  const filesUnder = (dir) => {
    const out = [];
    const walk = (at) => {
      for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
        out.push(path.relative(dir, path.join(at, entry.name)));
        if (entry.isDirectory()) walk(path.join(at, entry.name));
      }
    };
    if (fs.existsSync(dir)) walk(dir);
    return out;
  };
  const installed = (cliEnv = ienv, bin = ibin) => (args, options = {}) => spawnSync(path.join(bin, "openbots"), args, { encoding: "utf8", env: cliEnv, timeout: options.timeout ?? 600_000, input: "" });
  const icli = installed();
  const supervisorOf = (state) => {
    try {
      const pid = Number(fs.readFileSync(path.join(state, "run", "supervisor.pid"), "utf8").trim());
      return fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    } catch {
      return "";
    }
  };
  const currentOf = (state) => {
    try {
      return path.basename(fs.readlinkSync(path.join(state, "app", "current")));
    } catch {
      return null;
    }
  };
  /** The launcher's lines without its `[openbots] ` prefix. */
  const linesOf = (text) => text.trim().split("\n").map((line) => line.replace(/^\[openbots\] /, ""));
  const logRun = (name, result) => {
    fs.writeFileSync(path.join(scratch, `installer-${name}.log`), `$ status ${result.status}\n--- stdout\n${result.stdout}\n--- stderr\n${result.stderr}`);
    return result;
  };
  if (up) {
    try {
      // 1. A test override that isn't loopback is refused before anything is asked or written.
      for (const bad of ["http://example.com:80", `https://127.0.0.1:${releasePort}`, `${base}/x`]) {
        const refused = installer(["--dry-run"], { env: { OPEN_BOTS_RELEASE_TEST_BASE_URL: bad } });
        check(`install.sh refuses the override ${bad}`, refused.status === 1 && /^openbots install: OPEN_BOTS_RELEASE_TEST_BASE_URL must be http:\/\/127\.0\.0\.1:<port>/.test(refused.stderr) && refused.stderr.trim().split("\n").length === 1 && filesUnder(ihome).length === 0, refused.stderr.trim());
      }
      // 2. --dry-run: the plan, nothing written, nothing downloaded but the release list.
      const before = requests().length;
      const dry = logRun("dry-run", installer(["--dry-run"]));
      const asked = requests().slice(before);
      check("install.sh --dry-run prints the plan and writes nothing", dry.status === 0 && dry.stdout.includes(`OpenBots ${from} for `) && dry.stdout.includes(`${base}/releases/download/v${from}/openbots-${from}.tgz`) && /nothing is written/.test(dry.stdout) && filesUnder(ihome).length === 0, dry.stdout.trim().split("\n")[0]);
      check("… having asked only for the newest release (none stable: the list, the draft skipped)", asked.join(" | ") === "GET /releases/latest | GET /api/releases?per_page=30" && dry.stdout.includes("the newest prerelease"), asked.join(" | "));
      // … and from the releases feed when the API refuses this address (GitHub's does after 60 questions in an hour).
      const feed = (versions) => fs.writeFileSync(path.join(site, "releases.atom"), `<feed>\n${versions.map((version) => `    <link rel="alternate" type="text/html" href="${base}/releases/tag/v${version}"/>\n`).join("")}</feed>\n`);
      const refusing = path.join(site, "refused.json");
      feed(["9.9.9", from]); // GitHub's feed names a draft's tag too: it has no files
      fs.writeFileSync(refusing, '{"/api/":403}');
      const beforeRefused = requests().length;
      const byFeed = logRun("dry-run-api-refused", installer(["--dry-run"]));
      const askedByFeed = requests().slice(beforeRefused);
      fs.writeFileSync(refusing, '{"/api/":403,"/releases.atom":403}');
      const bothRefused = logRun("dry-run-both-refused", installer(["--dry-run"]));
      fs.rmSync(refusing);
      check("… and with both refused it says to name the version, in one line", bothRefused.status === 1 && bothRefused.stderr.trim().split("\n").length === 1 && /or name the version from \S+: sh -s -- --version X$/.test(bothRefused.stderr.trim()) && filesUnder(ihome).length === 0, bothRefused.stderr.trim());
      check("… or for the releases feed when the list refuses this address", byFeed.status === 0 && byFeed.stdout === dry.stdout && askedByFeed.at(-1) === `HEAD /releases/download/v${from}/openbots-${from}.tgz` && filesUnder(ihome).length === 0, `${byFeed.stdout.trim().split("\n")[0]} ${byFeed.stderr.trim()}`);
      // 3. A tarball that doesn't match SHA256SUMS: refused before anything is unpacked or run.
      const tampered = Buffer.from(good);
      tampered[Math.floor(tampered.length / 2)] ^= 0xff;
      publish(from, tampered, { sum: sha256Bytes(good) });
      const bad = logRun("tampered", installer(["--yes", ...flagsAfter]));
      check("install.sh refuses a tarball that fails SHA256SUMS and leaves nothing behind", bad.status === 1 && /doesn't match the release's SHA256SUMS .*nothing was installed/.test(bad.stderr) && filesUnder(ihome).length === 0, `${bad.stderr.trim().split("\n").at(-1)} | left: ${filesUnder(ihome).join(", ")}`);
      publish(from, good);
      // 4. The first run: installed, set up, running.
      const first = logRun("first", installer(["--yes", ...flagsAfter]));
      check("install.sh (first run) installs and sets up", first.status === 0 && first.stdout.includes(`Installing OpenBots ${from}`) && first.stdout.includes(`checked openbots-${from}.tgz against the release's SHA256SUMS`), first.status === 0 ? first.stdout.split("\n").slice(0, 2).join(" | ") : `${first.stdout}${first.stderr}`.slice(-800));
      const record = (() => {
        try {
          return JSON.parse(fs.readFileSync(path.join(istate, "config", "install.json"), "utf8"));
        } catch {
          return null;
        }
      })();
      check("… into the default state dir and command folder, on the node on PATH", currentOf(istate) === from && fs.existsSync(path.join(ibin, "openbots")) && record !== null && fs.realpathSync(record.nodePath) === fs.realpathSync(process.execPath) && !fs.existsSync(path.join(istate, "node-runtime")), `${currentOf(istate)}, node ${record?.nodePath}`);
      check("… with no staging left", !filesUnder(istate).some((file) => /^\.install-/.test(file)));
      // A first setup fetches no browser: no Bot has its computer on yet, and the Computer tab installs
      // it when one does (setup.mjs setupBrowser). The full report (this run's, when the host needs
      // anything) may say so in one note; it never names a command to run. The short report has no
      // Browser row at all: scripts/qa/first-run-journey.mjs reads that one.
      const browserFiles = filesUnder(istate).filter((file) => file.includes("chrome-headless-shell"));
      const browserRow = first.stdout.split("\n").find((line) => /^\s+\S\s+Browser\s/.test(line)) ?? "";
      check("… and the first setup fetches no browser and names no command for one", first.status === 0 && browserFiles.length === 0 && !/playwright|npx|`/.test(browserRow) && !/playwright|chromium-headless-shell/i.test(`${first.stdout}${first.stderr}`) && (browserRow === "" || /^\s+-\s+Browser\s+not on this computer yet: the Computer tab installs it when a Bot needs one/.test(browserRow)), browserFiles.length ? `fetched: ${browserFiles.slice(0, 2).join(", ")}` : browserRow.trim() || "no Browser row");
      const status = icli(["status", "--json"]);
      const running = (() => {
        try {
          return JSON.parse(status.stdout).running === true;
        } catch {
          return false;
        }
      })();
      check("… and OpenBots is running", running, status.stdout.slice(0, 200));
      // 5. One fake-agent turn through the installed server: this checkout's agent, registered as
      // smoke-fake.mjs --worktree-agent does, with bearers from the installed server's own CLI.
      const turnEnv = { ...process.env, HOME: ihome, OPEN_BOTS_DEV_DIR: istate, OPEN_BOTS_SERVER_HOME: path.join(istate, "t3"), OPEN_BOTS_SERVER_PORT: String(serverPort), OPEN_BOTS_CACHE_DIR: cache };
      // The port under its current name only: smoke-fake refuses the old OPEN_BOTS_T3_PORT (scripts/lib/serverPort.mjs).
      for (const name of ["OPEN_BOTS_T3_PORT", "OPEN_BOTS_HOME", "OPEN_BOTS_T3_HOME"]) delete turnEnv[name];
      const turn = logRun("fake-turn", spawnSync(process.execPath, [path.join(repoRoot, "scripts", "smoke-fake.mjs"), "--worktree-agent", "--port", String(serverPort)], { cwd: repoRoot, encoding: "utf8", env: turnEnv, timeout: 300_000 }));
      check("the installed server answers a fake-agent turn", turn.status === 0 && /"ok": true/.test(turn.stdout), turn.status === 0 ? "" : `${turn.stdout}${turn.stderr}`.slice(-600));
      // 6. `openbots update` with nothing newer: one line, exit 0, nothing downloaded.
      const mark = requests().length;
      const none = logRun("update-none", icli(["update", "--yes"]));
      check("openbots update with nothing newer says so in one line", none.status === 0 && linesOf(none.stdout).join("\n") === `OpenBots ${from} is the newest release: nothing to update` && requests().slice(mark).join(" | ") === "GET /api/releases?per_page=30", `${none.stdout.trim()} ${none.stderr.trim()}`);
      const refusedUpdate = spawnSync(path.join(ibin, "openbots"), ["update", "--yes"], { encoding: "utf8", env: { ...ienv, OPEN_BOTS_RELEASE_TEST_BASE_URL: "http://example.com:80" }, input: "" });
      check("openbots update refuses a test override that isn't loopback (BAD_SETTING)", refusedUpdate.status !== 0 && /must be http:\/\/127\.0\.0\.1:<port>/.test(refusedUpdate.stderr) && /BAD_SETTING/.test(refusedUpdate.stderr), refusedUpdate.stderr.trim().split("\n")[0]);
      // 7. The second run: nothing downloaded, nothing changed, still running the same version.
      const mark2 = requests().length;
      const second = logRun("second", installer(["--yes", ...flagsAfter]));
      const fetched = requests().slice(mark2);
      check("install.sh (second run) checks and changes nothing", second.status === 0 && second.stdout.includes(`OpenBots ${from} is installed in ~/.openbots: checking it`) && /nothing changed/i.test(second.stdout), second.stdout.split("\n").filter((line) => /changed|checking/i.test(line)).join(" | ").slice(0, 300));
      check("… and downloads no package (only the release list)", fetched.length > 0 && !fetched.some((line) => line.includes("/releases/download/")), fetched.join(" | "));
      check("… still running the same version", currentOf(istate) === from && icli(["status"]).status === 0 && supervisorOf(istate).includes(`${path.sep}versions${path.sep}${from}${path.sep}`));
      // 8. A newer release (the same build packed as <to>): a bad SHA256SUMS is refused, then plain update moves to it.
      let next = path.join(scratch, "pack-next", `openbots-${to}.tgz`);
      if (!fs.existsSync(next)) {
        const packed = spawnSync(process.execPath, [path.join(repoRoot, "scripts", "pack.mjs"), "--out", path.join(scratch, "pack-next"), "--version", to], { encoding: "utf8" });
        if (packed.status !== 0) next = null;
      }
      check(`a second release (${to}) to update to`, next !== null);
      if (next !== null) {
        const nextBytes = fs.readFileSync(next);
        publish(to, nextBytes, { sum: "e".repeat(64) });
        list([to, from]);
        const badSum = logRun("update-bad-sum", icli(["update", "--yes"]));
        check("openbots update refuses a tarball that fails the release's SHA256SUMS (HASH_MISMATCH), and nothing changes", badSum.status !== 0 && /HASH_MISMATCH/.test(badSum.stderr) && /not the one the release's SHA256SUMS lists; nothing was installed/.test(badSum.stderr) && currentOf(istate) === from && !fs.existsSync(path.join(istate, "app", "versions", to)), badSum.stderr.trim().split("\n")[0]);
        publish(to, nextBytes);
        // The way up is found through the feed, the list refusing this address: the release is checked the same.
        fs.writeFileSync(refusing, '{"/api/":403,"/releases.atom":403}');
        const stuck = logRun("update-both-refused", icli(["update", "--yes"]));
        check("openbots update with both refused says to name the version, and nothing changes", stuck.status !== 0 && /name the version: `openbots update <version>`/.test(stuck.stderr) && currentOf(istate) === from, stuck.stderr.trim().split("\n")[0]);
        feed(["9.9.9", from, to]);
        fs.writeFileSync(refusing, '{"/api/":403}');
        const upd = logRun("update-up", icli(["update", "--yes"]));
        fs.rmSync(refusing);
        const lines = linesOf(upd.stdout);
        check(`openbots update moves ${from} -> ${to} and says both`, upd.status === 0 && lines.includes(`updating OpenBots ${from} -> ${to}`) && lines.at(-1) === `OpenBots ${from} -> ${to}: ${to} is up (${from} is kept for a rollback)` && currentOf(istate) === to && supervisorOf(istate).includes(`${path.sep}versions${path.sep}${to}${path.sep}`), upd.status === 0 ? lines.at(-1) : `${upd.stdout}${upd.stderr}`.slice(-600));
        const back = logRun("update-back", icli(["update", from, "--yes"]));
        const backLines = linesOf(back.stdout);
        check(`openbots update ${from} goes back and says both`, back.status === 0 && backLines.includes(`updating OpenBots ${to} -> ${from}`) && backLines.at(-1) === `OpenBots ${to} -> ${from}: ${from} is up (${to} is kept for a rollback)` && currentOf(istate) === from && supervisorOf(istate).includes(`${path.sep}versions${path.sep}${from}${path.sep}`), back.status === 0 ? backLines.at(-1) : `${back.stdout}${back.stderr}`.slice(-600));
      }
      icli(["stop"]);
      // 9. No usable node on PATH: the pinned Node from the mirror, checked first, under the state dir.
      if (nodeMirrored) {
        const nhome = path.join(scratch, "nhome");
        fs.mkdirSync(nhome, { recursive: true });
        const noNodePath = [stubBin, "/usr/bin", "/bin"].join(":");
        const hasNode = spawnSync("sh", ["-c", "command -v node"], { env: { PATH: noNodePath } }).status === 0;
        check("the PATH for the private-Node runs has no node", !hasNode);
        const newest = next !== null ? to : from;
        const mirrored = path.join(site, "node", nodeFile);
        fs.writeFileSync(mirrored, Buffer.concat([fs.readFileSync(cachedNode).subarray(0, 4096), Buffer.from("not node")]));
        const badNode = logRun("node-tampered", installer(["--yes", "--no-setup"], { home: nhome, env: { PATH: noNodePath } }));
        check("install.sh refuses a Node download that fails its pinned sha256, and installs nothing", badNode.status === 1 && /the Node download doesn't match its pinned sha256/.test(badNode.stderr) && filesUnder(nhome).length === 0, `${badNode.stderr.trim()} | left: ${filesUnder(nhome).join(", ")}`);
        fs.copyFileSync(cachedNode, mirrored);
        const nstate = path.join(nhome, ".openbots");
        const nodeBin = path.join(nstate, "node-runtime", `v${nodeVersion}`, "bin", "node");
        const viaMirror = logRun("node-private", installer(["--yes", "--no-setup"], { home: nhome, env: { PATH: noNodePath } }));
        const shimText = fs.existsSync(path.join(nhome, ".local", "bin", "openbots")) ? fs.readFileSync(path.join(nhome, ".local", "bin", "openbots"), "utf8") : "";
        check("with no node on PATH install.sh installs the pinned Node under the state dir", viaMirror.status === 0 && fs.existsSync(nodeBin) && viaMirror.stdout.includes(`Node ${nodeVersion} for OpenBots: checked and put in ~/.openbots/node-runtime/v${nodeVersion}`) && requests().includes(`GET /node/${nodeFile}`), `${viaMirror.stdout}${viaMirror.stderr}`.trim().split("\n").slice(-2).join(" | "));
        check("… and the command it writes runs on it", shimText.includes(`node='${nodeBin}'`) && spawnSync(path.join(nhome, ".local", "bin", "openbots"), ["--version"], { encoding: "utf8", env: homeEnv(nhome, { PATH: noNodePath }) }).stdout.trim() === `openbots ${newest}`, shimText.split("\n").find((line) => line.startsWith("node=")));
        // Set up and running on it (the second run finds the install and its Node): the Bots' sandbox may read that Node.
        const ncli = installed(homeEnv(nhome, { PATH: noNodePath }), path.join(nhome, ".local", "bin"));
        const nsetup = logRun("node-setup", installer(["--yes", ...flagsAfter], { home: nhome, env: { PATH: noNodePath } }));
        check("… and OpenBots sets up and runs on it", nsetup.status === 0 && supervisorOf(nstate).startsWith(`${nodeBin}\0`) && ncli(["status"]).status === 0, nsetup.status === 0 ? supervisorOf(nstate).split("\0")[0] : `${nsetup.stdout}${nsetup.stderr}`.slice(-600));
        const botsSettings = (() => {
          try {
            return JSON.parse(fs.readFileSync(path.join(nstate, "claude-bots", "settings.json"), "utf8"));
          } catch {
            return null;
          }
        })();
        const allowRead = botsSettings?.sandbox?.filesystem?.allowRead ?? null;
        if (allowRead !== null) check("… and the Bots' sandbox may read that Node (its prefix is read-allowed)", allowRead.some((entry) => entry === path.dirname(path.dirname(nodeBin)) || entry === fs.realpathSync(path.dirname(path.dirname(nodeBin)))), JSON.stringify(allowRead).slice(0, 300));
        const removed = logRun("node-uninstall", ncli(["uninstall", "--yes"]));
        check("openbots uninstall removes the private Node with the app", removed.status === 0 && !fs.existsSync(path.join(nstate, "node-runtime")) && !fs.existsSync(path.join(nstate, "app")), removed.stdout.trim().split("\n").filter((line) => /node-runtime|removed/.test(line)).join(" | "));
        ncli(["stop"]);
      }
    } finally {
      if (fs.existsSync(path.join(ibin, "openbots"))) icli(["stop"]);
      served.kill("SIGTERM");
    }
  } else {
    served.kill("SIGTERM");
  }
}

// Whatever is still running from this scratch home goes (by the pid it recorded).
const leftover = supervisorPid();
if (leftover !== null && alive(leftover) && openbots) {
  const stopped = openbots(["stop"]);
  if (stopped.status !== 0) check("what still runs is stopped at the end", false, stopped.stderr.trim().split("\n")[0]);
}
say(`${results.filter((result) => result.ok).length}/${results.length} checks passed`);
if (failed || values.keep) say(`scratch kept: ${scratch}`);
else {
  spawnSync("chmod", ["-R", "u+w", scratch]);
  removeState(scratch);
}
process.exit(failed ? 1 : 0);
