// `openbots status` (and `status --bots`) and `openbots logs`: what this install is doing, said so a
// tester can paste it into a bug report (bin/openbots.mjs dispatches; cli/context.mjs is the state).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { channelsStatusText, channelsSummaries } from "../channels/statusLine.mjs";
import { chatsReport, setAsideWords } from "../chatsWords.mjs";
import { controlPaths, controlUrl, credentialLines, credentialLookingDirs } from "../control/config.mjs";
import { readControlToken } from "../control/token.mjs";
import { createControlCall } from "../controlCall.mjs";
import { diskProblem } from "../diskSpace.mjs";
import { managedAppsLine } from "../executorCli.mjs";
import { readInstall } from "../install.mjs";
import { importKit, PACKAGED } from "../kit.mjs";
import { comesBack, launcherState, proveLauncher, silentWords } from "../launcherBusy.mjs";
import { redactLog, serverLogText } from "../logRedact.mjs";
import { nativeSettingNotes } from "../nativeHints.mjs";
import { homeShort } from "../paths.mjs";
import { portConflicts, portHolder } from "../ports.mjs";
import { readRemote, remoteState, remoteUrls } from "../remote/config.mjs";
import { serviceProblemText, serviceWords } from "../service.mjs";
import { hostEnvFile } from "../serviceEnv.mjs";
import { slowNotice } from "../slowNotice.mjs";
import { statusBlockers } from "../statusBlockers.mjs";
import { versionThatRuns } from "../update.mjs";
import { currentServerLog, descriptor, fileSize, neverStarted, NOT_SET_UP, notRunningWords, notSetUp, ownEnvironmentId, readFrom, readPid, refuseConflictingPorts, sharedText, stateLine, supervisorAlive, t3Listener } from "./context.mjs";
import { leftPids, serviceCli } from "./lifecycle.mjs";

/**
 * `status --bots`: the status and waiting digest (research 28 §5 item 1) from this install's
 * launcher API (control/statusDigest.mjs), never the server's database; `--json` is the digest itself.
 */
/** While OpenBots isn't running: a full disk under its state folder, which keeps it from starting (DISK_FULL's step says `status` tells how much is left). */
function stoppedDiskLine(cli, show) {
  const disk = diskProblem(cli.layout.root, { shown: homeShort(cli.layout.root) });
  if (disk !== null) show(`! ${disk.text}: OpenBots can't start or save anything until you free up some space on it`);
}

export async function statusBots(cli) {
  const { api } = createControlCall({ layout: cli.layout, port: cli.ctlPort, die: cli.die, running: () => supervisorAlive(cli, readPid(cli)), notRunning: (line) => notRunningWords(cli, line) });
  const digest = await api("GET", "/v1/status/bots");
  if (cli.values.json) {
    process.stdout.write(`${JSON.stringify(digest, null, 2)}\n`);
    return;
  }
  const { digestText } = await importKit("bot-kit/status");
  process.stdout.write(`${digestText(digest, digest.timeZone ? { timeZone: digest.timeZone } : {})}\n`);
}

/**
 * `status`'s channels line. A checkout before `npm run setup` has no dependencies, so the channels'
 * files can't be read: said as what to run, never as a missing module and its path.
 */
export function channelsLine(summaries, { packaged = PACKAGED } = {}) {
  const unset = !packaged && summaries.some((summary) => /^Cannot find (package|module) /u.test(summary.error ?? ""));
  return unset ? "channels: can't be read until this checkout is set up: run `npm run setup`" : channelsStatusText(summaries);
}

/**
 * A blocker's sentence as `status` prints it. The sign-in one sends a person to `openbots open`,
 * which refuses a stopped install: while it isn't running, `openbots start` (it opens the same
 * first screen, signed in).
 */
export function blockerWords(blocker, { running }) {
  if (running || blocker.id !== "sign-in") return blocker.text;
  return blocker.text.replace("`openbots open`", "`openbots start`");
}

/** How long `status` waits for a busy launcher before it says so: the rest of what it knows is read without it. */
const STATUS_WAIT_MS = 10_000;

/** What `status` says while the launcher API doesn't answer (launcherBusy.mjs), or something else answers there; null when it is this install's. */
export async function launcherLine(cli) {
  const { controlDir } = controlPaths(cli.layout);
  const token = fs.existsSync(controlDir) ? readControlToken(controlDir) : null;
  if (!token) return null;
  const proof = await proveLauncher(cli.ctlPort, token, { attempts: 2, waitMs: STATUS_WAIT_MS, look: () => launcherState(cli.layout, cli.ctlPort) });
  if (proof.answer === "other") return `! ${silentWords("taken", controlUrl(cli.ctlPort))[0]}`;
  if (proof.answer !== "none" || proof.state === null) return null;
  return `${comesBack(proof.state) ? "" : "! "}${silentWords(proof.state, controlUrl(cli.ctlPort))[0]}`;
}

export async function status(cli) {
  // What a tester pastes into a bug report: no home path, computer or tailnet name, or secret (redactShared).
  // Its first line can take seconds (the sandbox is tried, a server is asked): said after one, to a
  // person at a terminal (what a script reads stays the same however long it took).
  let slow = cli.values.json || !process.stdout.isTTY ? null : slowNotice("checking OpenBots …");
  const show = (message) => {
    slow?.done();
    slow = null;
    cli.say(sharedText(message));
  };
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
  const left = leftPids(cli);
  // The recorded ports are this install's; a flag or variable asking for others is said apart from them.
  const asked = portConflicts(cli.ports, cli.recordedPorts);
  const aside = cli.setAside.length > 0 ? `; not using ${cli.setAside.map((entry) => `${entry.source}=${entry.port}`).join(", ")} while it runs on these (unset ${cli.setAside.length === 1 ? "it" : "them"}, or \`${cli.layout.dev ? "npm run openbots --" : "openbots"} restart --port N\` to move it)` : "";
  const askedWords = asked.length > 0 ? `; asked for ${asked.map((entry) => `${entry.label} :${entry.port} (${entry.source})`).join(", ")}` : "";
  const portsLine = cli.recordedPorts
    ? `server :${cli.recordedPorts.t3}, web app :${cli.recordedPorts.web}, launcher API :${cli.recordedPorts.control} (as recorded by its last start)${askedWords}${aside}`
    : `server :${cli.t3Port}, web app :${cli.webPort}, launcher API :${cli.ctlPort}`;
  // A person opens the web app; the server's and the launcher API's ports are for --verbose (and a port asked for apart from them, which they can act on).
  const page = `http://127.0.0.1:${cli.recordedPorts?.web ?? cli.webPort}`;
  const portsShown = cli.values.verbose === true || askedWords !== "" || aside !== "";
  const notRunningWhere = cli.values.verbose === true ? portsLine : `\`openbots start\` opens it at ${page}${askedWords}${aside}`;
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
  // Setup never finished: it does every blocker's step, so the one line below says it (--json keeps the list).
  const unset = !running && notSetUp(cli);
  if (!cli.values.json && blockers.length > 0 && !unset) {
    show("needs you:");
    // The sentence only: a blocker's id is for --json.
    for (const blocker of blockers) show(`  ! ${blockerWords(blocker, { running })}`);
  }
  if (cli.values.json) {
    process.stdout.write(
      `${JSON.stringify({ running, supervisorPid: alive ? pid : null, left, root: cli.layout.root, version: cli.version, runningVersion: running ? versionThatRuns(cli.layout, pid, cli.version).runs : null, installed: install?.version ?? null, ports: { t3: cli.t3Port, web: cli.webPort, control: cli.ctlPort, recorded: cli.recordedPorts }, service, hostSettings: cli.hostSettings, nativeSettings, serverHome: { path: cli.layout.serverHome, dedicated: cli.layout.dedicatedHome }, credentialDirs, blockers, channels, state, environment: foreign ? null : env }, null, 2)}\n`,
    );
  } else if (running) {
    // Ids, pids and the server's own version are for --verbose, the dev stack (whose people stop it by pid) and --json.
    // The page a person opens (what `start` says is up); the server's own address with --verbose.
    const { runs, next } = versionThatRuns(cli.layout, pid, cli.version);
    show(`running: OpenBots ${runs} at ${state?.webUrl ?? cli.t3Url}${cli.values.verbose ? `, server ${env.serverVersion} at ${cli.t3Url}, environment ${env.environmentId}` : ""}`);
    if (next !== null) show(next);
    if (cli.values.verbose || cli.layout.dev) show(`supervisor pid ${pid}, server pid ${state?.t3Pid ?? "?"}, restarts ${state?.restarts ?? 0}`);
    else if (state?.restarts > 0) show(`the server restarted by itself ${state.restarts === 1 ? "once" : `${state.restarts} times`} since the start (\`openbots logs\` says why)`);
    if (portsShown) show(`ports: ${portsLine}`);
    slow = slowNotice("waiting for OpenBots to answer …");
    const launcher = await launcherLine(cli);
    if (launcher !== null) show(launcher);
    show(stateLine(cli));
    // A full disk: every message and sign-in fails to save until there is room.
    const disk = diskProblem(cli.layout.t3Home, { shown: homeShort(cli.layout.t3Home) });
    if (disk !== null) show(`! ${disk.text}: Bots' messages and new sign-ins can't be saved until you free up some space on it`);
    const remote = readRemote(controlPaths(cli.layout).controlDir);
    const remoteNow = remoteState(remote);
    show(remote === null ? "remote access: off" : remoteNow === "on" ? `remote access: on, ${remoteUrls(remote).web}` : `remote access: ${remoteNow}${remote.off ? ` (${remote.off.reason})` : ""}`);
  } else if (foreign) {
    show(`not this install: ${foreignHolder ?? `another server (environment ${env.environmentId}) answers at ${cli.t3Url}`}; ${alive ? `this install's supervisor (pid ${pid}) is up` : "this install is not running"}`);
  } else if (alive) {
    // The supervisor is up and the server isn't answering: still starting, or exiting over and over.
    const down = serverKeepsExiting(cli, state);
    if (down === null) show(`starting: the server isn't answering yet (${cli.t3Url}); run \`openbots status\` again in a moment`);
    else show(`not working: the server ${down.restarts === 1 ? "exited" : "keeps exiting"} (${down.restarts} restart${down.restarts === 1 ? "" : "s"}${down.exit})${down.why}`);
    if (portsShown) show(`ports: ${portsLine}`);
  } else {
    if (unset) show(`${NOT_SET_UP} (${cli.values.verbose === true ? `it will use ${portsLine}; ` : ""}state ${homeShort(cli.layout.root)})`);
    else show(cli.recordedPorts === null ? `not running: this install hasn't started yet (${cli.values.verbose === true ? `it will use ${portsLine}` : notRunningWhere}; state ${cli.layout.root})` : `not running (${notRunningWhere}; ${stateLine(cli)})`);
    stoppedDiskLine(cli, show);
    const { refusal, note } = cli.values.json ? {} : chatsReport(cli.layout, { version: cli.version });
    if (refusal) show(`! ${refusal.message}`);
    if (note) show(note);
  }
  // Apps on an old glibc run with OpenBots' own system libraries (executorCompat.mjs): nothing for a
  // person to do about it, so only with --verbose. Apps that don't run are a blocker above.
  if (!cli.values.json && left.length > 0) show(`! still running from before: pid ${left.join(", ")}. \`openbots stop\` ends ${left.length === 1 ? "it" : "them"}`);
  const appsLine = cli.values.verbose === true ? managedAppsLine(cli.layout) : null;
  if (!cli.values.json) {
    if (appsLine) show(appsLine);
    // Channels and always-on are setup's to make: nothing to say before it ran.
    if (!unset) show(channelsLine(channels));
    for (const line of setAsideWords(cli.layout)) show(line);
    const home = os.homedir();
    const short = (p) => (p === home || p.startsWith(`${home}${path.sep}`) ? `~${p.slice(home.length)}` : p);
    // Only when there are some: "host settings: 0" was a line nobody could use (release-check).
    // Their names only with --verbose: seven variable names were a line nobody could act on.
    if (cli.hostSettings.length > 0) show(cli.values.verbose ? `settings from ${short(hostEnvFile(cli.layout))}: ${cli.hostSettings.join(", ")}` : `${cli.hostSettings.length === 1 ? "1 setting" : `${cli.hostSettings.length} settings`} from ${short(hostEnvFile(cli.layout))} (\`openbots status --verbose\` names them)`);
    for (const note of nativeSettings) show(note.found ? `  ${note.text}` : `  ! ${note.text}`);
    // One line for many (mac-pass: 15 on a real home made a wall); `--verbose` lists each and the host.env line.
    for (const line of credentialLines(credentialDirs, { short, hostEnv: hostEnvFile(cli.layout), verbose: cli.values.verbose === true, home, existing: process.env.OPEN_BOTS_SECRET_DIRS ?? "" })) show(`  ${line}`);
  }
  if (!cli.values.json && service !== null && !unset) {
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
  // Who holds the port right now (Linux: its socket's owner); where that can't be seen the server log's listen error says it.
  const listener = t3Listener(cli);
  const held = listener.supported && listener.listening !== null ? listener.listening && !listener.ok : new RegExp(`EADDRINUSE[^\\n]*:${cli.t3Port}\\b`).test(readFrom(currentServerLog(cli), Math.max(0, fileSize(currentServerLog(cli)) - 64 * 1024)));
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
  // Nothing written yet is said, never a blank.
  if (present.length === 0) {
    cli.say(notSetUp(cli) ? "no logs yet: OpenBots isn't set up here yet (`openbots setup` sets it up and opens it)" : neverStarted(cli) ? "no logs yet: OpenBots hasn't started here (`openbots start` starts it)" : `no logs yet in ${homeShort(cli.layout.logDir)}`);
    return;
  }
  for (const [who, file, show] of present) {
    const content = fs.readFileSync(file, "utf8").split("\n");
    process.stdout.write(`${sharedText(`==> ${who}: ${file} <==\n${show(content.slice(-lines).join("\n"))}`)}\n`);
  }
}

export async function runStatus(cli, command) {
  switch (command) {
    case "status":
      refuseConflictingPorts(cli, { keys: cli.layout.dev ? ["t3"] : ["t3", "web", "control"] });
      await (cli.values.bots ? statusBots(cli) : status(cli));
      break;
    case "logs":
      logs(cli);
      break;
  }
}
