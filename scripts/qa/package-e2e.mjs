#!/usr/bin/env node
// The release package end to end, on a throwaway state dir and private ports (never 3773/3774,
// never the dev stack's 4773/4779/5174, never ~/.openbots):
//
//   node scripts/qa/package-e2e.mjs [--tarball T] [--server-archive F] [--scratch DIR] [--ports 4961,5361,4962] [--only a,b] [--keep]
//
// Stages (all by default; `--only` picks some):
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
//             entry removed again (slow: up to ~3 minutes)
//   update    a second release (the same build packed as <v>-qa.1): a damaged --server-archive
//             refuses it and changes nothing; then installed beside, switched to, restarted on, the
//             previous one kept
//   uninstall removes the command and the versions, keeps the state dir
// A stand-in `claude` is first on PATH: no real provider is ever run.
// Without --tarball it packs first (`node scripts/pack.mjs`). The scratch dir is removed at the
// end unless --keep (or a failure, which keeps it and says where).
import { spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { SERVER_ENV } from "../../apps/openbots/src/runtime.mjs";
import { repoRoot } from "../lib/common.mjs";

const { values } = parseArgs({
  options: {
    tarball: { type: "string" },
    "server-archive": { type: "string" },
    scratch: { type: "string" },
    ports: { type: "string", default: "4961,5361,4962" },
    only: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
const STAGES = ["sums", "suite", "server", "lifecycle", "setup", "run", "cron", "update", "uninstall"];
const only = values.only ? new Set(values.only.split(",")) : new Set(STAGES);
for (const stage of only) if (!STAGES.includes(stage)) throw new Error(`unknown stage ${stage}; one of ${STAGES.join(", ")}`);
// The pinned server (docs/hld/t3-runtime-fetch.md): every stage that runs the install needs its runtime.
const repoPin = JSON.parse(fs.readFileSync(path.join(repoRoot, "t3-pin.json"), "utf8"));
if (["lifecycle", "setup", "run", "cron", "update", "uninstall"].some((stage) => only.has(stage))) only.add("server");
const [serverPort, webPort, controlPort] = values.ports.split(",").map(Number);
for (const port of [serverPort, webPort, controlPort]) {
  if (!Number.isInteger(port) || [3773, 3774, 4773, 4779, 5174].includes(port)) throw new Error(`refusing port ${port}: pick private ports`);
}

const scratch = path.resolve(values.scratch ?? fs.mkdtempSync(path.join(os.tmpdir(), "openbots-pkg-")));
fs.mkdirSync(scratch, { recursive: true });
const say = (message) => process.stdout.write(`[package-e2e] ${message}\n`);
const results = [];
let failed = false;
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  if (!ok) failed = true;
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
};
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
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
  // The checkout's other dirs the tests read (dev-only cases start a stand-in Vite in apps/bot-web).
  for (const dir of ["packages", "vendor", "scripts", path.join("apps", "bot-web")]) fs.symlinkSync(path.join(repoRoot, dir), path.join(layout, dir));
  fs.cpSync(path.join(repoRoot, "apps", "openbots", "test"), path.join(pkg, "test"), { recursive: true });
  fs.symlinkSync(path.join(repoRoot, "apps", "openbots", "node_modules"), path.join(pkg, "node_modules"));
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
  if (/^(OPEN_BOTS_DEV_DIR|OPEN_BOTS_SERVER_HOME|OPEN_BOTS_T3_HOME|OPEN_BOTS_SERVER_ARCHIVE|CLAUDE_|ANTHROPIC_|AWS_|CLOUD_ML_)/.test(name)) delete env[name];
}
/** Every download refused (Node's fetch through a proxy that isn't there), loopback still direct. */
const NO_NETWORK = { NODE_USE_ENV_PROXY: "1", HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost,::1" };
const openbotsFrom = (launcher) => (args, options = {}) =>
  spawnSync(process.execPath, [launcher, ...args], { encoding: "utf8", env: { ...env, ...options.env }, timeout: options.timeout ?? 240_000, input: options.input ?? "" });
let openbots = null;
if (["lifecycle", "setup", "run", "cron", "update", "uninstall"].some((stage) => only.has(stage))) {
  fs.mkdirSync(install, { recursive: true });
  const npm = spawnSync("npm", ["install", "--prefix", install, "--no-audit", "--no-fund", "--prefer-offline", "--loglevel=warn", tarball], { encoding: "utf8" });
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
    const flags = ["setup", "--yes", "--no-apps"];
    const damaged = openbots([...flags, "--server-archive", damagedArchive], { env: NO_NETWORK });
    check("setup with a truncated archive installs no server", damaged.status !== 0 && /^\[openbots\] error: The server couldn't be installed: .*a truncated download[^\n]*\n\[openbots\] SETUP_FAILED: /m.test(damaged.stderr) && runtimes().length === 0 && cachedServer().length === 0, damaged.stderr.trim().split("\n")[0]?.slice(0, 200) ?? `${damaged.stdout}`.slice(-300));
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
    const checkOnly = openbots(["setup", "--check"], { env: NO_NETWORK });
    check("setup --check sees the server", /✓ Server\s/.test(checkOnly.stdout));
    openbots(["stop"]);
  }
  if (!sourceOk || runtimes().length === 0) for (const stage of ["lifecycle", "setup", "run", "cron", "update", "uninstall"]) only.delete(stage);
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
  const flags = ["setup", "--yes", "--no-apps"];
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
  if (pid !== null) process.kill(pid, "SIGKILL");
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
      process.kill(pid, "SIGKILL");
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
    const fromNpm = cli(["update", "--yes"]);
    check("update with no release refuses npm until the package is published", fromNpm.status !== 0 && /Updates from npm will be enabled once the package is published/.test(fromNpm.stderr));
    const wrongSum = cli(["update", next, "--sha256", "0".repeat(64), "--yes"]);
    check("update refuses a release whose sha256 isn't the one given", wrongSum.status !== 0 && /not the --sha256 given/.test(wrongSum.stderr));
    if (damagedArchive !== null) {
      const badServer = cli(["update", next, "--sha256", sha256(next), "--server-archive", damagedArchive, "--yes"], { env: NO_NETWORK });
      check("update refuses a release whose server archive fails its checksum, and nothing changes", badServer.status !== 0 && /a truncated download/.test(badServer.stderr) && fs.readlinkSync(path.join(home, "app", "current")).endsWith(from) && !fs.existsSync(path.join(home, "app", "versions", to)) && cli(["status"]).status === 0, badServer.stderr.trim().split("\n").at(-1));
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
  }
}

if (only.has("uninstall") && openbots) {
  const cli = openbotsFrom(launcherNow());
  const removed = cli(["uninstall", "--yes"]);
  fs.writeFileSync(path.join(scratch, "uninstall.log"), `${removed.stdout}\n${removed.stderr}`);
  check("uninstall --yes", removed.status === 0 && /uninstalled/.test(removed.stdout), removed.stdout.trim().split("\n").slice(-1)[0]);
  check("the versions and the command are gone", !fs.existsSync(path.join(home, "app")) && !fs.existsSync(path.join(bin, "openbots")));
  check("the data stays", fs.existsSync(path.join(home, "t3")) && fs.existsSync(path.join(home, "config", "install.json")));
  const reinstall = openbots(["setup", "--check"]);
  check("afterwards setup sees nothing installed (a bare npx openbots offers setup)", /not yet \(`openbots setup` installs this copy\)/.test(reinstall.stdout));
  const pid = supervisorPid();
  check("nothing runs after uninstall", pid === null || !alive(pid));
}

// Whatever is still running from this scratch home goes (by the pid it recorded).
const leftover = supervisorPid();
if (leftover !== null && alive(leftover) && openbots) openbots(["stop"]);
say(`${results.filter((result) => result.ok).length}/${results.length} checks passed`);
if (failed || values.keep) say(`scratch kept: ${scratch}`);
else {
  spawnSync("chmod", ["-R", "u+w", scratch]);
  fs.rmSync(scratch, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
