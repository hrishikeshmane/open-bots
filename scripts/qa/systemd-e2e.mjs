#!/usr/bin/env node
// Always on against a REAL systemd user manager, on a throwaway CI runner only
// (.github/workflows/always-on.yml):
//
//   node scripts/qa/systemd-e2e.mjs --on-a-throwaway-runner --tarball openbots-<version>.tgz
//        [--artifacts-dir DIR] [--user NAME] [--release-port 8640] [--server-archive F]
//
// It refuses to run unless GITHUB_ACTIONS=true AND --on-a-throwaway-runner is given: it creates a
// user, turns on lingering for it and restarts that user's service manager, which no developer's
// computer should have done to it by a test.
//
// The shape: a fresh user (`sudo useradd -m`; its home is the scratch home, and its own user
// manager reads its ~/.config/systemd/user), lingering on (`sudo loginctl enable-linger`), then
// every OpenBots command runs AS that user with a clean environment (`sudo -u <user> env -i HOME=…
// XDG_RUNTIME_DIR=/run/user/<uid> …`: no CI, no OPEN_BOTS_DEV_DIR, so setup's default sees a real
// install, apps/openbots/src/service.mjs defaultServiceRefusal). OpenBots is installed the way a
// person does: install.sh against a copy of the release site on 127.0.0.1 (release-server.mjs, as
// package-e2e's installer stage), WITHOUT --no-service: setup's default turns always-on on (D64).
// Root (sudo) is used only for what the computer itself would do: make the user, restart its user
// manager cold (the nearest thing to a reboot a runner allows), read who listens where.
//
// What it shows, each as a check:
//   1. systemd is PID 1 and the user's own manager runs (else it says what is missing, and stops)
//   2. install.sh + setup's default: the unit is written, enabled and active
//   3. it answers on loopback, and every socket the user listens on is loopback
//   4. the supervisor setup started is killed by its PID: the unit brings OpenBots back (Restart=always)
//   5. … the supervisor the unit now runs is killed: back again; the unit's own process killed: back again
//   6. `openbots stop`: it stops, and stays stopped (nothing running, nothing listening, still enabled)
//   7. the user manager is stopped and started cold: OpenBots starts again by itself
//   8. a stop that really fails: the server's log folder is on a filesystem that is frozen (fsfreeze),
//      so a thread of it waits in the kernel and outlives SIGKILL. `stop`, `uninstall --purge` and
//      `reset` exit 1 with SERVER_NOT_STOPPED and delete nothing; after the thaw each works
//   9. `openbots uninstall --yes`: the unit file and its link are gone, nothing is enabled, nothing
//      runs, nothing listens, no crontab; a second cold start of the user manager starts nothing
// No provider: a stand-in `claude` that knows only --version is first on the user's PATH.
import "../lib/privateHome.mjs";

import { spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { cachedArchive, serverArchivePin } from "../../apps/openbots/src/serverFetch.mjs";
import { repoRoot } from "../lib/common.mjs";

const { values } = parseArgs({
  options: {
    "on-a-throwaway-runner": { type: "boolean", default: false },
    tarball: { type: "string" },
    "artifacts-dir": { type: "string", default: "systemd-e2e" },
    user: { type: "string", default: "obsystemd" },
    "release-port": { type: "string", default: "8640" },
    "server-archive": { type: "string" },
  },
});

/** Why this may not run here, or null: only a GitHub runner, and only when asked in so many words. */
function refusal(env = process.env, flag = values["on-a-throwaway-runner"], platform = process.platform) {
  if (env.GITHUB_ACTIONS !== "true") return "this makes a user and restarts its service manager: it runs only on a throwaway GitHub runner (GITHUB_ACTIONS=true)";
  if (!flag) return "pass --on-a-throwaway-runner to say this machine is a throwaway runner";
  if (platform !== "linux") return `systemd is Linux only, not ${platform}`;
  return null;
}
const refused = refusal();
if (refused !== null) {
  process.stderr.write(`systemd-e2e: refusing: ${refused}\n`);
  process.exit(2);
}
if (!values.tarball || !fs.existsSync(values.tarball)) throw new Error("--tarball openbots-<version>.tgz is required");
const user = values.user;
if (!/^[a-z][a-z0-9-]{2,30}$/.test(user)) throw new Error(`--user ${user} isn't a plain user name`);
const releasePort = Number(values["release-port"]);
if (!Number.isInteger(releasePort) || [3773, 3774].includes(releasePort)) throw new Error(`--release-port ${values["release-port"]} isn't a private port`);

const artifacts = path.resolve(values["artifacts-dir"]);
fs.mkdirSync(artifacts, { recursive: true });
const transcript = path.join(artifacts, "transcript.log");
fs.writeFileSync(transcript, "");
const say = (message) => {
  process.stdout.write(`[systemd-e2e] ${message}\n`);
  fs.appendFileSync(transcript, `${message}\n`);
};
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok) });
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
  return Boolean(ok);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const firstLines = (text, count = 3) => String(text).trim().split("\n").slice(0, count).join(" | ").slice(0, 400);
const lastLines = (text, count = 3) => String(text).trim().split("\n").slice(-count).join(" | ").slice(0, 400);

/** A command as the runner's user, its output kept in the transcript. */
function run(command, args, { input = "", timeout = 120_000, quiet = false } = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", input, timeout, cwd: "/" });
  const out = { status: result.error ? null : result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? result.error?.message ?? "" };
  if (!quiet) fs.appendFileSync(transcript, `$ ${[command, ...args].join(" ")}  (exit ${out.status})\n${out.stdout}${out.stderr}`.replace(/\n?$/, "\n"));
  return out;
}
const sudo = (args, options) => run("sudo", ["-n", ...args], options);

// 1. The service manager: systemd as PID 1, before anything is changed.
const pid1 = fs.readFileSync("/proc/1/comm", "utf8").trim();
const systemdVersion = run("systemctl", ["--version"]).stdout.split("\n")[0];
say(`PID 1 is ${pid1}; ${systemdVersion}; ${os.release()}`);
if (!check("systemd is PID 1", pid1 === "systemd", pid1)) {
  say("what would be needed: a runner whose PID 1 is systemd (a GitHub-hosted Ubuntu VM is; a container job isn't)");
  process.exit(1);
}
check("this runner can use sudo without a password", sudo(["true"]).status === 0);

// The user, its lingering and its own user manager.
const exists = run("id", ["-u", user], { quiet: true }).status === 0;
if (!exists) check(`a fresh user ${user} (sudo useradd -m)`, sudo(["useradd", "-m", "-s", "/bin/bash", user]).status === 0);
else say(`user ${user} exists already: using it`);
const uid = Number(run("id", ["-u", user]).stdout.trim());
const home = run("getent", ["passwd", user]).stdout.split(":")[5];
check(`${user} has uid ${uid} and a home of its own`, Number.isInteger(uid) && uid >= 1000 && typeof home === "string" && home.startsWith("/home/"), home);
sudo(["loginctl", "enable-linger", user]);
const managerUnit = `user@${uid}.service`;
const runtimeDir = `/run/user/${uid}`;
async function managerUp(timeoutMs = 60_000) {
  for (const by = Date.now() + timeoutMs; Date.now() < by; await sleep(500)) {
    if (run("systemctl", ["is-active", managerUnit], { quiet: true }).stdout.trim() === "active" && sudo(["test", "-S", `${runtimeDir}/bus`], { quiet: true }).status === 0) return true;
  }
  return false;
}
const lingerLine = run("loginctl", ["show-user", String(uid), "--property=Linger"]).stdout.trim();
const managerRuns = await managerUp();
check(`lingering is on for ${user} and its user manager (${managerUnit}) runs`, lingerLine === "Linger=yes" && managerRuns, `${lingerLine}; ${run("systemctl", ["is-active", managerUnit], { quiet: true }).stdout.trim()}`);
if (!managerRuns) {
  say(`systemctl status ${managerUnit}:\n${run("systemctl", ["status", "--no-pager", managerUnit]).stdout}`);
  say(`journal:\n${sudo(["journalctl", "--no-pager", "-n", "60", "-u", managerUnit]).stdout}`);
  say("what would be needed: logind's lingering (systemd-logind running, `loginctl enable-linger` allowed) and a user@.service that starts, so `systemctl --user` reaches a manager");
  process.exit(1);
}

// What the user runs with: nothing of this shell's, as at a fresh login.
const scratch = fs.mkdtempSync(path.join("/tmp", "openbots-systemd-"));
fs.chmodSync(scratch, 0o755);
const stubBin = path.join(scratch, "stub-bin");
fs.mkdirSync(stubBin, { mode: 0o755 });
fs.writeFileSync(path.join(stubBin, "claude"), '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.1.296 (Claude Code)"; exit 0; fi\necho "stand-in claude: no provider in this test" >&2\nexit 1\n', { mode: 0o755 });
const userPath = [stubBin, path.join(home, ".local", "bin"), path.dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"].join(":");
const userEnv = { HOME: home, USER: user, LOGNAME: user, SHELL: "/bin/bash", LANG: "C.UTF-8", NO_COLOR: "1", PATH: userPath, XDG_RUNTIME_DIR: runtimeDir, DBUS_SESSION_BUS_ADDRESS: `unix:path=${runtimeDir}/bus` };
/** A command as the test user, in a clean environment (`env -i`), from `/`. */
const asUser = (command, args, { env = {}, ...options } = {}) => sudo(["-u", user, "--", "env", "-i", ...Object.entries({ ...userEnv, ...env }).map(([name, value]) => `${name}=${value}`), command, ...args], options);
const userCtl = (args, options) => asUser("systemctl", ["--user", ...args], options);
const openbotsCmd = path.join(home, ".local", "bin", "openbots");
const openbots = (args, options) => asUser(openbotsCmd, args, { timeout: 300_000, ...options });
check(`systemctl --user reaches ${user}'s own manager`, userCtl(["show-environment"]).status === 0 && userCtl(["is-system-running"]).stdout.trim() !== "offline", userCtl(["is-system-running"], { quiet: true }).stdout.trim());

// The release site: the tarball as release v<version> on 127.0.0.1 (package-e2e's installer stage's shape).
const tarball = path.resolve(values.tarball);
const version = /openbots-(.+)\.tgz$/.exec(path.basename(tarball))?.[1];
if (!version) throw new Error(`${tarball} isn't an openbots-<version>.tgz`);
const site = path.join(scratch, "release-site");
const download = path.join(site, "download", `v${version}`);
fs.mkdirSync(download, { recursive: true });
const bytes = fs.readFileSync(tarball);
fs.writeFileSync(path.join(download, `openbots-${version}.tgz`), bytes);
fs.writeFileSync(path.join(download, "SHA256SUMS"), `${sha256(bytes)}  openbots-${version}.tgz\n`);
const release = { url: "https://api.github.com/repos/hrishikeshmane/open-bots/releases/1", html_url: `https://github.com/hrishikeshmane/open-bots/releases/tag/v${version}`, id: 1, tag_name: `v${version}`, name: `OpenBots ${version}`, draft: false, prerelease: version.includes("-"), assets: [{ name: `openbots-${version}.tgz` }] };
fs.writeFileSync(path.join(site, "releases.json"), `${JSON.stringify([release], null, 2)}\n`);
fs.writeFileSync(path.join(site, "latest.json"), version.includes("-") ? "{}\n" : `${JSON.stringify(release)}\n`);
// The pinned chat server, as a local file: setup installs it with no download (as package-e2e).
const want = serverArchivePin(JSON.parse(fs.readFileSync(path.join(repoRoot, "t3-pin.json"), "utf8")));
const archiveSource = values["server-archive"] ? path.resolve(values["server-archive"]) : cachedArchive(want);
const archiveOk = fs.existsSync(archiveSource) && sha256(fs.readFileSync(archiveSource)) === want.sha256;
check(`a local copy of the pinned ${want.name}`, archiveOk, archiveSource);
if (!archiveOk) process.exit(1);
const archive = path.join(scratch, want.name);
fs.copyFileSync(archiveSource, archive);
fs.chmodSync(archive, 0o644);
const installSh = path.join(scratch, "install.sh");
fs.copyFileSync(path.join(repoRoot, "install.sh"), installSh);
fs.chmodSync(installSh, 0o644);
fs.chmodSync(site, 0o755);

const served = spawn(process.execPath, [path.join(repoRoot, "scripts", "qa", "release-server.mjs"), "--dir", site, "--port", String(releasePort)], { stdio: ["ignore", "pipe", "inherit"] });
const siteUp = await new Promise((resolve) => {
  served.stdout.on("data", (chunk) => String(chunk).includes("listening") && resolve(true));
  served.once("exit", () => resolve(false));
  setTimeout(() => resolve(false), 10_000);
});
const base = `http://127.0.0.1:${releasePort}`;
check(`the release site copy is up on ${base}`, siteUp);

// What the user's processes and sockets are, read from outside (ps and ss see every user's).
/** The test user's processes: `{ pid, ppid, cgroup, args }`, the user manager's own left out. */
function userProcesses() {
  // One -o per column: procps-ng 3.3 reads "pid=,ppid=,…" as one pid column (scripts/lib/processTree.mjs).
  const listed = run("ps", ["-u", String(uid), "-o", "pid=", "-o", "ppid=", "-o", "cgroup:512=", "-o", "args:512="], { quiet: true });
  return listed.stdout
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line))
    .filter(Boolean)
    .map(([, pid, ppid, cgroup, args]) => ({ pid: Number(pid), ppid: Number(ppid), cgroup, args }))
    .filter((proc) => !/\/init\.scope$/.test(proc.cgroup) && !/^\(sd-pam\)/.test(proc.args) && !/dbus-(daemon|broker)/.test(proc.args));
}
/** Processes of OpenBots: anything of the user's running from its install or state dir, or Node. */
const openbotsProcesses = () => userProcesses().filter((proc) => proc.args.includes(`${home}/.openbots`) || /(^|\/)node(\s|$)/.test(proc.args));
/** Every socket the test user listens on (TCP and UDP), from `ss -e` (uid:<n>). */
function userListeners() {
  const out = [];
  for (const [proto, flag] of [["tcp", "-ltnHe"], ["udp", "-lunHe"]]) {
    for (const line of sudo(["ss", flag], { quiet: true }).stdout.split("\n")) {
      if (!new RegExp(`\\buid:${uid}\\b`).test(line)) continue;
      const local = line.trim().split(/\s+/)[3];
      if (local) out.push({ proto, local });
    }
  }
  return out;
}
const loopback = (local) => {
  const host = local.replace(/:(\d+|\*)$/, "").replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  return /^127\.\d+\.\d+\.\d+$/.test(host) || host === "::1" || /^::ffff:127\./.test(host);
};
const describeListeners = (list) => list.map((entry) => `${entry.proto} ${entry.local}`).join(", ") || "none";
const unitPath = path.join(home, ".config", "systemd", "user", "openbots.service");
const wantsPath = path.join(home, ".config", "systemd", "user", "default.target.wants", "openbots.service");
const userTest = (flag, file) => asUser("test", [flag, file], { quiet: true }).status === 0;
const unitShow = () => {
  const shown = userCtl(["show", "openbots.service", "-p", "ActiveState,SubState,MainPID,NRestarts,UnitFileState,LoadState"], { quiet: true }).stdout;
  return Object.fromEntries(shown.trim().split("\n").filter((line) => line.includes("=")).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
};
const supervisorPid = () => Number(asUser("cat", [path.join(home, ".openbots", "run", "supervisor.pid")], { quiet: true }).stdout.trim()) || null;
const statusJson = () => {
  try {
    return JSON.parse(openbots(["status", "--json"], { quiet: true, timeout: 60_000 }).stdout);
  } catch {
    return null;
  }
};
/** Each of the install's three ports answers over HTTP on 127.0.0.1: the web app with its page. */
async function answers() {
  const ports = statusJson()?.ports?.recorded;
  if (!ports) return { ok: false, detail: "no recorded ports" };
  const get = async (port, pathname) => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}${pathname}`, { signal: AbortSignal.timeout(10_000) });
      return { status: response.status, text: await response.text() };
    } catch (error) {
      return { status: null, text: error.message };
    }
  };
  const [web, server, control] = [await get(ports.web, "/"), await get(ports.t3, "/"), await get(ports.control, "/v1/health")];
  const ok = web.status === 200 && /<html/i.test(web.text) && server.status !== null && control.status !== null;
  return { ok, ports, detail: `web :${ports.web} ${web.status}, server :${ports.t3} ${server.status}, launcher API :${ports.control} ${control.status}` };
}
/** Up and answering, every listening socket loopback, and the supervisor run by the unit (its cgroup). */
async function upUnderUnit(what, { previous = null, timeoutMs = 180_000 } = {}) {
  let last = "";
  for (const by = Date.now() + timeoutMs; Date.now() < by; await sleep(2_000)) {
    const pid = supervisorPid();
    const proc = pid ? userProcesses().find((each) => each.pid === pid) : null;
    const shown = unitShow();
    last = `supervisor ${pid ?? "none"} (${proc?.cgroup ?? "not running"}), unit ${shown.ActiveState}/${shown.SubState} main ${shown.MainPID} restarts ${shown.NRestarts}`;
    if (!proc || pid === previous || !proc.cgroup.endsWith("/openbots.service") || shown.ActiveState !== "active" || statusJson()?.running !== true) continue;
    const answered = await answers();
    if (!answered.ok) {
      last += `; ${answered.detail}`;
      continue;
    }
    const listeners = userListeners();
    check(`${what}: OpenBots is up under the unit and answers on loopback`, true, `${last}; ${answered.detail}`);
    check(`${what}: every socket it listens on is loopback`, listeners.length > 0 && listeners.every((entry) => loopback(entry.local)) && [answered.ports.web, answered.ports.t3, answered.ports.control].every((port) => listeners.some((entry) => entry.local.endsWith(`:${port}`))), describeListeners(listeners));
    return { pid, main: Number(shown.MainPID), restarts: Number(shown.NRestarts) };
  }
  check(`${what}: OpenBots is up under the unit and answers on loopback`, false, last);
  return null;
}
/** Kills `pid` of the test user with SIGKILL, after saying what it is (by its PID only). */
function killByPid(pid, what) {
  const shown = run("ps", ["-o", "pid,ppid,pgid,cmd", "-p", String(pid)]).stdout.trim().split("\n").slice(-1)[0] ?? "";
  say(`killing ${what}: ${shown}`);
  return asUser("kill", ["-KILL", String(pid)]).status === 0;
}
/** Nothing of OpenBots runs and nothing of the user listens. */
const quiet = () => ({ procs: openbotsProcesses(), listeners: userListeners() });
const quietWords = ({ procs, listeners }) => `processes: ${procs.map((proc) => `${proc.pid} ${proc.args.slice(0, 80)}`).join("; ") || "none"}; listening: ${describeListeners(listeners)}`;
async function untilQuiet(timeoutMs = 60_000) {
  let now = quiet();
  for (const by = Date.now() + timeoutMs; Date.now() < by && (now.procs.length > 0 || now.listeners.length > 0); await sleep(1_000)) now = quiet();
  return now;
}

const held = path.join(scratch, "held");
let frozen = false;
const thaw = () => {
  if (!frozen) return true;
  frozen = false;
  return sudo(["fsfreeze", "--unfreeze", held]).status === 0;
};
/** The threads of `pid` as root sees them: `{ state, files }` (files: what of the user's, or of the frozen filesystem, it has open). */
function threadsOf(pid) {
  const listed = sudo(["sh", "-c", 'for t in /proc/"$1"/task/*; do s=$(sed "s/^.*) //" "$t/stat" 2>/dev/null | cut -d" " -f1); [ -n "$s" ] && echo "$s" $(for f in "$t"/fd/*; do readlink "$f" 2>/dev/null; done | grep -E "^($2|$3)/" | sort -u); done; true', "sh", String(pid), home, held], { quiet: true });
  return listed.stdout.split("\n").filter(Boolean).map((line) => ({ state: line[0], files: line.split(" ").slice(1) }));
}
const openIn = (threads) => [...new Set(threads.flatMap((each) => each.files))];
/** Every file, folder and link of the install with its hash, but what a stop itself may write. */
const everyFile = () => sudo(["sh", "-c", 'cd "$1" && { find . -type f -exec sha256sum {} +; find . -type d -o -type l; } | grep -vE " ?\\./run/(stopped|left\\.json|[^/]*\\.lock)" | sort', "sh", path.join(home, ".openbots")], { quiet: true }).stdout;

/**
 * A stop that fails for real. The server's log folder moves to a small filesystem of its own, which
 * is then frozen: a write to it waits in the kernel, uninterruptible, so the server's thread that
 * makes it outlives SIGKILL and the process stays, with the files it has open, until the thaw. (The chats'
 * database it closes itself on SIGTERM, before that thread is waited for: seen on a runner.)
 */
async function heldServer() {
  const t3Home = path.join(home, ".openbots", "t3");
  const logs = path.join(t3Home, "userdata", "logs");
  const image = path.join(scratch, "held.img");
  check("[held] OpenBots is stopped to move its server's log folder", openbots(["stop"]).status === 0);
  const made = [["truncate", "-s", "64M", image], ["mkfs.ext4", "-q", image], ["mkdir", held], ["mount", "-o", "loop", image, held], ["chown", `${user}:`, held]].every((args) => sudo(args).status === 0);
  const moved = made && asUser("sh", ["-c", 'cp -R "$1" "$2/logs" && mv "$1" "$1.before" && ln -s "$2/logs" "$1"', "sh", logs, held]).status === 0;
  if (!check("[held] the log folder is on a filesystem of its own", moved)) throw new Error("no filesystem to freeze");
  check("[held] openbots start", openbots(["start", "--quiet"]).status === 0);
  const up = await upUnderUnit("[held] started again");
  if (up === null) throw new Error("not up on the moved log folder");
  const server = Number(statusJson()?.state?.t3Pid);
  const { ports } = await answers();
  try {
    frozen = sudo(["fsfreeze", "--freeze", held]).status === 0;
    check("[held] that filesystem is frozen", frozen);
    let threads = [];
    // Each request is traced to the log folder within a second or so.
    for (const by = Date.now() + 60_000; Date.now() < by && !threads.some((each) => each.state === "D"); await sleep(1_000)) {
      await fetch(`http://127.0.0.1:${ports.t3}/`, { signal: AbortSignal.timeout(2_000) }).then((response) => response.text()).catch(() => {});
      threads = threadsOf(server);
    }
    if (!check("[held] a thread of the real server waits in the kernel (state D)", threads.some((each) => each.state === "D"), `pid ${server}: ${threads.map((each) => each.state).join("")}`)) return;

    check("[held] (witness) it has the chats' database open", openIn(threads).some((file) => file.endsWith("/statev2.sqlite")));
    const from = Date.now();
    const stopped = openbots(["stop", "--verbose"], { timeout: 600_000 });
    check("[held] openbots stop exits 1 with SERVER_NOT_STOPPED and names the server", stopped.status === 1 && /\(SERVER_NOT_STOPPED\)/.test(stopped.stderr) && new RegExp(`pid [\\d, ]*\\b${server}\\b`).test(stopped.stderr) && !/OpenBots stopped/.test(stopped.stdout), `after ${Math.round((Date.now() - from) / 1000)} s: ${lastLines(`${stopped.stdout}${stopped.stderr}`)}`);
    const after = threadsOf(server);
    check("[held] … after SIGKILL that server is still there, with files open", after.some((each) => each.state === "D" && each.files.length > 0), `threads ${after.map((each) => each.state).join("") || "none"}; open: ${openIn(after).map((file) => file.replace(home, "~").replace(held, "<frozen>")).join(", ") || "none"}`);

    const before = everyFile();
    check("[held] (witness) the chats are among the files compared", before.split("\n").length > 50 && /statev2\.sqlite$/m.test(before), `${before.split("\n").length} lines`);
    for (const [args, not] of [[["uninstall", "--yes"], "nothing was removed"], [["uninstall", "--yes", "--purge"], "nothing was removed"], [["reset", "--confirm", t3Home], "nothing was deleted"]]) {
      const refused = openbots(args, { timeout: 600_000 });
      check(`[held] openbots ${args.slice(0, 1).concat(args.includes("--purge") ? "--purge" : []).join(" ")} exits 1: ${not}`, refused.status === 1 && refused.stderr.includes(not) && /\(SERVER_NOT_STOPPED\)/.test(refused.stderr), lastLines(refused.stderr, 2));
      check("[held] … and every file is as it was, the command and the unit too", everyFile() === before && userTest("-x", openbotsCmd) && userTest("-e", unitPath));
    }
    const again = openbots(["start"], { timeout: 600_000 });
    check("[held] openbots start starts no second one", again.status === 1 && /\(SERVER_NOT_STOPPED\)/.test(again.stderr) && openbotsProcesses().filter((proc) => / serve --host /.test(proc.args)).every((proc) => proc.pid === server), lastLines(`${again.stdout}${again.stderr}`, 2));
  } finally {
    check("[held] the filesystem is thawed", thaw());
  }
  const now = openbots(["stop"], { timeout: 600_000 });
  check("[held] once it can end, openbots stop exits 0", now.status === 0, lastLines(`${now.stdout}${now.stderr}`, 2));
  const calm = await untilQuiet();
  check("[held] … nothing of OpenBots runs and nothing listens", calm.procs.length === 0 && calm.listeners.length === 0, quietWords(calm));
  const reset = openbots(["reset", "--confirm", t3Home]);
  check("[held] … and openbots reset deletes the chats", reset.status === 0 && !userTest("-e", t3Home), lastLines(`${reset.stdout}${reset.stderr}`, 2));
  sudo(["umount", held]);
  check("[held] openbots start after the reset", openbots(["start", "--quiet"]).status === 0 && (await upUnderUnit("[held] after the reset")) !== null);
}

let failedEarly = false;
try {
  // 2. Installed the way a person does: install.sh, which hands over to setup; setup's default
  // installs the service (no --no-service), in this user's own ~/.config/systemd/user.
  const installed = asUser("sh", [installSh, "--yes", "--", "--url", "none", "--no-apps", "--server-archive", archive], { env: { OPEN_BOTS_RELEASE_TEST_BASE_URL: base }, timeout: 900_000 });
  fs.writeFileSync(path.join(artifacts, "install.log"), `$ exit ${installed.status}\n--- stdout\n${installed.stdout}\n--- stderr\n${installed.stderr}`);
  if (!check("install.sh installs and sets up, as the user", installed.status === 0 && installed.stdout.includes(`Installing OpenBots ${version}`), installed.status === 0 ? firstLines(installed.stdout, 1) : lastLines(`${installed.stdout}${installed.stderr}`, 6))) throw new Error("install failed");
  const runningLine = installed.stdout.split("\n").find((line) => /Running\s/.test(line)) ?? "";
  check("setup says it starts by itself after a restart (always on by default, no questions)", /starts by itself after a restart/.test(runningLine) && !/\?\s*\[/.test(installed.stdout), runningLine.trim());
  const unitText = asUser("cat", [unitPath], { quiet: true }).stdout;
  fs.writeFileSync(path.join(artifacts, "openbots.service"), unitText.replaceAll(home, "<home>"));
  check("the unit is in the user's own ~/.config/systemd/user, with Restart=always", /^ExecStart=.*\/\.openbots\/app\/current\/bin\/openbots\.mjs run$/m.test(unitText) && /^Restart=always$/m.test(unitText) && /^WantedBy=default\.target$/m.test(unitText), unitPath.replace(home, "~"));
  const enabled = userCtl(["is-enabled", "openbots.service"]).stdout.trim();
  check("systemd reads it as enabled (linked from default.target.wants) and active", enabled === "enabled" && userTest("-L", wantsPath) && unitShow().ActiveState === "active", `is-enabled ${enabled}, ${JSON.stringify(unitShow())}`);
  const record = (() => {
    try {
      return JSON.parse(asUser("cat", [path.join(home, ".openbots", "config", "install.json")], { quiet: true }).stdout).service;
    } catch {
      return null;
    }
  })();
  check("the install records a systemd user service", record?.kind === "systemd-user" && record?.name === "openbots", JSON.stringify(record));

  // 3. Answers on loopback. Setup started OpenBots itself and the unit's `openbots run` adopted
  // it (bin/openbots.mjs runForeground watches a supervisor already up), so the first supervisor
  // isn't in the unit's cgroup yet.
  const adopted = supervisorPid();
  const adoptedProc = userProcesses().find((proc) => proc.pid === adopted);
  const firstAnswer = await answers();
  const firstListeners = userListeners();
  check("after setup OpenBots answers on loopback", firstAnswer.ok, firstAnswer.detail);
  check("… and every socket the user listens on is loopback", firstListeners.length > 0 && firstListeners.every((entry) => loopback(entry.local)), describeListeners(firstListeners));
  const shownFirst = unitShow();
  say(`setup's supervisor ${adopted} runs in ${adoptedProc?.cgroup ?? "?"}; the unit's main process ${shownFirst.MainPID} (${userProcesses().find((proc) => proc.pid === Number(shownFirst.MainPID))?.args.slice(0, 120) ?? "?"})`);

  // 4. Killed by PID: the unit's `run` sees the supervisor go and exits non-zero; Restart=always brings it back.
  check("the supervisor setup started is killed by its PID", adopted !== null && killByPid(adopted, "setup's supervisor"));
  const second = await upUnderUnit("after a kill of setup's supervisor", { previous: adopted });
  if (second === null) throw new Error("not back after the first kill");
  check("… brought back by systemd (Restart=always)", second.restarts >= 1, `NRestarts ${second.restarts}`);
  // 5. The supervisor the unit runs, then the unit's own process.
  check("the supervisor the unit runs is killed by its PID", killByPid(second.pid, "the unit's supervisor"));
  const third = await upUnderUnit("after a kill of the unit's supervisor", { previous: second.pid });
  if (third === null) throw new Error("not back after the second kill");
  check("… brought back by systemd again", third.restarts > second.restarts, `NRestarts ${third.restarts}`);
  check("the unit's own process (`openbots run`) is killed by its PID", third.main > 0 && killByPid(third.main, "the unit's main process"));
  const fourth = await upUnderUnit("after a kill of the unit's main process", { previous: third.pid });
  if (fourth === null) throw new Error("not back after the third kill");
  check("… brought back by systemd again", fourth.restarts > third.restarts && fourth.main !== third.main, `NRestarts ${fourth.restarts}, main ${third.main} -> ${fourth.main}`);

  // 6. A stop sticks.
  const restartsBefore = Number(unitShow().NRestarts);
  const stopped = openbots(["stop"]);
  // It says what it did: "OpenBots stopped", once (it used to say only "not running").
  const stopWords = `${stopped.stdout}${stopped.stderr}`.trim().split("\n");
  check("openbots stop says it stopped OpenBots, once", stopped.status === 0 && stopWords.filter((line) => line === "[openbots] OpenBots stopped").length === 1 && !stopWords.some((line) => /not running/.test(line)), stopWords.join(" | ").slice(0, 300));
  const afterStop = await untilQuiet();
  check("… nothing of OpenBots runs and nothing listens", afterStop.procs.length === 0 && afterStop.listeners.length === 0, quietWords(afterStop));
  await sleep(20_000);
  const later = quiet();
  const shownStopped = unitShow();
  check("… and 20 s later (4x RestartSec) it is still stopped: the unit inactive, nothing running or listening", shownStopped.ActiveState === "inactive" && later.procs.length === 0 && later.listeners.length === 0 && Number(shownStopped.NRestarts) === restartsBefore, `${shownStopped.ActiveState}/${shownStopped.SubState}, NRestarts ${shownStopped.NRestarts}; ${quietWords(later)}`);
  check("… and still enabled for the next boot", userCtl(["is-enabled", "openbots.service"]).stdout.trim() === "enabled");

  // 7. The user manager stopped and started cold, with lingering on: what a boot does for this user.
  check(`${managerUnit} is stopped`, sudo(["systemctl", "stop", managerUnit]).status === 0 && run("systemctl", ["is-active", managerUnit], { quiet: true }).stdout.trim() !== "active");
  const cold = quiet();
  check("… with nothing of the user's left running or listening", userProcesses().length === 0 && cold.listeners.length === 0, `${userProcesses().map((proc) => proc.args.slice(0, 60)).join("; ") || "no processes"}; listening: ${describeListeners(cold.listeners)}`);
  check(`${managerUnit} is started again`, sudo(["systemctl", "start", managerUnit]).status === 0 && (await managerUp()));
  const booted = await upUnderUnit("after the user manager's cold start");
  if (booted === null) throw new Error("not started by the user manager's cold start");
  check("… started by the manager itself, with no command of ours", booted.restarts === 0, `NRestarts ${booted.restarts}`);

  // 8. A server the system holds: a stop fails, and nothing is deleted.
  await heldServer();

  // 9. Uninstall: everything of the service goes.
  const removed = openbots(["uninstall", "--yes"]);
  fs.writeFileSync(path.join(artifacts, "uninstall.log"), `$ exit ${removed.status}\n${removed.stdout}${removed.stderr}`);
  check("openbots uninstall --yes", removed.status === 0 && /OpenBots is uninstalled/.test(removed.stdout), lastLines(`${removed.stdout}${removed.stderr}`, 4));
  check("… the unit file and its default.target.wants link are gone", !userTest("-e", unitPath) && !userTest("-L", wantsPath));
  const enabledAfter = userCtl(["is-enabled", "openbots.service"]);
  const files = userCtl(["list-unit-files", "--no-legend", "openbots*"]).stdout.trim();
  const units = userCtl(["list-units", "--all", "--no-legend", "--plain", "openbots*"]).stdout.trim();
  check("… systemd knows no openbots unit: none enabled, none loaded", enabledAfter.status !== 0 && files === "" && units === "", `is-enabled: ${`${enabledAfter.stdout}${enabledAfter.stderr}`.trim()}; unit files: ${files || "none"}; units: ${units || "none"}`);
  const gone = await untilQuiet();
  check("… nothing of OpenBots runs and nothing listens", gone.procs.length === 0 && gone.listeners.length === 0, quietWords(gone));
  const crontab = sudo(["crontab", "-u", user, "-l"], { quiet: true });
  check("… no crontab lines either", crontab.status !== 0 || !/openbots/.test(crontab.stdout), `${crontab.stdout}${crontab.stderr}`.trim().slice(0, 200));
  check("… and the openbots command is gone", !userTest("-e", openbotsCmd));
  // Once more cold, after uninstall: nothing comes back.
  sudo(["systemctl", "restart", managerUnit]);
  await managerUp();
  await sleep(15_000);
  const afterReboot = quiet();
  check("a cold start of the user manager after uninstall starts nothing", afterReboot.procs.length === 0 && afterReboot.listeners.length === 0, quietWords(afterReboot));
} catch (error) {
  failedEarly = true;
  check("the run got to the end", false, error.message);
} finally {
  thaw(); // whatever happened: nothing on it can end before
  // What the manager and OpenBots wrote, for the run's artifacts (the home path as <home>).
  const keep = (name, text) => fs.writeFileSync(path.join(artifacts, name), String(text).replaceAll(home, "<home>"));
  keep("journal-openbots.service.log", sudo(["journalctl", "--no-pager", `_UID=${uid}`, "--user-unit", "openbots.service"], { quiet: true }).stdout);
  keep("journal-user-manager.log", sudo(["journalctl", "--no-pager", "-n", "300", "-u", managerUnit], { quiet: true }).stdout);
  keep("service.log", sudo(["cat", path.join(home, ".openbots", "logs", "service.log")], { quiet: true }).stdout);
  keep("supervisor.log", sudo(["tail", "-n", "300", path.join(home, ".openbots", "logs", "supervisor.log")], { quiet: true }).stdout);
  if (failedEarly) {
    // Leave nothing of OpenBots running on the way out (the runner goes anyway).
    if (fs.existsSync(openbotsCmd) || userTest("-e", openbotsCmd)) openbots(["stop"], { quiet: true, timeout: 120_000 });
  }
  served.kill("SIGTERM");
}

const failed = results.filter((result) => !result.ok);
say(`${results.length - failed.length}/${results.length} checks passed; transcript and logs in ${artifacts}`);
process.exit(failed.length > 0 ? 1 : 0);
