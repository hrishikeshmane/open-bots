// Loaded with `node --import ./test/standInPath.mjs --test …` (the package.json test script, check.mjs,
// package-e2e's suite, t3-bump, executor-bump). It runs in every test file's process (Node 26's runner
// loads `--import` in each child, not in the parent) and makes the host a stranger's: no test reads or
// writes the owner's home, runs a tool the host happens to have, or touches a port a live stack uses.
//   - PATH: stand-ins go first. `claude` and `codex` answer `--version` and fail anything else (QA MVP:
//     a control server's codex-bots ensure ran the PATH `codex sandbox … -- true` 18 times a run); the
//     sandbox tools, the scheduler and service managers, browsers and displays fail everything. A test
//     that needs a CLI writes its own, and a test that needs a real tool names it explicitly and skips
//     with its reason when the tool is missing.
//   - HOME: a scratch home planted with the host agent homes OpenBots must never change (the home canary,
//     scripts/lib/homeCanary.mjs) and host context a Bot must never inherit (rules, skills, a `.mcp.json`
//     server). The temp folder sits INSIDE it (D113: a walk up from a test's temp folder reached the real
//     home and its `~/.mcp.json`), so a test that lets the host's context into its answer fails. At exit
//     the canary is compared, and anything a test created, changed or removed in it fails the file.
//   - XDG dirs inside the scratch home; no user bus, display, CODEX_HOME or CLAUDE_CONFIG_DIR of the host.
//   - Ports 3773 and 3774 (the owner's T3) and 4773, 4779 and 5174 (a dev stack's defaults): connecting
//     to or listening on one fails with OPENBOTS_TEST_RESERVED_PORT. Tests pick free ports.
// `OPEN_BOTS_TEST_HOST_LOG=<file>` appends every stand-in call and every fixed port a test listens on or
// connects to (a survey aid). Proven by scripts/test/hostIsolation.test.mjs.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

import { diffHomeCanary, plantHomeCanary, snapshotHomeCanary } from "../../../scripts/lib/homeCanary.mjs";

/** Ports no test may connect to or listen on: the owner's T3 (3773, 3774) and a dev stack's defaults. */
export const RESERVED_TEST_PORTS = Object.freeze([3773, 3774, 4773, 4779, 5174]);
/** Commands on PATH that answer `--version` only (the providers' CLIs). */
const PROVIDER_STAND_INS = [["claude", "2.1.296 (Claude Code)"], ["codex", "codex-cli 0.200.0"]];
/** Commands on PATH that fail every call: a test never reaches the host's own. */
export const REFUSED_COMMANDS = Object.freeze([
  "bwrap", "socat", "sandbox-exec",
  "crontab", "systemctl", "loginctl", "journalctl", "launchctl",
  "chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome-headless-shell", "xdg-open", "open",
  "Xvfb", "xvfb-run",
]);
/** What the scratch home holds besides the canary: host context a Bot folder below it would inherit. */
const HOST_LURES = Object.freeze({
  "CLAUDE.md": "# host memory: no test answer includes this\n",
  "AGENTS.md": "# host memory: no test answer includes this\n",
  ".claude/rules/host-canary.md": "# host rule: no test answer includes this\n",
  ".claude/skills/host-canary-skill/SKILL.md": "---\nname: host-canary-skill\ndescription: A host skill no test lists.\n---\nNever run.\n",
  ".claude/commands/host-canary-command.md": "A host command no test lists.\n",
  ".claude/agents/host-canary-agent.md": "---\nname: host-canary-agent\ndescription: A host agent no test lists.\n---\nNever run.\n",
  ".mcp.json": `${JSON.stringify({ mcpServers: { "host-canary-server": { command: "host-canary-server" } } })}\n`,
});

const log = process.env.OPEN_BOTS_TEST_HOST_LOG ? path.resolve(process.env.OPEN_BOTS_TEST_HOST_LOG) : null;
const note = (line) => {
  if (log) fs.appendFileSync(log, `${line}\t${process.argv[1] ? path.basename(process.argv[1]) : "?"}\n`);
};
const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;

if (!process.env.OPEN_BOTS_TEST_STAND_INS) {
  const realTmp = os.tmpdir();
  const dir = fs.mkdtempSync(path.join(realTmp, "openbots-test-stand-ins-"));
  const file = process.argv[1] ? path.basename(process.argv[1]) : "?";
  const logLine = (name) => (log ? `printf '%s\\t%s\\t%s\\n' ${quote(name)} ${quote(file)} "$1" >> ${quote(log)}\n` : "");
  for (const [name, version] of PROVIDER_STAND_INS) {
    fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${logLine(name)}if [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi\necho "stand-in ${name}: no provider in the launcher's tests" >&2\nexit 97\n`, { mode: 0o755 });
  }
  for (const name of REFUSED_COMMANDS) {
    fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${logLine(name)}echo "stand-in ${name}: the launcher's tests never run the host's ${name}; inject it" >&2\nexit 97\n`, { mode: 0o755 });
  }
  process.env.OPEN_BOTS_TEST_STAND_INS = dir;
  // No launcher a test starts reads the owner's own Claude Code settings (sandboxProviderEnv.mjs ownerProviderEnvironment).
  process.env.OPEN_BOTS_CLAUDE_SETTINGS = path.join(dir, "no-claude-settings.json");
  process.env.PATH = `${dir}${path.delimiter}${process.env.PATH ?? ""}`;

  // The scratch home (short: a socket path under its temp folder must fit 104 bytes on macOS).
  const home = plantHomeCanary(fs.mkdtempSync(path.join(realTmp, "oh-")));
  for (const [relative, contents] of Object.entries(HOST_LURES)) {
    fs.mkdirSync(path.join(home, path.dirname(relative)), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(home, relative), contents, { mode: 0o600 });
  }
  const tmp = path.join(home, "t");
  fs.mkdirSync(tmp, { mode: 0o700 });
  const before = snapshotHomeCanary(home);
  process.env.HOME = home;
  process.env.TMPDIR = tmp;
  for (const [name, sub] of [["XDG_CONFIG_HOME", ".config"], ["XDG_CACHE_HOME", ".cache"], ["XDG_DATA_HOME", ".local/share"], ["XDG_STATE_HOME", ".local/state"]]) process.env[name] = path.join(home, sub);
  for (const name of ["XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "DISPLAY", "WAYLAND_DISPLAY", "CODEX_HOME", "CLAUDE_CONFIG_DIR"]) delete process.env[name];
  process.env.OPEN_BOTS_TEST_HOME = home;

  process.on("exit", () => {
    const diff = diffHomeCanary(before, snapshotHomeCanary(home));
    if (!diff.clean) {
      process.stderr.write(`[standInPath] a test changed the host agent homes in its scratch HOME: ${JSON.stringify({ created: diff.created, changed: diff.changed, removed: diff.removed })}\n`);
      process.exitCode = 1;
    }
    fs.rmSync(dir, { recursive: true, force: true });
    removeScratchHome(home);
  });
}

/**
 * Removes the scratch home at exit. A process a test started that still carries this HOME gets up
 * to 2 s to end; one still alive after that is a test that neither waited for nor stopped what it
 * started, and the file fails naming it and what it was writing (instead of a stack trace from this
 * hook, D134; ci-steady: a runner's firstStartPorts run threw ENOTEMPTY here). A write racing the
 * removal itself gets a few tries.
 */
function removeScratchHome(home) {
  const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  let alive = processesWithHome(home);
  for (const deadline = Date.now() + 2_000; alive.length > 0 && Date.now() < deadline; alive = processesWithHome(home)) pause(50);
  if (alive.length > 0) {
    process.stderr.write(`[standInPath] a process a test started still runs with this file's scratch HOME at exit (wait for it, or stop it by its pid): ${JSON.stringify(alive)}; newest entries in ${home}: ${JSON.stringify(newestEntries(home))}\n`);
    process.exitCode = 1;
  }
  try {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (error) {
    process.stderr.write(`[standInPath] the scratch HOME ${home} could not be removed (${error.code ?? error.message}); newest entries: ${JSON.stringify(newestEntries(home))}\n`);
    process.exitCode = 1;
  }
}

/** The 10 most recently changed paths under `dir` (relative), newest first. */
function newestEntries(dir) {
  const found = [];
  const walk = (at) => {
    let names = [];
    try {
      names = fs.readdirSync(at);
    } catch {
      return;
    }
    for (const name of names) {
      const file = path.join(at, name);
      try {
        const stat = fs.lstatSync(file);
        found.push([stat.mtimeMs, path.relative(dir, file)]);
        if (stat.isDirectory() && found.length < 10_000) walk(file);
      } catch {
        // gone meanwhile
      }
    }
  };
  walk(dir);
  return found.sort((a, b) => b[0] - a[0]).slice(0, 10).map(([, name]) => name);
}

/**
 * Live processes a test started that may still use `home`: `pid command`. Linux: those whose
 * environment names it as HOME (/proc). Without /proc (macOS) no process's environment can be read,
 * not even our own (macOS 26: KERN_PROCARGS2 and `ps -E` give the arguments only), so there it is
 * every live descendant of this file's process, from one `ps` snapshot (liveDescendants). One whose
 * parent already ended was handed to launchd and is out of its reach.
 */
function processesWithHome(home) {
  if (!fs.existsSync("/proc")) return liveDescendants(process.pid);
  const found = [];
  for (const pid of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    try {
      if (!fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(`HOME=${home}`)) continue;
      found.push(`${pid} ${fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ").trim().slice(0, 200)}`);
    } catch {
      // gone, or not ours to read
    }
  }
  return found;
}

/**
 * Every live descendant of `root` in `table` (default: one `ps -A` snapshot, which the `ps` itself
 * is in): `pid command`, nearest first. A zombie is left out: it has ended, and in this exit hook
 * no one reaps it. One `-o` per column, as scripts/lib/processTree.mjs reads `ps` on every platform.
 */
export function liveDescendants(root, table = null) {
  let self = null;
  if (table === null) {
    const run = spawnSync("ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "stat=", "-o", "command="], { encoding: "utf8", env: { PATH: "/bin:/usr/bin" } });
    if (run.status !== 0) return [];
    ({ pid: self, stdout: table } = run);
  }
  const children = new Map();
  const rows = new Map();
  for (const line of table.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s?(.*)$/.exec(line);
    if (!match) continue;
    const [pid, ppid] = [Number(match[1]), Number(match[2])];
    rows.set(pid, { stat: match[3], command: match[4].trim() });
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  const found = [];
  for (let queue = [root]; queue.length > 0; ) {
    for (const child of children.get(queue.shift()) ?? []) {
      queue.push(child);
      const row = rows.get(child);
      if (child !== self && !row.stat.startsWith("Z")) found.push(`${child} ${row.command.slice(0, 200)}`);
    }
  }
  return found;
}

// macOS: a test's state root under the temp dir is too long for Claude, so its Bots temp root goes
// to a short folder of its own (paths.mjs botTmpRoot): here, one for the whole run, removed after it.
if (process.platform === "darwin" && !process.env.OPEN_BOTS_SHORT_TMP_DIR) {
  const dir = fs.mkdtempSync("/private/tmp/o");
  process.env.OPEN_BOTS_SHORT_TMP_DIR = dir;
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
}

// The reserved ports: refused in this process (a child the test starts is the launcher's own guard's).
const reservedError = (port, verb) => Object.assign(new Error(`a test may not ${verb} port ${port}: it is a live stack's (the owner's T3, or a dev stack's default); pick a free port`), { code: "OPENBOTS_TEST_RESERVED_PORT" });
const portOf = (args) => {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  // A Unix socket (`path`) has no port, whatever else the options say.
  if (first !== null && typeof first === "object" && typeof first.path === "string") return null;
  const value = first !== null && typeof first === "object" ? first.port : first;
  const port = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isInteger(port) ? port : null;
};
if (!net.Socket.prototype.connect.openBotsTestGuard) {
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    const port = portOf(args);
    if (port !== null && port !== 0) note(`connect\t${port}`);
    if (RESERVED_TEST_PORTS.includes(port)) {
      process.nextTick(() => this.destroy(reservedError(port, "connect to")));
      return this;
    }
    return connect.apply(this, args);
  };
  net.Socket.prototype.connect.openBotsTestGuard = true;
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function guardedListen(...args) {
    const port = portOf(args);
    if (port !== null && port !== 0) note(`listen\t${port}`);
    if (RESERVED_TEST_PORTS.includes(port)) {
      process.nextTick(() => this.emit("error", reservedError(port, "listen on")));
      return this;
    }
    return listen.apply(this, args);
  };
}
