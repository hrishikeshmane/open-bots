import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { channelsStatusText, channelsSummaries } from "../channels/statusLine.mjs";
import { botsModelsInfo } from "../control/botsSettings.mjs";
import { codexProviderEnvironment } from "../control/codexBotsConfig.mjs";
import { controlPaths, credentialLines, credentialLookingDirs } from "../control/config.mjs";
import { prepareControl } from "../control/launcher.mjs";
import { botsLauncherPlan, readOwnerProviderNames, sandboxToolsBin, writeOwnerProviderNames } from "../control/sandbox.mjs";
import { createControlCall } from "../controlCall.mjs";
import { diskProblem } from "../diskSpace.mjs";
import { cleanEnv } from "../env.mjs";
import { managedAppsLine, stopManagedExecutor } from "../executorCli.mjs";
import { readInstall } from "../install.mjs";
import { keepAwakeWorks } from "../keepAwake.mjs";
import { DEFAULT_WEB_ROOT, importKit, PACKAGED } from "../kit.mjs";
import { checkListener, processGroup } from "../listener.mjs";
import { redactLog, serverLogText } from "../logRedact.mjs";
import { nativeSettingNotes } from "../nativeHints.mjs";
import { APP_DIR, ensureDirs, hardenStateTree, homeShort } from "../paths.mjs";
import { writeWhole } from "../pidFile.mjs";
import { busyPorts, busyPortsMessage, listenersSettled, portConflicts, portHolder, sharedPorts, sharedPortsMessage, startupProblem, writeRecordedPorts } from "../ports.mjs";
import { readRemote, remoteState, remoteUrls } from "../remote/config.mjs";
import { tailscaleBin } from "../remote/tailscale.mjs";
import { clearRestartIntent, markRestartIntent } from "../restartIntent.mjs";
import { pruneRuntimes } from "../runtime.mjs";
import { createServerGuard } from "../serverGuard.mjs";
import { markStopped, serviceProblemText, serviceWords, stopMarked } from "../service.mjs";
import { createServiceCli } from "../serviceCli.mjs";
import { hostEnvFile } from "../serviceEnv.mjs";
import { statusBlockers } from "../statusBlockers.mjs";
import { builtInInstanceHomes, launcherT3Settings, readT3Settings } from "../t3Settings.mjs";
import { wslInfo, wslRefusal } from "../wsl.mjs";
import { chooseFirstStartPorts, currentServerLog, descriptor, devViteHolds, fileSize, locked, managedService, neverStarted, ownEnvironmentId, readFrom, readPid, readState, refuseConflictingPorts, remoteCli, runningNow, serverCommand, serviceRecord, setAsideVariables, sharedText, sleep, stateLine, supervisorAlive, t3Listener } from "./context.mjs";
import { fakeAgentPath } from "./devFakeAgent.mjs";
import { deliverPairing, printPairing, verifyPairTargets } from "./pairing.mjs";

export async function waitForHealth(cli, pid, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const env = await descriptor(cli);
    if (env) return env;
    if (!supervisorAlive(cli, pid)) return null;
    await sleep(500);
  }
  return null;
}

export const START_TIMEOUT_MS = 120_000;

/**
 * After `start` spawned the supervisor: the server healthy and the supervisor's own listeners
 * (`keys`: the web app's, the launcher API's) bound, or why not: `{ env }`, or `{ problem }` (a
 * port taken meanwhile, or a listener that failed; ports.mjs startupProblem), `{ died: true }`,
 * `{ timedOut: true }`. `serverLogFrom`: the server log's size when this start began. An answer on
 * the server's port counts only from a socket this supervisor's process group holds
 * (serverGuard.mjs; failing closed on Linux): a program that took the port and answers the
 * server's /.well-known path is a taken port, not a started server.
 */
export async function waitForStart(cli, pid, { keys, serverLogFrom }) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  const taken = { ports: [{ key: "t3", label: "server", port: cli.t3Port, code: "EADDRINUSE" }], other: [] };
  const ours = createServerGuard({ port: cli.t3Port, pids: () => processGroup(pid) });
  while (Date.now() < deadline) {
    const state = readState(cli);
    const problem = startupProblem({ serverLog: readFrom(cli.serverLog, serverLogFrom), state, ports: cli.ports, keys });
    if (problem.ports.length > 0 || problem.other.length > 0) return { problem };
    if (!supervisorAlive(cli, pid)) return { died: true };
    const env = await descriptor(cli);
    if (env) {
      const verdict = ours.check();
      if (!verdict.ok && verdict.exposed) return { problem: taken };
      if (verdict.ok && listenersSettled(state, keys)) return { env };
    }
    await sleep(500);
  }
  return { timedOut: true };
}

/** Puts back the ports this install had before a start that failed (none: no ports.json). */
export function restoreRecordedPorts(cli) {
  if (cli.recordedPorts !== null) writeRecordedPorts(cli.layout, cli.recordedPorts);
  else fs.rmSync(path.join(cli.layout.runDir, "ports.json"), { force: true });
}

export function clearRunFiles(cli) {
  fs.rmSync(cli.pidFile, { force: true });
  fs.rmSync(cli.statePath, { force: true });
}

/**
 * The server's log was logs/t3.log: before a start (no supervisor of this install writes it then),
 * an old one becomes logs/server.log, unless both exist (an older launcher started this install
 * since), when `logs` shows the newer one.
 */
export function migrateServerLog(cli) {
  if (!fs.existsSync(cli.legacyServerLog)) return;
  try {
    // Both there (an older launcher started this install since): the old one goes, since server
    // logs hold the server's startup secrets and nothing reads t3.log once server.log exists.
    if (fs.existsSync(cli.serverLog)) fs.rmSync(cli.legacyServerLog, { force: true });
    else fs.renameSync(cli.legacyServerLog, cli.serverLog);
  } catch {
    // left as it is: `logs` reads it there too
  }
}

/**
 * Before T3 starts (t3Settings.mjs): T3's built-in `codex` and `claudeAgent` instances off, each on
 * an empty home of its own (never the user's ~/.codex or ~/.claude), in dev and prod; T3's text
 * generation (thread titles, git texts) on the bots instance; in dev also the fake agent as the
 * default provider, with claude-bots off unless asked for (`--with-claude`; codex-bots: `--with-codex`).
 */
export function writeT3Settings(cli) {
  fs.mkdirSync(path.dirname(cli.settingsFile), { recursive: true });
  let settings = {};
  try {
    settings = JSON.parse(fs.readFileSync(cli.settingsFile, "utf8"));
  } catch (error) {
    // A file T3 cannot parse either: dev starts over. Prod keeps the user's file, and T3 must not
    // start on it: T3 would use its defaults, which run codex and claudeAgent on ~/.codex and ~/.claude.
    if (error.code !== "ENOENT" && !cli.layout.dev) {
      cli.die(`${cli.settingsFile} is not valid JSON, and the server would start on its defaults (its built-in Codex and Claude on your own ~/.codex and ~/.claude). Fix or remove the file, then start again.`, "BAD_SETTING");
    }
    settings = {};
  }
  const paths = controlPaths(cli.layout);
  const dev = cli.layout.dev ? { withClaude: cli.values["with-claude"] === true, withCodex: cli.values["with-codex"] === true, fakeAgent: { commandPath: process.execPath, commandArgs: [fakeAgentPath()] } } : null;
  // Titles on a model that resolves here (the bots settings' modelOverrides): any other would run Opus.
  const models = botsModelsInfo(readT3Settings(path.join(paths.claudeBotsDir, "settings.json")));
  const builtInHomes = builtInInstanceHomes(paths.builtInHomesDir);
  for (const home of Object.values(builtInHomes)) fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  // The bots instance's managed environment for T3's own environment (the server's PATH, the dedicated $HOME).
  const botsPlan = botsLauncherPlan({ env: process.env, toolsBin: sandboxToolsBin(paths), home: cli.layout.userHome, serverHome: cli.layout.serverHome, botTmp: cli.layout.botTmpDir });
  const botsEnvironment = botsPlan.environment;
  // The owner's Claude settings unreadable just now (null): their variables on the instance stay as they are until the next look.
  const ownerProviderNames = botsPlan.owner === null ? null : readOwnerProviderNames(paths.controlDir);
  // codex-bots' too (its PATH, the same home pointers and the host's extra environment).
  const codexEnvironment = codexProviderEnvironment(paths, { env: process.env });
  // Keep-awake only where the server's sleep inhibitor works here: else it warns on every turn (qa-2).
  const next = launcherT3Settings(settings, { dev, models, builtInHomes, botsEnvironment, ownerProviderNames, codexEnvironment, keepAwake: keepAwakeWorks() });
  fs.writeFileSync(cli.settingsFile, `${JSON.stringify(next, null, 2)}\n`);
  if (botsPlan.owner !== null) writeOwnerProviderNames(paths.controlDir, botsPlan.owner);
  if (models.restricted) cli.say(`chat titles run on ${next.textGenerationModelSelection.instanceId} / ${next.textGenerationModelSelection.model}`);
}

/**
 * Whether the web app may register its service worker: `--no-service-worker` wins, then
 * `--service-worker`, then OPEN_BOTS_SERVICE_WORKER=0|1; by default on, except for a dev stack.
 */
export function serviceWorkerOn(cli) {
  if (cli.values["no-service-worker"]) return false;
  if (cli.values["service-worker"]) return true;
  const env = process.env.OPEN_BOTS_SERVICE_WORKER;
  if (env === "0" || env === "1") return env === "1";
  return !cli.layout.dev;
}

/**
 * Before anything starts: every port this start needs (`keys`) is free, or it dies saying which
 * one another program holds (ports.mjs busyPorts). In dev, a bot-web Vite of this checkout may hold
 * the web app's port (the supervisor then serves nothing there). Returns the keys the
 * start waits on.
 */
export async function checkPortsFree(cli, keys, { justStopped, quiet = false }) {
  const shared = sharedPorts(cli.ports, keys);
  if (shared.length > 0) cli.die(sharedPortsMessage(shared), "PORT_CONFLICT");
  // Right after a stop (restart) a socket may take a moment to close.
  const busy = await busyPorts(cli.ports, keys, { settleMs: justStopped ? 3_000 : 0 });
  const web = busy.find((entry) => entry.key === "web");
  if (web && cli.layout.dev) {
    const listener = checkListener(cli.webPort, { pids: [] });
    if (listener.supported && (await devViteHolds(cli, listener)).ok) {
      if (!quiet) cli.say(`the web app's port :${cli.webPort} is this checkout's bot-web dev server; the launcher serves nothing there`);
      busy.splice(busy.indexOf(web), 1);
      keys = keys.filter((key) => key !== "web");
    }
  }
  if (busy.length > 0) cli.die(busyPortsMessage(busy), "PORT_BUSY");
  return keys;
}

/**
 * Starts the supervisor (detached, as `start` always has; `foreground`: still its own process group,
 * but this process keeps it as its child, for `openbots run`). Returns that child, or null when a
 * supervisor of this install was already running.
 */
export async function startUnlocked(cli, { justStopped = false, foreground = false } = {}) {
  // WSL 1 (no sandbox for a Bot's commands) or a state folder on a Windows drive: refused before anything is made.
  const wslProblem = wslRefusal(wslInfo(), { stateDir: cli.layout.root });
  if (wslProblem !== null) cli.die(wslProblem.message, wslProblem.word);
  ensureDirs(cli.layout);
  const existing = readPid(cli);
  if (supervisorAlive(cli, existing)) {
    // Running or still booting (e.g. mid-restart in another worktree): wait for
    // it instead of spawning a second supervisor on the same home.
    const env = await waitForHealth(cli, existing);
    if (!env) cli.die(`supervisor ${existing} is running but the server is not healthy; see ${currentServerLog(cli)}`, "SERVER_UNHEALTHY");
    cli.say(`already running: server ${env.serverVersion} at ${cli.t3Url} (supervisor pid ${existing})`);
    return null;
  }
  // A server of this install whose supervisor died still holds its port: stop it (stopUnlocked
  // finds it through state.json, which clearRunFiles would remove).
  if (orphanedT3(cli) !== null) await stopUnlocked(cli);
  clearRunFiles(cli);
  const webRoot = cli.values["no-web"] ? null : path.resolve(cli.values["web-root"] ?? DEFAULT_WEB_ROOT);
  if (webRoot !== null && !fs.existsSync(path.join(webRoot, "index.html"))) {
    cli.die(PACKAGED ? `no web app at ${webRoot}: this install is incomplete; run \`openbots setup\` again` : `no bot-web bundle at ${webRoot}; run \`npm run build\` first, or pass --no-web (dev uses Vite)`, "WEB_APP_MISSING");
  }
  await chooseFirstStartPorts(cli);
  // Fail fast on a port another program holds (fix/cli-polish): before anything is copied, recorded or started.
  const neededKeys = await checkPortsFree(cli, ["t3", ...(webRoot === null ? [] : ["web"]), "control"], { justStopped });
  migrateServerLog(cli);
  // Owner-only state (an install made before this had a 0755 root, Bot folders and chat database).
  const tightened = hardenStateTree(cli.layout);
  if (tightened.length > 0) cli.say(`made ${tightened.length} state path(s) owner-only (0700 dirs, 0600 files) under ${cli.layout.root}`);
  const removed = pruneRuntimes(cli.layout);
  if (removed.length > 0) cli.say(`removed ${removed.length} leftover server runtime cop${removed.length === 1 ? "y" : "ies"}`);
  // A first start in a new state dir unpacks (and on an old glibc, patches) the cached server: this can take a while.
  const t3 = serverCommand(cli);
  writeT3Settings(cli);
  // A port another program holds is checked again as late as can be, right before the spawn (copying
  // the runtime above can take a while; the early check spared that copy when a port was already taken).
  const waitKeys = await checkPortsFree(cli, neededKeys, { justStopped: false, quiet: true });
  // Later commands (status, pair, token, logs, a plain start) use these ports by default. Until the
  // start succeeds, any error puts back the ones this install had.
  // A start on other ports than the recorded ones moves the install: said, never silent (open tabs on the old ones stop answering).
  if (cli.recordedPorts !== null) {
    const moved = [["t3", cli.t3Port], ["web", cli.webPort], ["control", cli.ctlPort]].filter(([key, port]) => key !== "web" || webRoot !== null).filter(([key, port]) => port !== cli.recordedPorts[key]);
    const label = { t3: "server", web: "web app", control: "launcher API" };
    if (moved.length > 0) cli.say(`moving this install: ${moved.map(([key, port]) => `${label[key]} :${cli.recordedPorts[key]} -> :${port} (${cli.ports[key].source})`).join(", ")}`);
  }
  writeRecordedPorts(cli.layout, { t3: cli.t3Port, web: cli.webPort, control: cli.ctlPort });
  const restorePorts = () => void restoreRecordedPorts(cli);
  cli.beforeDie.push(restorePorts);
  const configPath = path.join(cli.layout.runDir, "supervisor.json");
  // Only what the supervisor needs; it rebuilds the environment from its own
  // (already scrubbed) environment plus `extraEnv`. No secrets are written here.
  const config = {
    dev: cli.layout.dev,
    runDir: cli.layout.runDir,
    pidFile: cli.pidFile,
    t3Home: cli.layout.t3Home,
    t3Url: cli.t3Url,
    t3Version: t3.version,
    command: t3.command,
    args: ["serve", "--host", "127.0.0.1", "--port", String(cli.t3Port), "--base-dir", cli.layout.t3Home],
    extraEnv: { ...t3.env, T3CODE_TELEMETRY_ENABLED: "false", T3CODE_NO_BROWSER: "1" },
    logFile: cli.serverLog,
    webRoot,
    webHost: "127.0.0.1",
    webPort: cli.webPort,
    // Dev mode only: the served bundle may create Bots on non-bots instances (the fake agent) for QA.
    webConfig: { defaultServerUrl: cli.t3Url, t3Version: t3.version, ...(cli.layout.dev ? { allowAnyBotProvider: true } : {}) },
    serviceWorker: serviceWorkerOn(cli),
    // Remote access's re-verification reads Tailscale with this CLI (OPEN_BOTS_TAILSCALE, else PATH).
    remote: { tailscale: tailscaleBin(process.env) },
    control: prepareControl(cli.layout, { port: cli.ctlPort, webPort: cli.webPort, t3Version: t3.version, t3Url: cli.t3Url, withClaude: cli.values["with-claude"] === true, withCodex: cli.values["with-codex"] === true }),
  };
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  const out = fs.openSync(cli.supervisorLog, "a", 0o600);
  fs.fchmodSync(out, 0o600);
  // Only what the server logs from here on counts (an earlier run's errors are in the file too).
  const serverLogFrom = fileSize(cli.serverLog);
  const supervisor = spawn(process.execPath, [path.join(APP_DIR, "src", "supervisor.mjs"), configPath], {
    detached: true,
    stdio: ["ignore", out, out],
    env: cleanEnv(),
  });
  if (!foreground) supervisor.unref();
  // The supervisor writes the pidfile itself; write it too so a concurrent
  // `start` sees it immediately.
  writeWhole(cli.pidFile, `${supervisor.pid}\n`);
  const started = await waitForStart(cli, supervisor.pid, { keys: waitKeys, serverLogFrom });
  if (!started.env) {
    // Never leave a half-started install behind (a supervisor on the web and launcher ports, a
    // server restarting on a taken one): stop all of it; die() puts back the ports it had before.
    await stopUnlocked(cli);
    const { problem } = started;
    if (problem?.ports.length > 0) {
      cli.die(busyPortsMessage(problem.ports.map((entry) => ({ ...entry, holder: portHolder(entry.port) })), { during: true }), "PORT_BUSY");
    }
    if (problem?.other.length > 0) {
      cli.die(`the ${problem.other[0].label} did not start (${problem.other[0].message}); everything this start began is stopped. See ${cli.supervisorLog}`, "SERVER_UNHEALTHY");
    }
    const why = started.timedOut ? `did not become healthy in ${START_TIMEOUT_MS / 60_000} minutes` : "stopped while starting";
    cli.die(`the server ${why}; everything this start began is stopped. See ${cli.serverLog} and ${cli.supervisorLog}`, "SERVER_UNHEALTHY");
  }
  cli.beforeDie.splice(cli.beforeDie.indexOf(restorePorts), 1);
  cli.say(`server ${t3.version} is up: ${cli.t3Url} (supervisor pid ${supervisor.pid})`);
  cli.say(`${stateLine(cli)}; logs ${homeShort(cli.layout.logDir)}`);
  if (webRoot) cli.say(`OpenBots web app: ${cli.webUrl}`);
  if (cli.layout.dev) {
    cli.say(`provider: fake agent${cli.values["with-claude"] ? " (+ claude-bots enabled: real Claude)" : " (claude-bots off)"}${cli.values["with-codex"] ? " (+ codex-bots enabled: real Codex)" : "; codex-bots off"}; the server's built-in codex and claudeAgent off`);
  }
  return supervisor;
}

/**
 * `openbots run`: OpenBots in the foreground, for a service manager (install-v04 §3.8 item 2). The
 * same supervisor, pidfile and state.json as `start` (so status, pair and logs don't change), kept
 * as this process's child. SIGTERM, SIGINT and SIGHUP stop it (the supervisor stops the server
 * first), and this process exits 0. When the supervisor exits by itself (its error budget ran out,
 * a crash, a kill) whatever it left is cleaned up and this process exits non-zero, so systemd,
 * launchd or the cron watchdog start a fresh one. A supervisor already running for this install (a
 * start from before) is watched instead of duplicated.
 */
export async function runForeground(cli) {
  if (cli.layout.dev) cli.die("`run` is for an install's service; the dev stack uses `npm run dev`", "WRONG_INSTALL");
  let stopping = false;
  let child = null;
  const supervisorGroup = (signal) => {
    const pid = child?.pid ?? readPid(cli);
    if (!pid) return;
    try {
      process.kill(-pid, signal);
    } catch {
      try {
        process.kill(pid, signal);
      } catch {
        // gone
      }
    }
  };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      cli.stopRequested = true;
      cli.say(`received ${signal}: stopping`);
      supervisorGroup("SIGTERM");
      setTimeout(() => supervisorGroup("SIGKILL"), 25_000).unref();
      void stopManagedExecutor(cli.layout, cli.say);
    });
  }
  markStopped(cli.layout.runDir, false);
  child = await locked(cli, () => startUnlocked(cli, { foreground: true }));
  // A phone URL a stop took away comes back after a boot too (remoteCli.mjs resumeAfterStart).
  if (!stopping) await remoteCli(cli).resumeAfterStart();
  let code;
  if (child === null) {
    const pid = readPid(cli);
    cli.say(`watching the supervisor that was already running (pid ${pid})`);
    while (supervisorAlive(cli, pid)) await sleep(2_000);
    code = stopping ? 0 : 1;
  } else {
    code = await new Promise((resolve) => child.once("exit", (exitCode, signal) => resolve(exitCode ?? (signal ? 1 : 0))));
  }
  if (stopping) {
    cli.say("stopped");
    process.exit(0);
  }
  cli.say(`the supervisor exited (code ${code}); cleaning up for the service manager's restart`);
  await locked(cli, () => stopUnlocked(cli));
  process.exit(code === 0 ? 1 : code);
}

/**
 * The T3 process recorded in state.json, if it is still alive and provably
 * ours (its argv names our T3 home). Used to clean up after a supervisor that
 * died without stopping T3 (e.g. SIGKILL).
 */
export function orphanedT3(cli) {
  let state;
  try {
    state = JSON.parse(fs.readFileSync(cli.statePath, "utf8"));
  } catch {
    return null;
  }
  const pid = Number(state?.t3Pid);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    if (!cmdline.includes(cli.layout.t3Home)) return null;
    // Field 5 of /proc/<pid>/stat is the process group (the supervisor's pid).
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const pgrp = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]);
    return { pid, pgrp: Number.isInteger(pgrp) && pgrp > 1 ? pgrp : null };
  } catch {
    return null;
  }
}

/** `quietIfStopped`: say nothing when nothing runs (`stop` through a service manager says it itself). */
export async function stopUnlocked(cli, { quietIfStopped = false } = {}) {
  const pid = readPid(cli);
  if (!supervisorAlive(cli, pid)) {
    const orphan = orphanedT3(cli);
    if (orphan) {
      // The supervisor is gone but its T3 survived: signal T3's process group.
      const target = orphan.pgrp ?? orphan.pid;
      for (const name of ["SIGTERM", "SIGKILL"]) {
        try {
          process.kill(orphan.pgrp ? -target : target, name);
        } catch {
          break;
        }
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline && orphanedT3(cli)) await sleep(250);
        if (!orphanedT3(cli)) break;
      }
      cli.say(`stopped an orphaned server (pid ${orphan.pid})`);
    } else if (!quietIfStopped) {
      cli.say("not running");
    }
    clearRunFiles(cli);
    return;
  }
  // The supervisor leads its own process group; signal the whole group.
  const signal = (name) => {
    try {
      process.kill(-pid, name);
    } catch {
      try {
        process.kill(pid, name);
      } catch {
        // already gone
      }
    }
  };
  signal("SIGTERM");
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && supervisorAlive(cli, pid)) await sleep(250);
  if (supervisorAlive(cli, pid)) {
    signal("SIGKILL");
    await sleep(500);
  }
  // The group signal reaches T3 too; check anyway in case it left the group.
  const orphan = orphanedT3(cli);
  if (orphan) {
    try {
      process.kill(orphan.pid, "SIGKILL");
    } catch {
      // gone
    }
  }
  clearRunFiles(cli);
  cli.say(`stopped (supervisor pid ${pid})`);
  cli.saidStopped = pid;
}

/**
 * `status --bots`: the status and waiting digest (research 28 §5 item 1) from this install's
 * launcher API (control/statusDigest.mjs), never the server's database; `--json` is the digest itself.
 */
export async function statusBots(cli) {
  const { api } = createControlCall({ layout: cli.layout, port: cli.ctlPort, die: cli.die, running: () => supervisorAlive(cli, readPid(cli)) });
  const digest = await api("GET", "/v1/status/bots");
  if (cli.values.json) {
    process.stdout.write(`${JSON.stringify(digest, null, 2)}\n`);
    return;
  }
  const { digestText } = await importKit("bot-kit/status");
  process.stdout.write(`${digestText(digest, digest.timeZone ? { timeZone: digest.timeZone } : {})}\n`);
}

export async function status(cli) {
  // What a tester pastes into a bug report: no home path, computer or tailnet name, or secret (redactShared).
  const show = (message) => cli.say(sharedText(message));
  const pid = readPid(cli);
  const alive = supervisorAlive(cli, pid);
  const env = alive ? await descriptor(cli) : null;
  let state = null;
  try {
    state = JSON.parse(fs.readFileSync(cli.statePath, "utf8"));
  } catch {
    state = null;
  }
  // A T3 on that port that is not this install's (its environment id; on Linux, who holds the socket) is not "running".
  const own = ownEnvironmentId(cli);
  const listener = env !== null ? t3Listener(cli) : null;
  const foreignHolder = listener?.supported && !listener.ok ? listener.reason : null;
  const foreign = env !== null && ((own !== null && env.environmentId !== own) || foreignHolder !== null);
  const running = alive && env !== null && !foreign;
  // The recorded ports are this install's; a flag or variable asking for others is said apart from them.
  const asked = portConflicts(cli.ports, cli.recordedPorts);
  const aside = cli.setAside.length > 0 ? `; not using ${cli.setAside.map((entry) => `${entry.source}=${entry.port}`).join(", ")} while it runs on these (unset ${cli.setAside.length === 1 ? "it" : "them"}, or \`${cli.layout.dev ? "npm run openbots --" : "openbots"} restart --port N\` to move it)` : "";
  const portsLine = cli.recordedPorts
    ? `server :${cli.recordedPorts.t3}, web app :${cli.recordedPorts.web}, launcher API :${cli.recordedPorts.control} (as recorded by its last start)${asked.length > 0 ? `; asked for ${asked.map((entry) => `${entry.label} :${entry.port} (${entry.source})`).join(", ")}` : ""}${aside}`
    : `server :${cli.t3Port}, web app :${cli.webPort}, launcher API :${cli.ctlPort}`;
  // Always on (install-v04 §3.6): what keeps it running, from the service manager, not only the pidfile.
  const service = cli.layout.dev ? null : serviceCli(cli).status();
  const install = cli.layout.dev ? null : readInstall(cli.layout);
  // Credential-looking folders Bots may still read (a hint: OPEN_BOTS_SECRET_DIRS denies them).
  const credentialDirs = credentialLookingDirs({ skip: [cli.layout.root] });
  // What keeps Bots from working comes first (QA v0.4): the sandbox, the sign-in, a managed
  // Executor this computer can't run or that keeps crashing (statusBlockers.mjs).
  const blockers = statusBlockers(cli.layout);
  const channels = await channelsSummaries(controlPaths(cli.layout));
  // A native-binary setting gone stale (a version manager's update): what is used instead, or the setting to fix.
  const nativeSettings = nativeSettingNotes(process.env, { serverHome: cli.layout.serverHome ?? os.homedir() });
  if (!cli.values.json && blockers.length > 0) {
    show("needs you:");
    for (const blocker of blockers) show(`  ! ${blocker.id}: ${blocker.text}`);
  }
  if (cli.values.json) {
    process.stdout.write(
      `${JSON.stringify({ running, supervisorPid: alive ? pid : null, root: cli.layout.root, version: cli.version, installed: install?.version ?? null, ports: { t3: cli.t3Port, web: cli.webPort, control: cli.ctlPort, recorded: cli.recordedPorts }, service, hostSettings: cli.hostSettings, nativeSettings, serverHome: { path: cli.layout.serverHome, dedicated: cli.layout.dedicatedHome }, credentialDirs, blockers, channels, state, environment: foreign ? null : env }, null, 2)}\n`,
    );
  } else if (running) {
    // Ids and pids are for --verbose, the dev stack (whose people stop it by pid) and --json (qa-2 g-19).
    show(`running: server ${env.serverVersion} at ${cli.t3Url}${cli.values.verbose ? `, environment ${env.environmentId}` : ""}`);
    if (cli.values.verbose || cli.layout.dev) show(`supervisor pid ${pid}, server pid ${state?.t3Pid ?? "?"}, restarts ${state?.restarts ?? 0}`);
    else if (state?.restarts > 0) show(`the server restarted by itself ${state.restarts === 1 ? "once" : `${state.restarts} times`} since the start (\`openbots logs\` says why)`);
    if (state?.webUrl) show(`OpenBots web app: ${state.webUrl}`);
    show(`ports: ${portsLine}`);
    show(stateLine(cli));
    // A full disk: every message and sign-in fails to save until there is room (qa-3 h-05).
    const disk = diskProblem(cli.layout.t3Home, { shown: homeShort(cli.layout.t3Home) });
    if (disk !== null) show(`! ${disk.text}: Bots' messages and new sign-ins can't be saved until you free up some space on it`);
    const remote = readRemote(controlPaths(cli.layout).controlDir);
    const remoteNow = remoteState(remote);
    show(remote === null ? "remote access: off" : remoteNow === "on" ? `remote access: on, ${remoteUrls(remote).web}` : `remote access: ${remoteNow}${remote.off ? ` (${remote.off.reason})` : ""}`);
  } else if (foreign) {
    show(`not this install: ${foreignHolder ?? `another server (environment ${env.environmentId}) answers at ${cli.t3Url}`}; ${alive ? `this install's supervisor (pid ${pid}) is up` : "this install is not running"}`);
  } else if (alive) {
    // The supervisor is up and the server isn't answering: still starting, or exiting over and over (qa-2 g-09).
    const down = serverKeepsExiting(cli, state);
    if (down === null) show(`starting: the server isn't answering yet (${cli.t3Url}); run \`openbots status\` again in a moment`);
    else show(`not working: the server ${down.restarts === 1 ? "exited" : "keeps exiting"} (${down.restarts} restart${down.restarts === 1 ? "" : "s"}${down.exit})${down.why}`);
    show(`ports: ${portsLine}`);
  } else {
    show(cli.recordedPorts === null ? `not running: this install hasn't started yet (it will use ${portsLine}; state ${cli.layout.root})` : `not running (${portsLine}; state ${cli.layout.root})`);
  }
  // Apps on an old glibc run with OpenBots' own system libraries (executorCompat.mjs): said plainly.
  const appsLine = managedAppsLine(cli.layout);
  if (!cli.values.json) {
    if (appsLine) show(appsLine);
    show(channelsStatusText(channels));
    const home = os.homedir();
    const short = (p) => (p === home || p.startsWith(`${home}${path.sep}`) ? `~${p.slice(home.length)}` : p);
    // Only when there are some: "host settings: 0" was a line nobody could use (release-check).
    // Their names only with --verbose: seven variable names were a line nobody could act on (qa-2 g-19).
    if (cli.hostSettings.length > 0) show(cli.values.verbose ? `settings from ${short(hostEnvFile(cli.layout))}: ${cli.hostSettings.join(", ")}` : `${cli.hostSettings.length === 1 ? "1 setting" : `${cli.hostSettings.length} settings`} from ${short(hostEnvFile(cli.layout))} (\`openbots status --verbose\` names them)`);
    for (const note of nativeSettings) show(note.found ? `  ${note.text}` : `  ! ${note.text}`);
    // One line for many (mac-pass: 15 on a real home made a wall); `--verbose` lists each and the host.env line.
    for (const line of credentialLines(credentialDirs, { short, hostEnv: hostEnvFile(cli.layout), verbose: cli.values.verbose === true, home, existing: process.env.OPEN_BOTS_SECRET_DIRS ?? "" })) show(`  ${line}`);
  }
  if (!cli.values.json && service !== null) {
    show(`always on: ${service.kind === null || service.problems.includes("boot-off") ? serviceWords(null) : `${serviceWords(service.kind)} (${service.name})`}`);
    for (const problem of service.problems) show(`  ! ${serviceProblemText(problem, { name: service.name })}`);
  }
  if (!running) process.exitCode = 1;
}

/**
 * A server the supervisor restarted (state.json's `restarts`) that isn't answering now: how often,
 * its last exit, and what holds its port when another program does (the start's PORT_BUSY check
 * says the same). Null while it has never exited (a first start still coming up).
 */
export function serverKeepsExiting(cli, state) {
  const restarts = Number(state?.restarts) || 0;
  if (restarts === 0) return null;
  const last = state?.lastExit;
  const exit = last?.signal ? `; last stopped by ${last.signal}` : Number.isInteger(last?.code) ? `; last exit code ${last.code}` : "";
  // Who holds the port right now (Linux: its socket's owner); elsewhere the server log's listen error says it.
  const listener = t3Listener(cli);
  const held = listener.supported ? listener.listening && !listener.ok : new RegExp(`EADDRINUSE[^\\n]*:${cli.t3Port}\\b`).test(readFrom(currentServerLog(cli), fileSize(currentServerLog(cli)) - 64 * 1024));
  const why = held
    ? `: its port ${cli.t3Port} is held by ${portHolder(cli.t3Port) ?? "another program"}. Stop that program, or move this install: \`openbots restart --port N\``
    : ". `openbots logs` shows why; `openbots stop` stops it";
  return { restarts, exit, why };
}

/** The logs' last lines, with T3's start banner secrets (its owner pairing token, link and QR code) redacted (logRedact.mjs). */
export function logs(cli) {
  const lines = Number(cli.positionals[1] ?? 60);
  if (!Number.isInteger(lines) || lines <= 0) cli.die(`logs takes a line count, not ${JSON.stringify(cli.positionals[1])}`, "USAGE");
  // Each file under who wrote it; the server's lines say its names the way OpenBots does (logRedact.mjs).
  const files = [["the launcher", cli.supervisorLog, redactLog], ["the server", currentServerLog(cli), cli.values.raw ? redactLog : serverLogText]];
  // --service: what the service manager (or cron) wrote: `openbots run`'s and the watchdog's lines.
  if (cli.values.service) files.unshift(["the service", path.join(cli.layout.logDir, "service.log"), redactLog]);
  const present = files.filter(([, file]) => fs.existsSync(file));
  // Nothing written yet is said, never a blank (qa-2 g-04).
  if (present.length === 0) {
    cli.say(neverStarted(cli) ? "no logs yet: OpenBots hasn't started here (`openbots start` starts it)" : `no logs yet in ${homeShort(cli.layout.logDir)}`);
    return;
  }
  for (const [who, file, show] of present) {
    const content = fs.readFileSync(file, "utf8").split("\n");
    process.stdout.write(`${sharedText(`==> ${who}: ${file} <==\n${show(content.slice(-lines).join("\n"))}`)}\n`);
  }
}

/**
 * The service commands (serviceCli.mjs), with this CLI's own start, stop and waits. `throwing`:
 * a failure throws instead of ending the process (setup's default install goes on without it).
 */
export const serviceCli = (cli, { throwing = false } = {}) =>
  createServiceCli({
    layout: cli.layout,
    values: cli.values,
    say: cli.say,
    die: throwing
      ? (message, word) => {
          throw Object.assign(new Error(message), { word });
        }
      : cli.die,
    ops: {
      running: () => supervisorAlive(cli, readPid(cli)),
      waitRunning: async (timeoutMs) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (await runningNow(cli)) return true;
          await sleep(1_000);
        }
        return false;
      },
      waitStopped: async (timeoutMs) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline && supervisorAlive(cli, readPid(cli))) await sleep(500);
        return !supervisorAlive(cli, readPid(cli));
      },
      startDetached: () => locked(cli, () => startUnlocked(cli)),
      stopDetached: () => locked(cli, () => stopUnlocked(cli)),
    },
  });

/**
 * A restart's last line. Open tabs reconnect by themselves (their sessions outlive it), so it mints
 * no fresh pairing link: it says so, and that `openbots pair` gives one for a new browser (qa-3
 * owner question 3, decided by the coordinator). A restart that moved the install to other ports
 * prints the link as before: the open tabs are on the old ports and can't follow. The same checks
 * as before a link (verifyPairTargets: the server answers and is this install's), so a restart
 * whose server isn't back still fails; nothing secret is minted or sent for them.
 */
async function afterRestart(cli) {
  if (cli.values.quiet) return;
  const before = cli.recordedPorts;
  const now = [["t3", cli.t3Port], ["control", cli.ctlPort], ...(cli.values["no-web"] ? [] : [["web", cli.webPort]])];
  if (before !== null && now.some(([key, port]) => port !== before[key])) {
    await printPairing(cli);
    return;
  }
  await verifyPairTargets(cli);
  cli.say("open tabs reconnect by themselves; for a new browser, `openbots pair` gives a link");
}

export async function runLifecycle(cli, command) {
  switch (command) {
    case "start":
      // Already running on other ports: say so instead of reporting it on these. A dev start that
      // serves no web app (`--no-web`: a worktree's own Vite) has no web port to disagree with.
      refuseConflictingPorts(cli, { keys: cli.layout.dev && cli.values["no-web"] ? ["t3", "control"] : ["t3", "web", "control"] });
      // The cron watchdog: an install that is up, or that was stopped by hand, is left as it is.
      if (cli.values["if-stopped"] && (supervisorAlive(cli, readPid(cli)) || stopMarked(cli.layout.runDir))) break;
      // With systemd or launchd, the service manager starts it (a cron line's own start never routes).
      if (!cli.values["from-service"] && managedService(cli)) await serviceCli(cli).through("start");
      else {
        markStopped(cli.layout.runDir, false);
        await locked(cli, () => startUnlocked(cli));
      }
      // A phone URL the last stop took away comes back (remoteCli.mjs resumeAfterStart).
      await remoteCli(cli).resumeAfterStart();
      // No pairing link into a service's log. A person at a desktop gets it opened in their browser.
      if (!cli.values.quiet && !cli.values["from-service"]) await deliverPairing(cli);
      break;
    case "run":
      await runForeground(cli);
      break;
    case "stop":
      // The Serve mapping this install made goes first: nothing of ours holds its port while stopped.
      await remoteCli(cli).releaseForStop();
      // Through the service manager when there is one, so the stop sticks (systemd and launchd would
      // restart a supervisor that just exited); with cron, a marker the watchdog obeys until a start.
      if (managedService(cli)) {
        const before = supervisorAlive(cli, readPid(cli)) ? readPid(cli) : null;
        await serviceCli(cli).through("stop");
        // systemd or launchd stopped it: said once, as a stop of our own says it (it used to read "not running").
        const stopped = before !== null && !supervisorAlive(cli, before);
        if (stopped && cli.saidStopped !== before) cli.say(`stopped (supervisor pid ${before})`);
        await locked(cli, () => stopUnlocked(cli, { quietIfStopped: stopped }));
      } else {
        if (serviceRecord(cli)?.kind === "cron") markStopped(cli.layout.runDir, true);
        await locked(cli, () => stopUnlocked(cli));
      }
      await stopManagedExecutor(cli.layout, cli.say);
      break;
    case "restart":
      // An install that was never started (no recorded ports, nothing running) has nothing to restart,
      // and would come up on the default ports, where a dev stack may be (fresh-install re-check NEW-5).
      if (cli.recordedPorts === null && !supervisorAlive(cli, readPid(cli))) {
        cli.die(`this install (${cli.layout.root}) was never started, so there is nothing to restart: use \`openbots start\` (with --port, --web-port and --control-port to pick its ports).`, "NOTHING_TO_RESTART");
      }
      // It comes back on the ports it had: a port variable in the shell never moves it (a flag does, and says so).
      setAsideVariables(cli, { keys: cli.layout.dev && cli.values["no-web"] ? ["t3", "control"] : ["t3", "web", "control"], whileRunning: false });
      // It says it will come back: the supervisor's last /v1/health says "restart", so open chats
      // say "Restarting…" (restartIntent.mjs). Removed once it started again or failed.
      markRestartIntent(cli.layout.runDir);
      process.on("exit", () => clearRestartIntent(cli.layout.runDir));
      if (managedService(cli)) {
        // The phone URL goes with the stop and comes back after the start, as below.
        await remoteCli(cli).releaseForStop();
        await serviceCli(cli).through("restart");
        await remoteCli(cli).resumeAfterStart();
        await afterRestart(cli);
        break;
      }
      markStopped(cli.layout.runDir, false);
      // Restarts T3 only: a managed Executor keeps running (`openbots executor stop|start`). New ports move it.
      // The phone URL goes with the stop and comes back after the start, as for stop and start.
      await remoteCli(cli).releaseForStop();
      await locked(cli, async () => {
        const wasRunning = supervisorAlive(cli, readPid(cli));
        await stopUnlocked(cli);
        // A restart that fails after the stop leaves the install stopped: its error says so.
        // Only for this start: once it is up, a later failure (another command's `stop` meanwhile) isn't the restart's (qa-2 g-20).
        const stoppedByRestart = (message) => `${String(message).replace(/[\s.:;,]*$/, ".")} This install was stopped by the restart and is not running now: \`openbots start\` starts it again on the ports it had.`;
        if (wasRunning) cli.beforeDie.push(stoppedByRestart);
        await startUnlocked(cli, { justStopped: true });
        if (cli.beforeDie.includes(stoppedByRestart)) cli.beforeDie.splice(cli.beforeDie.indexOf(stoppedByRestart), 1);
      });
      await remoteCli(cli).resumeAfterStart();
      await afterRestart(cli);
      break;
    case "status":
      refuseConflictingPorts(cli, { keys: cli.layout.dev ? ["t3"] : ["t3", "web", "control"] });
      await (cli.values.bots ? statusBots(cli) : status(cli));
      break;
    case "logs":
      logs(cli);
      break;
  }
}
