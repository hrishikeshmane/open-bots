import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { botsLaunchArgs, botsSettingsId, prepareGate } from "../control/botsGate.mjs";
import { botsModelsInfo } from "../control/botsSettingsState.mjs";
import { CODEX_LAUNCH_ARGS, codexProviderEnvironment, syncCodexStop } from "../control/codexBotsConfig.mjs";
import { noteRan } from "../chatsCopy.mjs";
import { chatsRefusal, prepareChats, startWait, tellRestored } from "../chatsWords.mjs";
import { controlPaths } from "../control/config.mjs";
import { removeDoor } from "../control/door.mjs";
import { vaultLeft } from "../control/executorSidecar.mjs";
import { prepareControl } from "../control/launcher.mjs";
import { botsLauncherPlan, sandboxToolsBin } from "../control/sandbox.mjs";
import { readOwnerProviderNames, writeOwnerProviderNames } from "../control/sandboxProviderEnv.mjs";
import { cleanEnv } from "../env.mjs";
import { startDiskProblem } from "../diskSpace.mjs";
import { stopManagedExecutor } from "../executorCli.mjs";
import { keepAwakeWorks } from "../keepAwake.mjs";
import { DEFAULT_WEB_ROOT, PACKAGED } from "../kit.mjs";
import { endLeft, noteLeft, settleAndNote, stillLeft } from "../leftBehind.mjs";
import { checkListener, processGroup } from "../listener.mjs";
import { APP_DIR, ensureDirs, hardenStateTree, homeShort } from "../paths.mjs";
import { endsWithArgs, isRecorded, lookAt, signalOurs } from "../ownProcess.mjs";
import { ourProcess, setAsideCut, writeWhole } from "../pidFile.mjs";
import { busyPorts, busyPortsMessage, listenersSettled, portHolder, sharedPorts, sharedPortsMessage, startupProblem, writeRecordedPorts } from "../ports.mjs";
import { tailscaleBin } from "../remote/tailscale.mjs";
import { clearRestartIntent, markRestartIntent } from "../restartIntent.mjs";
import { pruneRuntimes } from "../runtime.mjs";
import { createServerGuard } from "../serverGuard.mjs";
import { markStopped, stopMarked } from "../service.mjs";
import { leftWords } from "../processGroup.mjs";
import { createServiceCli } from "../serviceCli.mjs";
import { endStuckHelpers, helpersMayBeLeft } from "../stuckHelpers.mjs";
import { stepLine, wordOf } from "../statusWords.mjs";
import { builtInInstanceHomes, launcherT3Settings, readT3Settings } from "../t3Settings.mjs";
import { versionThatRuns } from "../update.mjs";
import { wslInfo, wslRefusal } from "../wsl.mjs";
import { chooseFirstStartPorts, currentServerLog, descriptor, devViteHolds, fileSize, locked, managedService, NOT_SET_UP, notSetUp, readFrom, readPid, readState, refuseConflictingPorts, remoteCli, runningNow, serverCommand, serviceRecord, setAsideVariables, sleep, startingAnswer, stateLine, supervisorAlive } from "./context.mjs";
import { fakeAgentEnv, fakeAgentPath } from "./devFakeAgent.mjs";
import { deliverPairing, printPairing, verifyPairTargets } from "./pairing.mjs";

export async function waitForHealth(cli, pid, timeoutMs = 120_000) {
  const goOn = waitingFor(cli, timeoutMs);
  while (await goOn()) {
    const env = await descriptor(cli);
    if (env) return env;
    if (!supervisorAlive(cli, pid)) return null;
    await sleep(500);
  }
  return null;
}

export const START_TIMEOUT_MS = 120_000;
/** Looks in a row that can't tell who holds the server's port before a start gives up: one can be ended before it answers. */
const UNTOLD_LOOKS = 4;
/** A server that ended this often for want of disk space ends a start a person waits on: it needs room, not time. */
const FULL_DISK_EXITS = 2;

/** The full disk that keeps this install's server from starting (`{ bytes, text }`), or null: `from`, the server log's size when the start began. */
const startDisk = (cli, from) => startDiskProblem(cli.layout.t3Home, readFrom(cli.serverLog, from), { shown: homeShort(cli.layout.t3Home) });
const endedOnFullDisk = (cli, from) => ((readState(cli)?.restarts ?? 0) >= FULL_DISK_EXITS ? startDisk(cli, from) : null);

/** Whether to go on waiting for this install's server: `timeoutMs`, longer while its database is copied or changed (chatsWords.mjs startWait). */
export const waitingFor = (cli, timeoutMs) =>
  startWait({ layout: cli.layout, timeoutMs, state: async () => ({ answer: await startingAnswer(cli), pid: supervisorAlive(cli, readPid(cli)) ? readPid(cli) : null, restarts: readState(cli)?.restarts ?? 0 }) });

/**
 * After `start` spawned the supervisor: the server healthy and the supervisor's own listeners
 * (`keys`: the web app's, the launcher API's) bound, or why not: `{ env }`, or `{ problem }` (a
 * port taken meanwhile, or a listener that failed; ports.mjs startupProblem), `{ died: true }`,
 * `{ timedOut: true }`, each of the two with `disk` (what is full: diskSpace.mjs) when that was why, `{ diskFull: true, disk }`
 * (`endOnFullDisk`: said after FULL_DISK_EXITS, not after the whole wait), or `{ unchecked: reason }`: the server answers, but who holds its port can't be
 * told, so this start doesn't go on (never called a taken port: nobody was seen taking it). `serverLogFrom`: the server log's size when this start began. An answer on
 * the server's port counts only from a socket this supervisor's process group holds
 * (serverGuard.mjs; failing closed on Linux): a program that took the port and answers the
 * server's /.well-known path is a taken port, not a started server.
 */
export async function waitForStart(cli, pid, { keys, serverLogFrom, ours = createServerGuard({ port: cli.t3Port, pids: () => processGroup(pid) }), timeoutMs = START_TIMEOUT_MS, endOnFullDisk = false }) {
  const goOn = waitingFor(cli, timeoutMs);
  const taken = { ports: [{ key: "t3", label: "server", port: cli.t3Port, code: "EADDRINUSE" }], other: [] };
  let unseen = null;
  let untold = 0;
  while (await goOn()) {
    const state = readState(cli);
    const problem = startupProblem({ serverLog: readFrom(cli.serverLog, serverLogFrom), state, ports: cli.ports, keys });
    if (problem.ports.length > 0 || problem.other.length > 0) return { problem };
    if (!supervisorAlive(cli, pid)) return { died: true, disk: startDisk(cli, serverLogFrom) };
    const full = endOnFullDisk ? endedOnFullDisk(cli, serverLogFrom) : null;
    if (full !== null) return { diskFull: true, disk: full };
    // Null too while it changes its database (503): such a look asks nobody who holds the port, so it is never one that couldn't tell.
    const env = await descriptor(cli);
    unseen = null;
    if (env) {
      const verdict = ours.check();
      untold = verdict.told === false ? untold + 1 : 0;
      if (untold >= UNTOLD_LOOKS) return { unchecked: verdict.reason };
      if (untold === 0 && !verdict.ok && verdict.exposed) return { problem: taken };
      // It answered, and no program of this account was seen there: the server ending just then, or
      // another account's program, which our server's own listen error names on a later look.
      if (verdict.doubt || untold > 0) unseen = verdict.reason;
      if (verdict.ok && listenersSettled(state, keys)) return { env };
    }
    await sleep(500);
  }
  return unseen === null ? { timedOut: true, disk: startDisk(cli, serverLogFrom) } : { unchecked: unseen };
}

/** Puts back the ports this install had before a start that failed (none: no ports.json). */
export function restoreRecordedPorts(cli) {
  if (cli.recordedPorts !== null) writeRecordedPorts(cli.layout, cli.recordedPorts);
  else fs.rmSync(path.join(cli.layout.runDir, "ports.json"), { force: true });
}

export function clearRunFiles(cli) {
  fs.rmSync(cli.pidFile, { force: true });
  fs.rmSync(cli.statePath, { force: true });
  // A killed launcher leaves its API's private door (control/door.mjs); one that stopped took it away.
  const port = readJson(path.join(cli.layout.runDir, "supervisor.json"))?.control?.port;
  if (Number.isInteger(port)) removeDoor(path.join(cli.layout.root, "control"), port);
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
export function writeT3Settings(cli, { keepAwake = keepAwakeWorks, now = new Date() } = {}) {
  fs.mkdirSync(path.dirname(cli.settingsFile), { recursive: true });
  let settings = {};
  try {
    settings = JSON.parse(fs.readFileSync(cli.settingsFile, "utf8"));
    if (settings === null || typeof settings !== "object" || Array.isArray(settings)) throw new SyntaxError("not a JSON object");
  } catch (error) {
    if (error instanceof SyntaxError) {
      // Cut off (a full disk or a crash while something wrote it) or never settings: kept beside
      // it, and this start goes on from nothing. Safe: what follows writes every setting OpenBots
      // keeps (the built-ins off on their empty homes, the pinned ones off), and the Bots'
      // providers are gone from it, so no Bot replies until Set up adds them again.
      const aside = setAsideCut(cli.settingsFile, { now });
      const short = (file) => homeShort(file, cli.layout.userHome);
      const notice = { word: "SETTINGS_SET_ASIDE", text: `the server's settings (${short(cli.settingsFile)}) couldn't be read: it was cut off or isn't JSON. OpenBots moved it to ${short(aside)} and started the server on its defaults, so set your Bots up again in the app.` };
      // Said even while setup keeps the start quiet, and on stderr (a `--json` stdout stays clean).
      process.stderr.write(cli.cliWords(`[openbots] ${notice.text}\n${stepLine(notice.word)}\n`));
    } else if (error.code !== "ENOENT" && !cli.layout.dev) {
      // A file there that can't be read at all (its permissions, a folder): T3 must not start on
      // its defaults, which run codex and claudeAgent on ~/.codex and ~/.claude.
      cli.die(`${cli.settingsFile} can't be read (${error.code ?? error.message}), and the server would start on its defaults (its built-in Codex and Claude on your own ~/.codex and ~/.claude). Fix its permissions or move it away, then start again.`, "BAD_SETTING");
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
  prepareGate(paths);
  const botsPlan = botsLauncherPlan({ env: process.env, toolsBin: sandboxToolsBin(paths), home: cli.layout.userHome, serverHome: cli.layout.serverHome, botTmp: cli.layout.botTmpDir, settingsId: botsSettingsId(paths) });
  const botsEnvironment = botsPlan.environment;
  // The owner's Claude settings unreadable just now (null): their variables on the instance stay as they are until the next look.
  const ownerProviderNames = botsPlan.owner === null ? null : readOwnerProviderNames(paths.controlDir);
  // codex-bots' too (its PATH, the same home pointers and the host's extra environment).
  // Its stop first, for the PATH says it: an old bubblewrap may have come while OpenBots was off.
  syncCodexStop(paths, { env: process.env });
  const codexEnvironment = codexProviderEnvironment(paths, { env: process.env });
  // Keep-awake only where the server's sleep inhibitor works here: else it warns on every turn.
  const next = launcherT3Settings(settings, { dev, models, builtInHomes, botsEnvironment, ownerProviderNames, codexEnvironment, launchArgs: { claude: botsLaunchArgs(paths), codex: CODEX_LAUNCH_ARGS }, keepAwake: keepAwake() });
  // Whole, never in place: the server and the next start read it (a cut file stopped the next start).
  writeWhole(cli.settingsFile, `${JSON.stringify(next, null, 2)}\n`);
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

/** Before a start: ends what an earlier run or stop left, or dies naming what stays. */
async function endLeftovers(cli) {
  if (supervisorAlive(cli, readPid(cli))) return;
  // A server of this install whose supervisor died still holds its port: stop it (stopUnlocked
  // finds it through state.json, which clearRunFiles would remove).
  // The same for anything else a stop left.
  if (orphanedT3(cli) !== null || stillLeft(cli.layout.runDir).length > 0) {
    const stopped = await stopUnlocked(cli, { quietIfStopped: true });
    // One that could not be ended still has the chats' database open, whatever port this start would take.
    if (!stopped.gone) dieNotStopped(cli, stopped, "no second one was started", { who: "this install's server from before" });
  } else if (helpersMayBeLeft(cli.layout.runDir)) await endHelpers(cli);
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
    if (!env) cli.die(`OpenBots is already running here (supervisor pid ${existing}), but its server doesn't answer; its log is ${homeShort(currentServerLog(cli))}`, "SERVER_UNHEALTHY");
    // The page a person opens, as `start` and `status` say it (the server's own address only without the web app).
    const { runs, next } = versionThatRuns(cli.layout, existing, cli.version);
    cli.say(`already running: OpenBots ${runs} at ${readState(cli)?.webUrl ?? cli.t3Url}`);
    if (next !== null) cli.say(next);
    return null;
  }
  await endLeftovers(cli);
  clearRunFiles(cli);
  const webRoot = cli.values["no-web"] ? null : path.resolve(cli.values["web-root"] ?? DEFAULT_WEB_ROOT);
  if (webRoot !== null && !fs.existsSync(path.join(webRoot, "index.html"))) {
    // The what only: the word's line says what to do (statusWords.mjs), once.
    cli.die(PACKAGED ? `no web app at ${webRoot}: this install is incomplete` : cli.layout.dev ? `the web app isn't built in this checkout (${webRoot}): \`npm run build\`, or pass --no-web (the dev stack uses Vite)` : `the web app isn't built in this checkout yet (${webRoot})`, "WEB_APP_MISSING");
  }
  await chooseFirstStartPorts(cli);
  // Fail fast on a port another program holds (fix/cli-polish): before anything is copied, recorded or started.
  const neededKeys = await checkPortsFree(cli, ["t3", ...(webRoot === null ? [] : ["web"]), "control"], { justStopped });
  migrateServerLog(cli);
  // Owner-only state (an install made before this had a 0755 root, Bot folders and chat database).
  const tightened = hardenStateTree(cli.layout);
  if (tightened.length > 0) cli.say(`made ${tightened.length} state path(s) owner-only (0700 dirs, 0600 files) under ${homeShort(cli.layout.root)}`);
  const removed = pruneRuntimes(cli.layout);
  if (removed.length > 0) cli.say(`removed ${removed.length} leftover server runtime cop${removed.length === 1 ? "y" : "ies"}`);
  // A first start in a new state dir unpacks (and on an old glibc, patches) the cached server: this can take a while.
  const t3 = serverCommand(cli);
  await prepareChats(cli, t3.version);
  // The service manager asked it to stop meanwhile (a large copy takes a while).
  if (cli.stopRequested) cli.die("stopped while starting", "SERVER_UNHEALTHY");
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
    extraEnv: { ...t3.env, ...(cli.layout.dev ? fakeAgentEnv(cli.layout.root) : {}), T3CODE_TELEMETRY_ENABLED: "false", T3CODE_NO_BROWSER: "1" },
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
  writeWhole(configPath, `${JSON.stringify(config, null, 2)}\n`);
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
  if (!foreground) cli.live("starting OpenBots …");
  // A service's start waits the whole time out on a full disk: the server is tried again and again and comes up once there is
  // room, where one that ended at once would use up the few starts systemd gives it (service.mjs StartLimitBurst).
  const started = await waitForStart(cli, supervisor.pid, { keys: waitKeys, serverLogFrom, endOnFullDisk: !foreground });
  cli.clearLive();
  if (!started.env) {
    // Never leave a half-started install behind (a supervisor on the web and launcher ports, a
    // server restarting on a taken one): stop all of it; die() puts back the ports it had before.
    const stopped = await stopUnlocked(cli);
    const all = stopped.gone ? "everything this start began is stopped" : `what this start began could not all be stopped${stopped.pids === null ? "" : ` (still running: pid ${stopped.pids.join(", ")})`}`;
    const { problem } = started;
    if (problem?.ports.length > 0) {
      cli.die(busyPortsMessage(problem.ports.map((entry) => ({ ...entry, holder: portHolder(entry.port) })), { during: true, stopped: all }), "PORT_BUSY");
    }
    if (problem?.other.length > 0) {
      cli.die(`the ${problem.other[0].label} did not start (${problem.other[0].message}); ${all}. See ${cli.supervisorLog}`, "SERVER_UNHEALTHY");
    }
    if (started.unchecked) cli.die(`OpenBots couldn't check who holds its port ${cli.t3Port}, so it didn't go on: ${started.unchecked}; ${all}`, "PORT_UNCHECKED");
    if (started.disk) cli.die(`${started.disk.text}, so OpenBots couldn't start; ${all}. Your chats are kept`, "DISK_FULL");
    const why = started.timedOut ? `did not become healthy in ${START_TIMEOUT_MS / 60_000} minutes` : "stopped while starting";
    cli.die(`the server ${why}; ${all}. See ${cli.serverLog} and ${cli.supervisorLog}`, "SERVER_UNHEALTHY");
  }
  cli.beforeDie.splice(cli.beforeDie.indexOf(restorePorts), 1);
  noteRan(cli.layout, t3.version, cli.version);
  // OpenBots' own version and the page a person opens (the web app; the server's address without
  // one); the server's (the engine's) version and address are in `status --verbose` and the logs.
  cli.say(`OpenBots ${cli.version} is up: ${webRoot ? cli.webUrl : cli.t3Url}`);
  cli.say(`${stateLine(cli)}; logs ${homeShort(cli.layout.logDir)}`);
  // A service's start says it to a log only: the next command a person runs says it to them.
  if (!foreground && !cli.values["from-service"]) tellRestored(cli);
  if (cli.layout.dev) {
    cli.say(`provider: fake agent${cli.values["with-claude"] ? " (+ claude-bots enabled: real Claude)" : " (claude-bots off)"}${cli.values["with-codex"] ? " (+ codex-bots enabled: real Codex)" : "; codex-bots off"}; the server's built-in codex and claudeAgent off`);
  }
  return supervisor;
}

/** How often `openbots run` looks whether the chats let it start by now. */
const REFUSED_RECHECK_MS = 5_000;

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
    const reached = signalSupervisor(cli, child?.pid ?? readPid(cli), signal);
    if (reached === null) child?.kill(signal); // its own child, by its handle: nothing once it has exited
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
  // It can't start on the chats as they are: said once, then looked at again now and then. Ending
  // here would have the service manager start it again and again.
  let refusal = supervisorAlive(cli, readPid(cli)) ? null : chatsRefusal(cli);
  if (refusal !== null) cli.say(`not started: ${refusal.message}. It starts by itself once it can`);
  while (refusal !== null) {
    for (let waited = 0; waited < REFUSED_RECHECK_MS && !stopping; waited += 500) await sleep(500);
    if (stopping) process.exit(0);
    refusal = chatsRefusal(cli);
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
    // The service manager asked: exit 0 whatever is left (it ends its unit's processes itself), but never "stopped" beside a server that runs.
    const left = orphanedT3(cli);
    cli.say(left === null ? "stopped" : leftWords([left.pid], left.pgid));
    process.exit(0);
  }
  cli.say(`the supervisor exited (code ${code}); cleaning up for the service manager's restart`);
  const { gone, pids, group } = await locked(cli, () => stopUnlocked(cli));
  if (!gone) cli.say(leftWords(pids, group));
  process.exit(code === 0 ? 1 : code);
}

/**
 * Signals this install's supervisor `pid` and the group it leads (ownProcess.mjs signalOurs), after
 * looking again that it is ours (pidFile.mjs): never another program that has the pid by now.
 */
export function signalSupervisor(cli, pid, signal) {
  const seen = pid === null ? null : ourProcess(pid, path.join(cli.layout.runDir, "supervisor.json"));
  return seen === null ? null : signalOurs(seen, signal, { leader: pid });
}

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/**
 * The server recorded in state.json, if that very process still runs: `{ pid, start, leader }`, else
 * null. Used to clean up after a supervisor that died without stopping it (e.g. SIGKILL). A record
 * says when the server began; one an older version wrote doesn't, and then its command line must end
 * in the program and the arguments that supervisor was given (supervisor.json), the server's own
 * folder among them, so an editor or a `tail` in that folder is never taken for it. `leader`: the
 * supervisor that ran it, whose pid is its group's number.
 */
export function orphanedT3(cli) {
  const state = readJson(cli.statePath);
  const seen = lookAt(state?.t3Pid);
  if (seen === null) return null;
  if (typeof state.t3Started === "string") {
    if (!isRecorded(seen, state.t3Started)) return null;
  } else {
    const config = readJson(path.join(cli.layout.runDir, "supervisor.json"));
    const args = Array.isArray(config?.args) ? config.args : [];
    const at = args.indexOf("--base-dir");
    if (at === -1 || args[at + 1] !== cli.layout.t3Home || !endsWithArgs(seen, [config.command, ...args])) return null;
  }
  return { ...seen, leader: Number.isInteger(state.supervisorPid) ? state.supervisorPid : null };
}

const seconds = (ms) => `${(ms / 1000).toFixed(2)} s`;

/**
 * `stop --verbose`'s last line: how long each of stop's waits took, so a slow stop says where it sat.
 * `stopped`: stopUnlocked's `cli.stopTimes` (null when it found nothing running: the supervisor's
 * exit after SIGTERM, then how long its group took to empty, and the TERM and KILL steps when it
 * did not). Beside it the whole stop (`totalMs`), the phone URL's release (`remoteMs`), the apps
 * vault (`vaultMs`) and, through a service manager, that manager's own stop (`serviceMs`).
 */
export function stopTimesLine({ totalMs, remoteMs, vaultMs, serviceMs = null, stopped = null }) {
  const parts = [];
  if (serviceMs !== null) parts.push(`the service manager's stop ${seconds(serviceMs)}`);
  if (stopped !== null) {
    parts.push(stopped.supervisorKilled ? `the supervisor didn't exit and was killed after ${seconds(stopped.supervisorMs)}` : `the supervisor exited in ${seconds(stopped.supervisorMs)}`);
    if (stopped.termMs === null) parts.push(`what it started was gone ${seconds(stopped.groupMs)} after`);
    else parts.push(`what it started still ran ${seconds(stopped.groupMs)} after, then stopped ${stopped.killMs === null ? seconds(stopped.termMs) : `only ${seconds(stopped.termMs + stopped.killMs)}`} after SIGTERM${stopped.killMs === null ? "" : ` and SIGKILL (${seconds(stopped.killMs)} after it)`}`);
  } else if (serviceMs === null) parts.push("nothing was running");
  parts.push(`the phone URL ${seconds(remoteMs)}`, `the apps vault ${seconds(vaultMs)}`);
  return `stop took ${seconds(totalMs)}: ${parts.join(", ")}`;
}

/** What a stop left, as an error says it: `left` is `[{ who, pids, group }]` (stopUnlocked's answer with whose it is). */
function notStoppedWords(cli, left) {
  const and = (parts) => parts.join(" and ");
  const known = left.filter(({ pids }) => pids !== null);
  const lines = [];
  if (known.length > 0) {
    const pids = known.flatMap((each) => each.pids);
    const port = Number(new URL(readState(cli)?.t3Url ?? cli.t3Url).port);
    const holder = portHolder(port);
    const holds = pids.some((pid) => holder?.startsWith(`pid ${pid},`));
    const one = pids.length === 1;
    lines.push(`${and(known.map(({ who, pids: its }) => `${who} (pid ${its.join(", ")})`))} could not be stopped: ${one ? "it still runs" : "they still run"}${holds ? ` and ${one ? "holds" : "hold"} port ${port}` : ""}`);
  }
  for (const { who, group } of left.filter(({ pids }) => pids === null)) lines.push(`this computer would not list ${who}'s processes, and some may still run (\`ps -ax -o pid,pgid,command\` shows them as group ${group})`);
  return lines.join("; ");
}

/**
 * Ends a command whose stop left something of ours running (`stopped`: stopUnlocked's answer): names
 * it, the port it holds, and with `so` what was therefore not done. `done`: what the command had done already.
 */
export function dieNotStopped(cli, stopped, so, { who = "OpenBots", done = "" } = {}) {
  cli.die(`${notStoppedWords(cli, [{ who, ...stopped }])}, so ${so}${done === "" ? "" : `. ${done}`}`, "SERVER_NOT_STOPPED");
}

/**
 * Once the supervisor and its server are gone: ends the sandbox helpers of theirs that wait for good
 * (stuckHelpers.mjs), and says which it left alone. They hold no port and no file of the install, so
 * one that stays never stops a start, an update or an uninstall.
 */
async function endHelpers(cli) {
  const { left, unproven } = await endStuckHelpers(cli.layout.runDir, { ownBwrap: path.join(cli.layout.toolsDir, "bin", "bwrap") });
  const kill = (pids) => `\`kill -9 ${pids.join(" ")}\` ends ${pids.length === 1 ? "it" : "them"}`;
  if (left.length > 0) cli.say(`${left.length === 1 ? "a leftover sandbox process" : "leftover sandbox processes"} could not be ended (pid ${left.join(", ")}): ${kill(left)}`);
  if (unproven.length > 0) cli.say(`left alone: ${unproven.length === 1 ? "a sandbox process that waits" : "sandbox processes that wait"} for nothing (pid ${unproven.join(", ")}), because nothing shows this OpenBots started ${unproven.length === 1 ? "it" : "them"}. ${kill(unproven)}`);
}

/**
 * Stops this install's supervisor, its server and what they started. Resolves `{ gone, pids,
 * group }`: whether all of it is gone, else the pids that still run (null when this computer can't
 * tell: they are group `group`). It doesn't say what is left: its caller does, once. A caller that
 * deletes, or starts another one, goes on only when all is gone; what is left keeps its record.
 * `managerEnded`: the supervisor a service manager's stop just ended, whose group may still hold some.
 * `quietIfStopped`: say nothing when nothing runs (`stop` through a service manager says it itself).
 */
export async function stopUnlocked(cli, { quietIfStopped = false, managerEnded = null } = {}) {
  const pid = readPid(cli);
  if (!supervisorAlive(cli, pid)) {
    const { runDir } = cli.layout;
    const orphan = orphanedT3(cli);
    const before = stillLeft(runDir).filter((each) => each.pid !== orphan?.pid);
    // Waited for as that process, not as a server found again: one that is ending has no command
    // line left while it still holds its port, and the next start would find that port taken.
    const runs = () => orphan !== null && isRecorded(lookAt(orphan.pid), orphan.start);
    // The supervisor is gone but its server survived: the group it led, when all of it is ours, else the server alone.
    for (const name of orphan === null ? [] : ["SIGTERM", "SIGKILL"]) {
      signalOurs(orphan, name, { leader: orphan.leader });
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && runs()) await sleep(250);
      if (!runs()) break;
    }
    if (before.length > 0) await endLeft(runDir);
    const group = orphan?.leader ?? managerEnded;
    // Nobody led by a supervisor that is gone: what is on record is all there is.
    const rest = group === null ? stillLeft(runDir).map((each) => each.pid) : await settleAndNote(runDir, group, { settleMs: 1_000 });
    if (rest !== null && rest.length === 0) noteLeft(runDir, []);
    const pids = runs() ? [...new Set([orphan.pid, ...(rest ?? [])])] : rest;
    const gone = pids !== null && pids.length === 0;
    if (gone && orphan !== null) cli.say(`stopped an orphaned server (pid ${orphan.pid})`);
    else if (gone && before.length > 0) cli.say(`stopped what was left of it (pid ${before.map((each) => each.pid).join(", ")})`);
    else if (gone && !quietIfStopped) cli.say("not running");
    // The record of a server that still runs stays, so the next command finds it.
    if (!runs()) clearRunFiles(cli);
    if (gone) await endHelpers(cli);
    return { gone, pids, group };
  }
  // The supervisor leads its own process group; signal the whole group.
  const signal = (name) => signalSupervisor(cli, pid, name);
  const began = Date.now();
  cli.live("stopping OpenBots …");
  signal("SIGTERM");
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && supervisorAlive(cli, pid)) await sleep(250);
  const supervisorKilled = supervisorAlive(cli, pid);
  if (supervisorKilled) {
    signal("SIGKILL");
    await sleep(500);
    if (supervisorAlive(cli, pid)) {
      // Its run files stay, so the next command still finds it.
      cli.clearLive();
      const server = orphanedT3(cli);
      return { gone: false, pids: server === null ? [pid] : [pid, server.pid], group: pid };
    }
  }
  const exited = Date.now();
  // The group signal reaches T3 too; check anyway in case it left the group.
  const orphan = orphanedT3(cli);
  if (orphan) signalOurs(orphan, "SIGKILL");
  // What the supervisor started stays in its group after it exits (a run of the server's CLI it
  // began as it stopped writes the server's database): stopped means that is gone too. Only once
  // this stop has seen the supervisor exit: its group's id is that pid (processGroup.mjs). A second
  // layer: settleGroup's own leader check answers [] wherever this does (supervisorAlive means a
  // process holds that pid), and processGroup.test.mjs holds it, which is why taking this look out
  // fails no test. They differ only when the supervisor exits between the two looks; then this one
  // settles nothing, and neither signals.
  const settling = Date.now();
  const signalled = {};
  const left = supervisorAlive(cli, pid) ? [] : await settleAndNote(cli.layout.runDir, pid, { onSignal: (name) => (signalled[name] = Date.now()) });
  const settled = Date.now();
  cli.stopTimes = {
    supervisorMs: exited - began,
    supervisorKilled,
    groupMs: (signalled.SIGTERM ?? settled) - settling,
    termMs: signalled.SIGTERM === undefined ? null : (signalled.SIGKILL ?? settled) - signalled.SIGTERM,
    killMs: signalled.SIGKILL === undefined ? null : settled - signalled.SIGKILL,
  };
  cli.clearLive();
  const runs = orphan !== null && isRecorded(lookAt(orphan.pid), orphan.start);
  const pids = runs ? [...new Set([orphan.pid, ...(left ?? [])])] : left;
  const gone = pids !== null && pids.length === 0;
  // The record of a server that still runs stays, as above.
  if (!runs) clearRunFiles(cli);
  if (gone) await endHelpers(cli);
  if (gone) cli.say("OpenBots stopped");
  cli.saidStopped = pid;
  return { gone, pids, group: pid };
}

/**
 * `openbots stop`'s and uninstall's stop, through the service manager when one runs it, so the stop
 * sticks (systemd and launchd would restart a supervisor that just exited). Said once, as a stop of
 * our own says it. Resolves stopUnlocked's answer with `serviceMs` and `problem`: why the manager's
 * own stop failed, or null (what still runs is then ended here, and the answer says whether it was).
 */
export async function stopThrough(cli) {
  if (!managedService(cli)) return { ...(await locked(cli, () => stopUnlocked(cli))), serviceMs: null, problem: null };
  const before = supervisorAlive(cli, readPid(cli)) ? readPid(cli) : null;
  const from = Date.now();
  let problem = null;
  await serviceCli(cli, { throwing: true })
    .through("stop")
    .catch((error) => (problem = error));
  const serviceMs = Date.now() - from;
  const exited = before !== null && !supervisorAlive(cli, before) ? before : null;
  const stopped = await locked(cli, () => stopUnlocked(cli, { quietIfStopped: exited !== null, managerEnded: exited }));
  if (stopped.gone && exited !== null && cli.saidStopped !== exited) cli.say("OpenBots stopped");
  return { ...stopped, serviceMs, problem };
}

/** The pids of what a failed stop or a crash left running: the server and its group, and a vault without its sidecar. */
export function leftPids(cli) {
  const server = supervisorAlive(cli, readPid(cli)) ? [] : [orphanedT3(cli), ...stillLeft(cli.layout.runDir)];
  return [...new Set([...server, ...vaultLeft(controlPaths(cli.layout))].filter((seen) => seen !== null).map((seen) => seen.pid))];
}

/** Whom an error means by the managed Executor. */
export const VAULT = "the vault for connected apps";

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
        const goOn = waitingFor(cli, timeoutMs);
        const from = fileSize(cli.serverLog);
        while (await goOn()) {
          if (await runningNow(cli)) return { up: true };
          const disk = endedOnFullDisk(cli, from);
          if (disk !== null) return { up: false, disk: disk.text };
          await sleep(1_000);
        }
        return { up: false, disk: startDisk(cli, from)?.text ?? null };
      },
      waitStopped: async (timeoutMs) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline && supervisorAlive(cli, readPid(cli))) await sleep(500);
        return !supervisorAlive(cli, readPid(cli));
      },
      endLeftovers: () => locked(cli, () => endLeftovers(cli)),
      startDetached: () => locked(cli, () => startUnlocked(cli)),
      stopDetached: () => locked(cli, () => stopUnlocked(cli)),
    },
  });

/**
 * A restart's last line. Open tabs reconnect by themselves (their sessions outlive it), so it mints
 * no fresh pairing link: it says so, and that `openbots pair` gives one for a new browser. A
 * restart that moved the install to other ports prints the link as before: the open tabs are on
 * the old ports and can't follow. The same checks as before a link (verifyPairTargets: the server
 * answers and is this install's), so a restart whose server isn't back still fails; nothing secret
 * is minted or sent for them.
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

/** Before a start or a restart touches anything: this OpenBots can't open the chats as they are, or has no room to change them. */
export function refuseChats(cli, { unlessRunning = false } = {}) {
  if (unlessRunning && supervisorAlive(cli, readPid(cli))) return;
  const refusal = chatsRefusal(cli);
  if (refusal === null) return;
  // cron's watchdog would try it every few minutes: it stays stopped until `openbots start` or the next boot.
  if (cli.values["from-service"]) markStopped(cli.layout.runDir, true);
  cli.die(refusal.message, refusal.word);
}

export async function runLifecycle(cli, command) {
  switch (command) {
    case "start":
      // Already running on other ports: say so instead of reporting it on these. A dev start that
      // serves no web app (`--no-web`: a worktree's own Vite) has no web port to disagree with.
      refuseConflictingPorts(cli, { keys: cli.layout.dev && cli.values["no-web"] ? ["t3", "control"] : ["t3", "web", "control"] });
      // The cron watchdog: an install that is up, or that was stopped by hand, is left as it is.
      if (cli.values["if-stopped"] && (supervisorAlive(cli, readPid(cli)) || stopMarked(cli.layout.runDir))) break;
      refuseChats(cli, { unlessRunning: true });
      // With systemd or launchd, the service manager starts it (a cron line's own start never routes).
      if (!cli.values["from-service"] && managedService(cli)) await serviceCli(cli).through("start");
      else {
        markStopped(cli.layout.runDir, false);
        await locked(cli, () => startUnlocked(cli));
      }
      // A phone URL the last stop took away comes back (remoteCli.mjs resumeAfterStart).
      tellRestored(cli);
      await remoteCli(cli).resumeAfterStart();
      // No pairing link into a service's log. A person at a desktop gets it opened in their browser.
      if (!cli.values.quiet && !cli.values["from-service"]) await deliverPairing(cli);
      break;
    case "run":
      await runForeground(cli);
      break;
    case "stop": {
      const began = Date.now();
      // The Serve mapping this install made goes first: nothing of ours holds its port while stopped.
      await remoteCli(cli).releaseForStop();
      const remoteMs = Date.now() - began;
      cli.stopTimes = null;
      // With cron, a marker the watchdog obeys until a start.
      if (serviceRecord(cli)?.kind === "cron") markStopped(cli.layout.runDir, true);
      const server = await stopThrough(cli);
      // The connected-apps vault goes with it: "OpenBots stopped" said it (--verbose names it).
      const vaultFrom = Date.now();
      const apps = await stopManagedExecutor(cli.layout, cli.verbose ? cli.say : () => {});
      if (cli.verbose) cli.say(stopTimesLine({ totalMs: Date.now() - began, remoteMs, vaultMs: Date.now() - vaultFrom, serviceMs: server.serviceMs, stopped: cli.stopTimes }));
      // Every step was tried: then one failure that names all that is left.
      const left = [{ who: "OpenBots", ...server }, { who: VAULT, ...apps }].filter(({ gone }) => !gone);
      if (left.length > 0) cli.die(notStoppedWords(cli, left), "SERVER_NOT_STOPPED");
      // Nothing runs, but the service manager may start it again: its own error.
      if (server.problem !== null) cli.die(server.problem.message, wordOf(server.problem, "SERVICE_FAILED"));
      break;
    }
    case "restart":
      // An install that was never started (no recorded ports, nothing running) has nothing to restart,
      // and would come up on the default ports, where a dev stack may be (fresh-install re-check NEW-5).
      if (cli.recordedPorts === null && !supervisorAlive(cli, readPid(cli))) {
        // Setup never finished: `start` would stop with SERVER_MISSING, so it says setup (as status does).
        if (notSetUp(cli)) cli.die(NOT_SET_UP, "SERVER_MISSING");
        cli.die(`this install (${homeShort(cli.layout.root)}) was never started, so there is nothing to restart: use \`openbots start\` (with --port, --web-port and --control-port to pick its ports).`, "NOTHING_TO_RESTART");
      }
      refuseChats(cli);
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
        tellRestored(cli);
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
        const stopped = await stopUnlocked(cli);
        // A supervisor that stays would be taken for the one this restart started.
        if (!stopped.gone) dieNotStopped(cli, stopped, "no second one was started");
        // A restart that fails after the stop leaves the install stopped: its error says so.
        // Only for this start: once it is up, a later failure (another command's `stop` meanwhile) isn't the restart's.
        const stoppedByRestart = (message) => `${String(message).replace(/[\s.:;,]*$/, ".")} This install was stopped by the restart and is not running now: \`openbots start\` starts it again on the ports it had.`;
        if (wasRunning) cli.beforeDie.push(stoppedByRestart);
        await startUnlocked(cli, { justStopped: true });
        if (cli.beforeDie.includes(stoppedByRestart)) cli.beforeDie.splice(cli.beforeDie.indexOf(stoppedByRestart), 1);
      });
      await remoteCli(cli).resumeAfterStart();
      await afterRestart(cli);
      break;
  }
}
