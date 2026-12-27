// The `openbots` command's shared state and the helpers every command group uses (bin/openbots.mjs
// builds it once; src/cli/<group>.mjs run the commands). One object, `cli`, made by
// createCliContext before the options are read: its output switches and `die` work from the first
// line. bin fills in the options, the layout, the ports and the run files as it reads them, in that
// order; a command reads them at the moment it runs, so a field a command changes (the ports a
// first start moves, `hushed` while setup starts the server) is what every later read sees.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { askLine } from "../askLine.mjs";
import { willChange } from "../chatsCopy.mjs";
import { diskFullText, diskProblem } from "../diskSpace.mjs";
import { cleanEnv } from "../env.mjs";
import { readInstall } from "../install.mjs";
import { checkListener, processGroup, processInfo } from "../listener.mjs";
import { checkedConnection, createServerGuard } from "../serverGuard.mjs";
import { liveLine } from "../liveLine.mjs";
import { withLock } from "../lock.mjs";
import { redactShared } from "../logRedact.mjs";
import { assertIsolated, canonicalPath, homeShort, REPO_ROOT, resolveLayout } from "../paths.mjs";
import { ourLivePid, readPidFile } from "../pidFile.mjs";
import { busyPorts, describeConflicts, firstStartPorts, otherInstallPorts, portConflicts } from "../ports.mjs";
import { createRemoteCli } from "../remoteCli.mjs";
import { resolveT3, serverRuntimeStatus } from "../runtime.mjs";
import { failureText, wordOf } from "../statusWords.mjs";

/**
 * `argv` and `env`: the process's (`process.argv`, `process.env`). `version`: the release
 * (apps/openbots/package.json), read by bin before its help text.
 */
export function createCliContext(argv, env, { version }) {
  const cli = {
    version,
    /** Set once the options are read: a `--json` command keeps stdout for its JSON, so progress lines go to stderr. */
    progressToStderr: false,
    /** Set while `setup` runs a start or a service install for a person at a terminal: setup says its own few lines. */
    hushed: false,
    /**
     * The dev stack is run as `npm run openbots -- <command>` (no `openbots` on PATH in a checkout): every
     * command a line names is spelled that way there, the status words' next steps too.
     * Known from the arguments until the layout is resolved.
     */
    devCli: env.OPEN_BOTS_DEV === "1" || argv.slice(2).includes("--dev"),
    /**
     * Run once before an error exits, newest first: a start puts back the ports it recorded, a restart
     * adds that the install it stopped is stopped. A hook may return the message to print instead.
     */
    beforeDie: [],
    /** `run` was told to stop (SIGTERM from a service manager): a start that fails because of it is a clean stop, not an error. */
    stopRequested: false,
    /** `--verbose`: a failure shows its whole text and stack (read before the options are parsed). */
    verbose: argv.includes("--verbose"),
    /** The OPEN_BOTS_*_PORT values a command set aside for the recorded ports (`status` says so). */
    setAside: [],
    /** Set by verifyPairTargets when the launcher API was proved only by the process holding its port. */
    controlPredatesTickets: false,
    /** The supervisor pid the last stop here said "stopped" for (so `stop` says it once, never "not running" after). */
    saidStopped: null,
    // Filled in by bin as it reads them: the options, the layout, the command, the ports, the run files.
    values: undefined,
    positionals: undefined,
    layout: undefined,
    command: undefined,
    handedArgs: undefined,
    hostSettings: [],
    recordedPorts: undefined,
    /** The ports this command uses (ports.mjs resolvePorts); a first start or a set-aside variable replaces them. */
    ports: undefined,
    // Read from `ports` each time, so they never disagree with it.
    get t3Port() {
      return cli.ports.t3.port;
    },
    get webPort() {
      return cli.ports.web.port;
    },
    get ctlPort() {
      return cli.ports.control.port;
    },
    get t3Url() {
      return `http://127.0.0.1:${cli.ports.t3.port}`;
    },
    get webUrl() {
      return `http://127.0.0.1:${cli.ports.web.port}`;
    },
  };
  cli.cliWords = (text) => (cli.devCli ? String(text).replaceAll("`openbots ", "`npm run openbots -- ") : text);
  // A wait of seconds says so at a terminal (`start`, `stop`): one line, gone when the next one comes.
  const waiting = liveLine((text) => process.stdout.write(text));
  cli.live = (message) => void (cli.hushed || cli.progressToStderr || !process.stdout.isTTY || waiting.show(`[openbots] ${message}`));
  cli.clearLive = () => waiting.clear();
  cli.say = (message) => void (waiting.clear(), cli.hushed || (cli.progressToStderr ? process.stderr : process.stdout).write(cli.cliWords(`[openbots] ${message}\n`)));
  /**
   * Every failure ends here: what happened, then its status word and the one next step
   * (statusWords.mjs, docs/guide/troubleshooting.md), never a stack unless `--verbose`. On stderr
   * only, `--json` too: a failing command's stdout stays empty (a script reads the word's line).
   */
  cli.die = function die(message, word = "INTERNAL") {
    if (cli.stopRequested) {
      process.stdout.write("[openbots] stopped while starting\n");
      process.exit(0);
    }
    waiting.clear();
    let text = message;
    for (const hook of cli.beforeDie.splice(0).reverse()) {
      try {
        text = hook(text) ?? text;
      } catch {
        // never in the way of the error itself
      }
    }
    process.stderr.write(cli.cliWords(failureText(text, word, { verbose: cli.verbose }).lines));
    process.exit(1);
  };
  return cli;
}

/** The run and log files of a layout, as every command names them. */
export function runFiles(layout) {
  return {
    pidFile: path.join(layout.runDir, "supervisor.pid"),
    statePath: path.join(layout.runDir, "state.json"),
    lockFile: path.join(layout.runDir, "start.lock"),
    // The server's output. It was t3.log before 0.2.0: `start` renames it (migrateServerLog), `logs` reads either.
    serverLog: path.join(layout.logDir, "server.log"),
    legacyServerLog: path.join(layout.logDir, "t3.log"), // t3-copy-ok: the log's old file name, read and renamed only
    supervisorLog: path.join(layout.logDir, "supervisor.log"),
    settingsFile: path.join(layout.t3Home, "userdata", "settings.json"),
    scriptTokenFile: path.join(layout.runDir, "script-token.json"),
  };
}

/**
 * An install's first start (nothing recorded, nothing running): default ports another program or
 * another OpenBots install holds move to free ones (ports.mjs firstStartPorts), which the start
 * records for every later command. The dev stack keeps its fixed ports and says when one is busy.
 */
export async function chooseFirstStartPorts(cli) {
  if (cli.layout.dev || cli.recordedPorts !== null || supervisorAlive(cli, readPid(cli))) return;
  const roots = [resolveLayout({ dev: false, env: { ...process.env, OPEN_BOTS_HOME: "" } }).root, resolveLayout({ dev: true }).root];
  const chosen = await firstStartPorts(cli.ports, {
    taken: async (port) => (await busyPorts({ t3: { port } }, ["t3"], { holder: () => null })).length > 0,
    reserved: otherInstallPorts(roots, cli.layout.root),
  });
  const moved = Object.keys(chosen).filter((key) => chosen[key].port !== cli.ports[key].port);
  if (moved.length === 0) return;
  try {
    assertIsolated(cli.layout, [chosen.t3.port, chosen.web.port, chosen.control.port]);
  } catch (error) {
    cli.die(error.message, wordOf(error, "NOT_ISOLATED"));
  }
  const label = { t3: "server", web: "web app", control: "launcher API" };
  cli.say(`the usual ports are taken here, so this install uses ${moved.map((key) => `${label[key]} :${chosen[key].port}`).join(", ")} (remembered)`);
  cli.ports = chosen;
}

/**
 * An OPEN_BOTS_*_PORT variable is the shell's, not this command's: where one disagrees with the
 * ports this install recorded, `keys` use the recorded ones (a flag is the command's own: refused,
 * below). `whileRunning`: only while the install is up (every command); `restart` always keeps
 * them, so a variable never moves an install silently.
 */
export function setAsideVariables(cli, { keys, whileRunning = true }) {
  if (cli.recordedPorts === null || (whileRunning && !supervisorAlive(cli, readPid(cli)))) return;
  const fromVariables = portConflicts(cli.ports, cli.recordedPorts, keys).filter((entry) => !entry.source.startsWith("--"));
  if (fromVariables.length === 0) return;
  for (const entry of fromVariables) cli.ports = { ...cli.ports, [entry.key]: { port: entry.recorded, source: "recorded" } };
  cli.setAside = [...cli.setAside, ...fromVariables];
  // The recorded ports pass the same isolation check (never the owner's reserved ports).
  try {
    assertIsolated(cli.layout, [cli.t3Port, cli.webPort, cli.ctlPort]);
  } catch (error) {
    cli.die(error.message, wordOf(error, "NOT_ISOLATED"));
  }
}

/**
 * A running install keeps the ports it started on: a port flag that disagrees is refused, so a
 * command never talks to, or links to, another stack on this machine; a variable that disagrees
 * is set aside for the recorded port (setAsideVariables). In dev the web and launcher-API ports
 * may differ (a worktree's own bot-web, a control-API sidecar on the same state), which `pair`
 * then checks (verifyPairTargets).
 */
export function refuseConflictingPorts(cli, { keys }) {
  if (cli.recordedPorts === null || !supervisorAlive(cli, readPid(cli))) return;
  setAsideVariables(cli, { keys });
  const conflicts = portConflicts(cli.ports, cli.recordedPorts, keys);
  if (conflicts.length > 0) {
    cli.die(
      `this install (${homeShort(cli.layout.root)}) is running on server :${cli.recordedPorts.t3}, web app :${cli.recordedPorts.web}, launcher API :${cli.recordedPorts.control}: ${describeConflicts(conflicts)}. ` +
        "Drop the flag (commands use the recorded ports), or `openbots restart` with the new ports to move it.",
      "PORT_CONFLICT",
    );
  }
}

export function readPid(cli) {
  return readPidFile(cli.pidFile);
}

/** True for a live process that is our supervisor for this state directory. */
export function supervisorAlive(cli, pid) {
  return ourLivePid(pid, path.join(cli.layout.runDir, "supervisor.json")) !== null;
}

export async function descriptor(cli) {
  try {
    const response = await fetch(`${cli.t3Url}/.well-known/t3/environment`, { signal: AbortSignal.timeout(2000) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** What the server answers while it isn't up yet: `{ status: "starting", migration: { current, total } | null }`, or null. */
export async function startingAnswer(cli) {
  try {
    const response = await fetch(`${cli.t3Url}/.well-known/t3/environment`, { signal: AbortSignal.timeout(2000) });
    return response.status === 503 ? await response.json() : null;
  } catch {
    return null;
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `file`'s bytes from `offset` on (at most the last MB), as text; "" when it has none. */
export function readFrom(file, offset) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    const from = Math.max(offset, size - 1024 * 1024);
    if (size <= from) return "";
    const buffer = Buffer.alloc(size - from);
    fs.readSync(fd, buffer, 0, buffer.length, from);
    return buffer.toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export const fileSize = (file) => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;

export function readState(cli) {
  try {
    return JSON.parse(fs.readFileSync(cli.statePath, "utf8"));
  } catch {
    return null; // none yet, or caught mid-write
  }
}

/**
 * Where this install keeps its state, for start and status. The server's data dir is named only
 * when OPEN_BOTS_SERVER_HOME put it somewhere of the user's own: its default spot inside the state
 * dir keeps the server's own name (it holds the live chat database; `reset` shows it, to be typed back).
 */
export function stateLine(cli) {
  const inside = path.resolve(cli.layout.t3Home) === path.join(cli.layout.root, cli.layout.dev ? "t3home" : "t3");
  // `~/…` as `status` says it (mac-pass: `start` printed the full path, `status` the short one).
  return inside ? `your Bots, their files and chats are in ${homeShort(cli.layout.root)}` : `your Bots and their files are in ${homeShort(cli.layout.root)}, their chats in ${homeShort(cli.layout.t3Home)}`;
}

/** The server's log `logs` shows: logs/server.log, or the older logs/t3.log if that is newer (or the only one). */
export function currentServerLog(cli) {
  const mtime = (file) => {
    try {
      return fs.statSync(file).mtimeMs;
    } catch {
      return null;
    }
  };
  const now = mtime(cli.serverLog);
  const old = mtime(cli.legacyServerLog);
  return old !== null && (now === null || old > now) ? cli.legacyServerLog : cli.serverLog;
}

/** The pinned server's command (runtime.mjs resolveT3), or one line saying what to run: never a stack. */
export function serverCommand(cli) {
  try {
    return resolveT3(cli.layout, cli.say);
  } catch (error) {
    cli.die(error.message, wordOf(error, "SERVER_MISSING"));
  }
}

/** The server's home is made by the first `start`: before it there is no server data to read or write. */
export const neverStarted = (cli) => !fs.existsSync(cli.layout.t3Home);

/**
 * An installed copy that setup never finished: never started and no server installed, so `start`
 * would stop with SERVER_MISSING. Commands that would send a person to `start` send them to `setup`.
 * Never on the dev stack (its server comes from `npm run setup`).
 */
export function notSetUp(cli, { serverStatus = serverRuntimeStatus } = {}) {
  if (cli.layout.dev || cli.recordedPorts !== null) return false;
  try {
    return !serverStatus(cli.layout).installed;
  } catch {
    return false;
  }
}

/** What a command that needs a running install says on one setup never finished (notSetUp). */
export const NOT_SET_UP = "OpenBots isn't set up on this computer yet: `openbots setup` sets it up and opens it";

/**
 * `[message, word]` for a command that needs OpenBots running while nothing runs: where setup never
 * finished (notSetUp) it says setup (NOT_SET_UP), as status, open, pair and logs do, since `start`
 * would stop with SERVER_MISSING; else `line` (its own `start` sentence).
 */
export const notRunningWords = (cli, line) => (notSetUp(cli) ? [NOT_SET_UP, "SERVER_MISSING"] : [line, "SERVER_NOT_RUNNING"]);

export const NEVER_STARTED = (cli) => `this install (${homeShort(cli.layout.root)}) hasn't started yet; start it first (\`openbots start\`)`;

/**
 * A write of this command's own that found the disk full (ENOSPC, or a quota: EDQUOT), as one
 * sentence with what frees it ("the disk holding ~/.openbots is full (no room left), so <what>: …"),
 * or null for any other error. Running it again, or a restart, can't help until there is room.
 */
export function diskFullWords(cli, error, what) {
  if (error?.code !== "ENOSPC" && error?.code !== "EDQUOT") return null;
  const root = cli.layout?.root ?? null;
  const full = root === null ? null : diskProblem(root, { shown: homeShort(root), failed: true });
  return `${full?.text ?? "the disk holding OpenBots' state folder is full"}, so ${what}: free up some space on it, then run this again`;
}

export function t3Cli(cli, args, { throws = false } = {}) {
  // Its CLI runs in the server's home: before a first start there is none (spawn ENOENT), so say so
  // first, before installing the server's runtime for a command that can't work.
  if (neverStarted(cli)) {
    const [message, word] = notRunningWords(cli, NEVER_STARTED(cli));
    if (throws) throw Object.assign(new Error(message), { word });
    cli.die(message, word);
  }
  const t3 = serverCommand(cli);
  // Its CLI would bring the chats' database to its own version, before the start has copied it.
  if (willChange(cli.layout, t3.version)) {
    const message = "this OpenBots hasn't started since the update yet, and its first start prepares your chats: start it first (`openbots start`, or `openbots restart` while the version before still runs)";
    if (throws) throw Object.assign(new Error(message), { word: "SERVER_NOT_RUNNING" });
    cli.die(message, "SERVER_NOT_RUNNING");
  }
  const result = spawnSync(t3.command, [...args, "--base-dir", cli.layout.t3Home], {
    cwd: cli.layout.t3Home,
    encoding: "utf8",
    env: cleanEnv({ ...t3.env, T3CODE_TELEMETRY_ENABLED: "false" }),
  });
  if (result.status !== 0) {
    const output = result.stderr || result.stdout || result.error?.message;
    // A full disk is said as one, not as the server's stack: running it again can't help.
    const full = diskFullText(output) ? diskProblem(cli.layout.t3Home, { shown: homeShort(cli.layout.t3Home), failed: true }) : null;
    if (full !== null) {
      const text = `${full.text}, so the server couldn't save anything: free up some space on it, then run this again`;
      if (throws) throw Object.assign(new Error(text), { word: "DISK_FULL" });
      cli.die(text, "DISK_FULL");
    }
    const message = `the server's \`${args.join(" ")}\` failed:\n${output}`;
    // A caller that cleans up after it (operateSession.mjs's revoke) gets an error, not an exit.
    if (throws) throw new Error(message);
    cli.die(message, "SERVER_COMMAND_FAILED");
  }
  return result.stdout.trim();
}

/** This install's T3 environment id (T3 writes it on its first start), or null. */
export function ownEnvironmentId(cli) {
  try {
    return fs.readFileSync(path.join(cli.layout.t3Home, "userdata", "environment-id"), "utf8").trim() || null;
  } catch {
    return null;
  }
}

/** This install's running supervisor's pid, or null. */
export function liveSupervisor(cli) {
  const pid = readPid(cli);
  return supervisorAlive(cli, pid) ? pid : null;
}

/**
 * Is the T3 on `t3Port` this install's, by who holds the socket (listener.mjs; Linux): a process
 * in the running supervisor's process group (T3 runs in it). `{ supported: false }` elsewhere.
 */
export function t3Listener(cli) {
  const pid = liveSupervisor(cli);
  return checkListener(cli.t3Port, { pids: pid === null ? [] : processGroup(pid) });
}

/** `createConnection` for this CLI's own requests that carry a server credential (serverGuard.mjs `checkedConnection`). */
export function t3Connection(cli) {
  return checkedConnection(
    createServerGuard({
      port: cli.t3Port,
      pids: () => {
        // The server itself, not all of its group: a Bot's own programs run in it too.
        const pid = liveSupervisor(cli);
        const server = pid === null ? null : (readState(cli)?.t3Pid ?? null);
        return server !== null && processGroup(pid).includes(server) ? [server] : [];
      },
    }),
  );
}

export function readSupervisorConfig(cli) {
  try {
    return JSON.parse(fs.readFileSync(path.join(cli.layout.runDir, "supervisor.json"), "utf8"));
  } catch {
    return null;
  }
}

/** The /openbots.json the web app on `webPort` serves (the launcher's static server and the dev Vite both do), or null. */
export async function webIdentity(cli) {
  return fetch(`http://127.0.0.1:${cli.webPort}/openbots.json`, { signal: AbortSignal.timeout(2000), redirect: "error" })
    .then((response) => (response.ok && /json/.test(response.headers.get("content-type") ?? "") ? response.json() : null))
    .catch(() => null);
}

/**
 * Where a dev bot-web Vite of this repository runs (`npm run dev:web` starts it in
 * vendor/t3code/apps/bot-web): apps/bot-web and vendor/t3code/apps/bot-web of every git worktree of
 * it, since the shared dev Vite runs from the main checkout while builders pair from worktrees.
 */
export function devBotWebDirs() {
  const roots = new Set([REPO_ROOT]);
  const listed = spawnSync("git", ["-C", REPO_ROOT, "worktree", "list", "--porcelain"], { encoding: "utf8" });
  if (listed.status === 0) {
    for (const line of listed.stdout.split("\n")) if (line.startsWith("worktree ")) roots.add(line.slice("worktree ".length));
  }
  return [...roots].flatMap((root) => [path.join(root, "apps", "bot-web"), path.join(root, "vendor", "t3code", "apps", "bot-web")]).map(canonicalPath);
}

/**
 * Dev only: the web app on the port may be a bot-web Vite (`OPEN_BOTS_WEB_PORT=5174 npm run
 * dev:web`, its own process group) instead of the supervisor, whose own static server then can't
 * bind the port. Accepted when every process holding the port is this user's and runs in a bot-web
 * dir of this repository (its cwd, or a path in its argv), and the page's /openbots.json names this
 * install's T3. Anything else is refused, as in prod (where only the supervisor may hold it).
 */
export async function devViteHolds(cli, web) {
  if (!cli.layout.dev || web.holders.length === 0) return { ok: false, why: null };
  const dirs = devBotWebDirs();
  // A process's cwd can be unknown (macOS `ps` doesn't report it): then only its argv can place it.
  const inside = (p) => typeof p === "string" && dirs.some((dir) => p === dir || p.startsWith(`${dir}${path.sep}`));
  const strangers = web.holders.filter((pid) => {
    const info = processInfo(pid);
    return info === null || !(inside(info.cwd) || info.argv.some((arg) => path.isAbsolute(arg) && inside(canonicalPath(arg))));
  });
  if (strangers.length > 0) return { ok: false, why: `pid ${strangers.join(", ")} is not a bot-web dev server of this checkout` };
  const identity = await webIdentity(cli);
  if (identity?.defaultServerUrl !== cli.t3Url) {
    return { ok: false, why: `a bot-web dev server whose /openbots.json names ${typeof identity?.defaultServerUrl === "string" ? identity.defaultServerUrl : "no server"}, not ${cli.t3Url} (start it with OPEN_BOTS_DEFAULT_SERVER_URL=${cli.t3Url})` };
  }
  return { ok: true, why: null };
}

export const locked = (cli, fn) =>
  withLock(cli.lockFile, fn, { onWait: (holder) => cli.say(`waiting for another openbots command (pid ${holder}) …`) });

/** `status` and `logs` text a tester can paste publicly: the home as ~, no computer or tailnet name, no secret (logRedact.mjs redactShared). */
export function sharedText(text) {
  let real = null;
  try {
    real = fs.realpathSync(os.homedir());
  } catch {
    real = null;
  }
  return redactShared(text, { homes: [os.homedir(), real], hostnames: [os.hostname()] });
}

/** A line typed at the terminal; an end of input answers "" (the default), never a hang (askLine.mjs). */
export const ask = (question) => askLine(question);

/** A [Y/n] (or [y/N]) question: Enter takes the default; an end of input (Ctrl-D) is the default too. */
export async function askYes(question, defaultYes = true) {
  const answer = (await ask(question)).trim().toLowerCase();
  if (answer === "") return defaultYes;
  return answer === "y" || answer === "yes";
}

export const remoteCli = (cli) =>
  createRemoteCli({ layout: cli.layout, ports: { t3: cli.t3Port, web: cli.webPort, control: cli.ctlPort }, values: cli.values, say: cli.say, die: cli.die, running: () => supervisorAlive(cli, readPid(cli)), notRunning: (line) => notRunningWords(cli, line), ownEnvironmentId: (...args) => ownEnvironmentId(cli, ...args), serverCli: (args) => t3Cli(cli, args, { throws: true }) });

/** This install is up: its supervisor alive and its server answering as this install's. */
export async function runningNow(cli) {
  const pid = readPid(cli);
  if (!supervisorAlive(cli, pid)) return false;
  const env = await descriptor(cli);
  const own = ownEnvironmentId(cli);
  return env !== null && (own === null || env.environmentId === own);
}

/** The service of this install (install.json), or null. */
export const serviceRecord = (cli) => {
  const service = readInstall(cli.layout)?.service;
  return service && typeof service === "object" ? service : null;
};

export const managedService = (cli) => ["systemd-user", "launchd"].includes(serviceRecord(cli)?.kind);
