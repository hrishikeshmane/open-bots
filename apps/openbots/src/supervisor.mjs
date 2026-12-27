// Background supervisor started by `openbots start`. It runs T3 Code as a
// child, restarts it with exponential backoff when it exits unexpectedly, and
// optionally serves the bot-web bundle. It is the leader of its own process
// group, so `openbots stop` signals the whole group and nothing is orphaned.
//
// Usage (internal): node supervisor.mjs <run-dir>/supervisor.json
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { markChanged } from "./control/changed.mjs";
import { createChatSweeper } from "./control/chatSweep.mjs";
import { listBotsInTurns, storedBotState } from "./control/bots.mjs";
import { computerRunsHere } from "./computer/box.mjs";
import { createComputerHost } from "./computer/host.mjs";
import { testAllowFromEnv } from "./computer/proxy.mjs";
import { createProviderSync } from "./control/providerPickup.mjs";
import { lookAtServer } from "./control/browserProof.mjs";
import { stopEnsures } from "./control/botsSettingsThread.mjs";
import { startControlServer } from "./control/server.mjs";
import { cleanEnv, serverEnv } from "./env.mjs";
import { freeBytes } from "./diskSpace.mjs";
import { preloadKits } from "./kitPreload.mjs";
import { startOf } from "./ownProcess.mjs";
import { writeWhole } from "./pidFile.mjs";
import { createErrorBudget, ERROR_EXIT_CODE, ERROR_WINDOW_MS } from "./errorBudget.mjs";
import { ROTATE_EVERY_MS, rotateLogs } from "./logRotate.mjs";
import { createFallbackWorker } from "./limits/fallbackWorker.mjs";
import { createLimitsService, devCatchUpAfterMs } from "./limits/service.mjs";
import { createEventsService, devEventsIntervalMs, EVENTS_INTERVAL_MS, postSignedBy } from "./events/service.mjs";
import { createProactiveService, createReads, devProactiveIntervalMs, PROACTIVE_INTERVAL_MS } from "./proactive/service.mjs";
import { connectorsOverview } from "./control/grants.mjs";
import { createSessionRestarter } from "./control/sessionRestarts.mjs";
import { createSessionRevoker, REVOKE_HOLD_MS } from "./limits/sessionRevoker.mjs";
import { guardedWatch, launcherSession, revokeWithT3CliAsync, t3Connector } from "./limits/t3.mjs";
import { createNotifier } from "./notify/notifier.mjs";
import { createClaims } from "./control/ruleClaims.mjs";
import * as Executor from "./control/executor.mjs";
import { createRulesAnswerer, RULES_INSTANCE_ID } from "./control/rulesAnswerer.mjs";
import { awayDeclinesOf } from "./control/awayDecline.mjs";
import { closerOf } from "./control/closers.mjs";
import { createSiteAllowed } from "./control/rules.mjs";
import { createHandoffWorker } from "./control/handoffWorker.mjs";
import { createChannelsHub } from "./channels/service.mjs";
import { readOutFile, uploadFile } from "./control/files.mjs";
import { readBotsModels } from "./control/botsSettingsState.mjs";
import { createRoomHost } from "./control/roomHost.mjs";
import { readClock } from "./limits/clock.mjs";
import { startStaticServer } from "./static.mjs";
import { activeRemote, readRemote, remoteUrls } from "./remote/config.mjs";
import { createDeviceSessions, guardedBrowserPairing } from "./remote/deviceSessions.mjs";
import { createRemoteManager } from "./remote/manager.mjs";
import { runTailscale, tailscaleBin, tailscaleReadiness } from "./remote/tailscale.mjs";
import { turnOnInProcess } from "./remoteCli.mjs";
import { readControlToken } from "./control/token.mjs";
import { SERVER_ENV } from "./runtime.mjs";
import { createSignInWatch, endBeforeStart, SIGN_IN_WATCH_SESSION } from "./signIns.mjs";
import { pinSettingsTick, watchSettings } from "./t3Settings.mjs";
import { restartIntended } from "./restartIntent.mjs";
import { newServerMark, SERVER_MARK_ENV } from "./stuckHelpers.mjs";
import { checkedConnection, createServerGuard, guardedSession } from "./serverGuard.mjs";

// T3, Executor and everything they start create owner-only files (fresh-install QA FI-15).
process.umask(0o077);

const config = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const SUPERVISOR_APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const statePath = path.join(config.runDir, "state.json");
const MIN_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
const HEALTHY_AFTER_MS = 60_000;

let child = null;
/** When this process and the server it runs began: beside their pids in state.json, they say which processes those are (ownProcess.mjs). */
const supervisorStarted = startOf(process.pid);
let t3Started = null;
/** What everything under this supervisor's server carries, so a stop knows its own (stuckHelpers.mjs); made at the first launch. */
let serverMark = null;
let stopping = false;
let backoffMs = MIN_BACKOFF_MS;
let restarts = 0;
/** How the server last exited (`{ code, signal, at }`), kept across its relaunches: `status` says it while it keeps exiting. */
let lastExit = null;
let webServer = null;
let controlServer = null;
let limits = null;
let fallbackWorker = null;
let events = null;
let proactive = null;
let limitsSession = null;
let signInSession = null;
let signInWatch = null;
let revoker = null;
let sessionRestarter = null;
let notifier = null;
let rulesAnswerer = null;
let handoffWorker = null;
let roomHost = null;
let chatSweeper = null;
let remoteManager = null;
let computerHost = null;
let channels = null;
/**
 * How binding the web app's and the launcher API's ports went: `{ web, control }`, each
 * `{ ok: true }` or `{ ok: false, code, message }` once tried. `openbots start` waits for both
 * and stops everything when one is taken (ports.mjs startupPortFailure).
 */
const listeners = {};

function note(message) {
  process.stdout.write(`[${new Date().toISOString()}] supervisor: ${message}\n`);
}

function writeState(extra = {}) {
  const state = {
    supervisorPid: process.pid,
    supervisorStarted,
    t3Pid: child?.pid ?? null,
    t3Started: child === null ? null : t3Started,
    t3Url: config.t3Url,
    webUrl: config.webRoot ? `http://${config.webHost}:${config.webPort}` : null,
    t3Home: config.t3Home,
    t3Version: config.t3Version,
    dev: config.dev,
    // Which copy of the launcher this is (an update checks the new version came up, on every platform).
    appDir: SUPERVISOR_APP_DIR,
    restarts,
    lastExit,
    listeners,
    updatedAt: new Date().toISOString(),
    ...extra,
  };
  writeWhole(statePath, `${JSON.stringify(state, null, 2)}\n`);
}

/** Names the current T3 child and no other, in this launcher or the next (control/browserProof.mjs); null while there is none. */
let serverRun = null;
/** When the current T3 child was started (ISO), for the control API's health. */
let t3StartedAtIso = null;

function launch() {
  // OpenBots runs T3 with everything it sends by itself off (runtime.mjs SERVER_ENV); a config
  // without every one of those switches never starts one.
  const launchEnv = cleanEnv(config.extraEnv ?? {});
  const missing = Object.entries(SERVER_ENV).filter(([name, value]) => launchEnv[name] !== value).map(([name]) => name);
  if (missing.length > 0) {
    note(`refusing to start the server: its environment does not turn telemetry off (${missing.join(", ")})`);
    process.exit(1);
  }
  // Before every start, the one after a crash too: the server continues cut-off chats as it starts.
  pinSettings();
  if (config.control) endBeforeStart({ file: path.join(config.t3Home, "userdata", "statev2.sqlite"), log: note });
  // T3 prints an admin token and pairing URLs to this log: owner-only.
  const log = fs.openSync(config.logFile, "a", 0o600);
  fs.fchmodSync(log, 0o600);
  fs.writeSync(log, `\n=== ${new Date().toISOString()} starting ${config.command} ${config.args.join(" ")}\n`);
  const startedAt = Date.now();
  t3StartedAtIso = new Date(startedAt).toISOString();
  serverMark ??= newServerMark(config.runDir);
  child = spawn(config.command, config.args, {
    cwd: config.t3Home,
    env: serverEnv({ ...config.extraEnv, [SERVER_MARK_ENV]: serverMark }),
    stdio: ["ignore", log, log],
  });
  t3Started = child.pid === undefined ? null : startOf(child.pid);
  serverRun = randomUUID();
  fs.closeSync(log);
  writeState();
  // /v1/health says when the server started (and nothing while it is down).
  markChanged(["v1", "health"]);
  note(`server started (pid ${child.pid})`);
  child.on("exit", (code, signal) => {
    note(`server exited (code ${code}, signal ${signal})`);
    child = null;
    serverRun = null;
    markChanged(["v1", "health"]);
    if (stopping) return;
    if (Date.now() - startedAt > HEALTHY_AFTER_MS) backoffMs = MIN_BACKOFF_MS;
    restarts += 1;
    lastExit = { code, signal, at: new Date().toISOString() };
    writeState();
    // The port is free for anyone now, and whoever takes it may have been sent a session: the ones
    // the launcher gave out are dropped here and revoked before a server that takes them runs again.
    limitsSession?.invalidate();
    signInSession?.invalidate();
    notifier?.serverEnded();
    note(`restarting in ${backoffMs}ms`);
    setTimeout(() => void launchOnceRevoked(), backoffMs);
    backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
  });
  child.on("error", (error) => note(`could not start the server: ${error.message}`));
}

/**
 * launch(), once no old session is left to revoke, held for REVOKE_HOLD_MS at most: past that the
 * server starts anyway (a full disk must not keep it down) and the revoke is tried on.
 */
async function launchOnceRevoked() {
  const revoked = (await revoker?.settled(REVOKE_HOLD_MS)) ?? true;
  if (stopping) return;
  if (!revoked) note(`starting the server before its old session is revoked: waited ${REVOKE_HOLD_MS / 1000} s`);
  launch();
  revoker?.started();
}

/**
 * Why this stop: "restart" when `openbots restart` left its intent in the run dir just before
 * (restartIntent.mjs), else "stop". Said in /v1/health before anything closes, so a browser that
 * watches it says "Restarting…" only for a restart.
 */
let stoppingFor = null;
/** How long the last word gets to reach the browsers before the servers close. */
const ANNOUNCE_MS = 400;

function shutdown(signal, exitCode = 0) {
  if (stopping) return;
  stopping = true;
  note(signal === "errors" ? "stopping" : `received ${signal}; stopping`);
  stoppingFor = { for: restartIntended(config.runDir) ? "restart" : "stop", at: new Date().toISOString() };
  if (controlServer?.announceHealth) {
    controlServer.announceHealth();
    setTimeout(() => closeAll(exitCode), ANNOUNCE_MS);
  } else closeAll(exitCode);
}

function closeAll(exitCode) {
  webServer?.close();
  controlServer?.close();
  limits?.stop();
  fallbackWorker?.stop();
  events?.stop();
  proactive?.stop();
  sessionRestarter?.close();
  signInWatch?.stop();
  // The workers' T3 sessions end with the launcher.
  for (const session of [limitsSession, signInSession]) {
    try {
      session?.close();
    } catch (error) {
      note(`could not revoke the launcher's session: ${error?.message ?? error}`);
    }
  }
  // The notifier's session revoke is a run of the server's CLI that writes the server's database:
  // waited for (below), so it is never cut off by a service manager or left running past a stop.
  const revoked = notifier?.stop();
  rulesAnswerer?.stop();
  handoffWorker?.stop();
  void channels?.stop();
  roomHost?.stop();
  chatSweeper?.stop();
  void remoteManager?.stop();
  // Every Bot's browser and socket (the boxes also die with this process: bwrap --die-with-parent).
  void computerHost?.close().catch((error) => note(`could not close the computer host: ${error?.message ?? error}`));
  const done = () => {
    try {
      // A server that is still there after SIGKILL keeps its record: the next command finds it by that.
      if (child === null) fs.rmSync(statePath, { force: true });
      fs.rmSync(config.pidFile, { force: true });
    } finally {
      process.exit(exitCode);
    }
  };
  // Once the server is gone and the revoke has finished, 10 s at most for both; and always once the
  // Bots' settings pass under way has ended (never cut in the middle: botsSettingsThread.mjs).
  const written = stopEnsures();
  const finish = () => void Promise.allSettled([revoked, written]).finally(done);
  setTimeout(() => {
    child?.kill("SIGKILL");
    void written.finally(done);
  }, 10_000).unref();
  if (child === null) return finish();
  child.once("exit", finish);
  child.kill("SIGTERM");
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGHUP", () => shutdown("SIGHUP"));
// Last resort: never leave T3 running without its supervisor.
process.on("exit", () => child?.kill("SIGKILL"));
// The supervisor outlives one bug in its own helpers (e.g. the static server): an uncaught error
// is logged and the server keeps running. Repeated ones (errorBudget.mjs: 5 in a minute) mean it
// is broken: it stops the server and exits 70, so the service manager starts a fresh one.
const errorBudget = createErrorBudget();
const uncaught = (what) => (error) => {
  const spent = errorBudget.note();
  note(`${what} (${spent ? "the last of" : "ignored,"} ${errorBudget.count} within ${ERROR_WINDOW_MS / 1000} s): ${error?.stack ?? error}`);
  if (!spent || stopping) return;
  note(`too many uncaught errors: stopping the server and exiting ${ERROR_EXIT_CODE} for a fresh start`);
  shutdown("errors", ERROR_EXIT_CODE);
};
process.on("uncaughtException", uncaught("uncaught error"));
process.on("unhandledRejection", uncaught("unhandled rejection"));

// Logs (supervisor.log is this process's stdout, server.log the server's, service.log the service
// manager's): rotated at 10 MB, two copies kept, at start and every hour (logRotate.mjs).
const logDir = path.dirname(config.logFile);
const rotate = async () => {
  const rotated = await rotateLogs([path.join(logDir, "supervisor.log"), config.logFile, path.join(logDir, "service.log"), path.join(logDir, "notifier.log"), path.join(logDir, "channels.log")]);
  if (rotated.length > 0) note(`rotated ${rotated.map((file) => path.basename(file)).join(", ")}`);
};
rotate();
setInterval(rotate, ROTATE_EVERY_MS).unref();

// T3's guest sharing and its continuing of cut-off chats stay off while we run (the start writes
// them off; T3's own settings page can turn them back on): written back off as the file changes,
// before each server start, and every minute for a change the watch missed.
const PIN_SETTINGS_EVERY_MS = 60_000;
// Readiness shows when (Diagnostics, Safety), how often (Home, from 3 in an hour) and a pin that fails (restart).
const pinSettings = () => pinSettingsTick({ file: config.control?.paths?.t3SettingsFile, controlDir: config.control?.paths?.controlDir ?? null, note });
setInterval(pinSettings, PIN_SETTINGS_EVERY_MS).unref();
watchSettings({ file: config.control?.paths?.t3SettingsFile, onChange: pinSettings, note });

// No credential goes to the server's port unless this install's server process holds it (serverGuard.mjs):
// while it is down or restarting, another program could have taken the port.
const serverGuard = createServerGuard({ port: Number(new URL(config.t3Url).port), pids: () => (child?.pid ? [child.pid] : []) });
const t3Cli = { command: config.command, env: config.extraEnv ?? {}, t3Home: config.t3Home };
if (config.control) {
  // The server's CLI writes the database itself with no server running; else it goes through the port.
  const serverNow = () => {
    if (child === null) return "none";
    const verdict = serverGuard.check();
    return verdict.ok ? "ours" : verdict.exposed ? "taken" : "away";
  };
  revoker = createSessionRevoker({ revoke: revokeWithT3CliAsync(t3Cli), file: path.join(config.runDir, "sessions-to-revoke.json"), server: serverNow, log: note });
  // The launcher's own session, behind the guard: limits, session restarts, saved rules, chat deletes and the
  // chat sweep all get their bearer from it.
  const ownSession = (file, options) => guardedSession(launcherSession(t3Cli, { file: path.join(config.runDir, file), ...options, log: note, room: () => freeBytes(config.t3Home), revoker, mayRevokeNow: () => ["none", "ours"].includes(serverNow()) }), serverGuard, { log: note });
  limitsSession = ownSession("launcher-t3-session.json");
  // Its own, which alone may end sign-ins: the workers' can't.
  signInSession = ownSession("sign-ins-session.json", { issue: SIGN_IN_WATCH_SESSION, tellDisk: false });
  signInWatch = createSignInWatch({ t3Url: config.t3Url, session: signInSession, log: note });
}
writeWhole(config.pidFile, `${process.pid}\n`);
// With a session an earlier launcher left, the server waits for its revoke; else it starts at once.
if (revoker === null || revoker.pending().length === 0) launch();
else void launchOnceRevoked();
signInWatch?.start();
// Before the web app or the launcher API listens, while the server boots: nothing waits on this thread yet.
if (config.control) await preloadKits({ log: note });
// Remote access (remote/): remote.json lives in the control dir; the static server reads it per request.
const controlDir = config.control?.paths?.controlDir ?? null;
const remoteNow = () => (controlDir === null ? { record: null, state: "off" } : activeRemote(controlDir));
if (config.webRoot) {
  try {
    webServer = await startStaticServer({
      root: config.webRoot,
      host: config.webHost,
      port: config.webPort,
      // `controlUrl`: where a browser here asks to connect without a terminal (control/pairingRequests.mjs); loopback answers only.
      config: config.control ? { ...config.webConfig, controlUrl: `http://127.0.0.1:${config.control.port}` } : config.webConfig,
      serviceWorker: config.serviceWorker === true,
      remote: remoteNow,
      onError: (error) => note(`web request error: ${error?.message ?? error}`),
    });
    note(`serving ${config.webRoot} on http://${config.webHost}:${config.webPort}`);
    listeners.web = { ok: true };
  } catch (error) {
    note(`could not serve bot-web on port ${config.webPort}: ${error.message}`);
    listeners.web = { ok: false, code: error?.code ?? null, message: String(error?.message ?? error) };
  }
  writeState();
}
if (config.control) {
  // The workers' shell watches, and the signed webhook posts, on connections checked as they open.
  const watch = guardedWatch(limitsSession);
  const post = postSignedBy(serverGuard);
  // Handoffs between Bots (handoffWorker.mjs): the ledger's one writer, with the same (guarded) session. Its
  // daily caps count in the install's (the owner's) zone, the routine clock's; else the host's.
  const hostZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const ownerZone = async () => {
    try {
      return (await readClock(config.control.paths)).timeZone ?? hostZone;
    } catch {
      return hostZone;
    }
  };
  // Each delivery goes into a new side chat of the receiving Bot, made over the same session (handoffWorker.mjs deliveryChat).
  handoffWorker = createHandoffWorker({ watch, paths: config.control.paths, t3Url: config.t3Url, session: limitsSession, connect: t3Connector({ url: config.t3Url, session: limitsSession }), log: note, timeZone: ownerZone, limits: { botStatus: (botId) => limits.botStatus(botId) } });
  // Rooms (roomHost.mjs): every room's one writer and the only consumer of its seats' chats, same session.
  // Dev only: QA's fake agent speaks ACP, whose turns T3 records without tokens, so its rooms would pause every two turns.
  const devEstimated = config.dev ? Number.parseInt(process.env.OPEN_BOTS_DEV_ROOM_ESTIMATED_IN_ROW ?? "", 10) : Number.NaN;
  roomHost = createRoomHost({ watch, paths: config.control.paths, t3Url: config.t3Url, session: limitsSession, connect: t3Connector({ url: config.t3Url, session: limitsSession }), log: note, timeZone: ownerZone, limits: { botStatus: (botId) => limits.botStatus(botId) }, maxEstimatedInRow: Number.isInteger(devEstimated) && devEstimated > 0 ? devEstimated : null, fakeAgentAllowed: config.dev === true });
  // Automatic work: handoff and result runs, room handoff turns, and runs nobody can attribute (R5a).
  limits = createLimitsService({
    paths: config.control.paths,
    connect: t3Connector({ url: config.t3Url, session: limitsSession }),
    log: note,
    handoffRuns: async (bot) => [...(await handoffWorker.automaticRuns(bot.botId)), ...(await roomHost.automaticRuns(bot.botId)), ...((await channels?.host.automaticRuns(bot.botId)) ?? [])],
    catchUpAfterMs: devCatchUpAfterMs({ dev: config.control.paths.dev === true }),
  });
  // The fallback switch (limits/fallbackWorker.mjs): a picked fallback model answers a message its own model
  // couldn't, for a named reason; same guarded session. No server call while no Bot has one picked.
  fallbackWorker = createFallbackWorker({ paths: config.control.paths, connect: t3Connector({ url: config.t3Url, session: limitsSession }), log: note });
  // Event triggers (events/service.mjs): polls connected apps with read tools, posts a match, signed, to the
  // routine's own webhook on loopback (no ingress). Same guarded session; nothing is posted unless the guard passes.
  events = createEventsService({
    paths: config.control.paths,
    connect: t3Connector({ url: config.t3Url, session: limitsSession }),
    t3Url: config.t3Url,
    guard: () => serverGuard.check().ok,
    post,
    log: note,
    intervalMs: devEventsIntervalMs({ dev: config.control.paths.dev === true }) ?? EVENTS_INTERVAL_MS,
  });
  // The morning brief and check-ins (proactive/service.mjs): webhook routines on the primary Bot, posted
  // like event triggers (same guarded session, same server guard) only when bot-kit's silence rule says so.
  const proactivePaths = config.control.paths;
  proactive = createProactiveService({
    paths: proactivePaths,
    connect: t3Connector({ url: config.t3Url, session: limitsSession }),
    t3Url: config.t3Url,
    guard: () => serverGuard.check().ok,
    post,
    log: note,
    limits,
    reads: createReads({ paths: proactivePaths, overview: connectorsOverview, catalog: async () => (await Executor.executorCatalog(proactivePaths, Executor.readExecutorConfig(proactivePaths, { dev: proactivePaths.dev }).config)).apps ?? null }),
    intervalMs: devProactiveIntervalMs({ dev: proactivePaths.dev === true }) ?? PROACTIVE_INTERVAL_MS,
    ...(devProactiveIntervalMs({ dev: proactivePaths.dev === true }) === null ? {} : { firstLookMs: devProactiveIntervalMs({ dev: proactivePaths.dev === true }) }),
  });
  // Chats deleted on the server directly (a phone's session): what they left, swept hourly with the same session.
  chatSweeper = createChatSweeper({ paths: config.control.paths, connect: t3Connector({ url: config.t3Url, session: limitsSession }), log: note });
  // After an ensure rewrote a Bot's AGENTS.md: its quiet sessions restart, with the same session.
  sessionRestarter = createSessionRestarter({ connect: t3Connector({ url: config.t3Url, session: limitsSession }), log: note });
  // Saved approval rules ("Always allow"): one answerer, with the launcher's own session (sr-scope).
  const ruleClaims = createClaims();
  // A destination rule needs the account its app sends as: Executor's catalog (cached in executor.mjs).
  const rulesPaths = config.control.paths;
  const executorCatalog = () => Executor.executorCatalog(rulesPaths, Executor.readExecutorConfig(rulesPaths, { dev: rulesPaths.dev }).config);
  // "Allow for this site" reads what a computer confirm's token stands for from the browser host (made below; never spent).
  const computerTokenInfo = async (botId, token) => (await computerHost?.tokenInfo?.(botId, token)) ?? null;
  rulesAnswerer = createRulesAnswerer({ watch, paths: rulesPaths, t3Url: config.t3Url, session: limitsSession, claims: ruleClaims, log: note, executorCatalog, computerTokenInfo });
  const webOrigin = `http://${config.webHost ?? "127.0.0.1"}:${config.webPort}`;
  // Channels (channels/service.mjs; docs/hld/channels.md): one gateway child per surface holds its tokens and
  // no server credential; each host delivers into a Bot's "Slack" / "Telegram" chat with the same guarded
  // session. Links open the remote web app when remote access is on, else this computer's.
  const channelPaths = config.control.paths;
  const remoteWeb = () => {
    const { record } = remoteNow();
    return record === null ? null : remoteUrls(record).web;
  };
  channels = createChannelsHub({
    paths: channelPaths,
    runDir: config.runDir,
    logFile: path.join(path.dirname(config.logFile), "channels.log"),
    t3Url: config.t3Url,
    session: limitsSession,
    connect: t3Connector({ url: config.t3Url, session: limitsSession }),
    limits: { botStatus: (botId) => limits.botStatus(botId) },
    webOrigin: () => remoteWeb() ?? webOrigin,
    remoteWeb,
    timeZone: ownerZone,
    saveToInbox: (botId, name, bytes) => uploadFile(channelPaths, botId, name, bytes),
    readOut: (botId, segments) => readOutFile(channelPaths, botId, segments),
    readModels: () => readBotsModels(channelPaths),
    log: note,
    // The cards the launcher declined while nobody was there (awayDecline.mjs, read only): the reply names them.
    hostOptions: { watch, awayDeclines: (botId, threadId, runId) => awayDeclinesOf(channelPaths, botId, { threadId, runId }), closerOf: (botId, requestId) => closerOf(channelPaths, botId, requestId) },
  });
  // Push notifications: the notifier runs its worker only while the config says push is on.
  try {
    notifier = createNotifier({
      paths: config.control.paths,
      t3: { command: config.command, env: config.extraEnv ?? {}, home: config.t3Home },
      t3Url: config.t3Url,
      defaultClickOrigin: webOrigin,
      logFile: path.join(path.dirname(config.logFile), "notifier.log"),
      runDir: config.runDir,
      guard: serverGuard,
      revoker,
      note,
      // The third sink (docs/hld/channels.md §3.5): "Also send my notifications here".
      channelSink: { state: () => channels.pushSink(), push: (message, requestIds) => channels.push(message, requestIds), closed: (event) => channels.closed(event) },
    });
  } catch (error) {
    note(`push notifications unavailable: ${error.message}`);
  }
  // Remote access: the gate while remote.json is on, re-verified every 10 minutes (remote/manager.mjs).
  const t3Port = Number(new URL(config.t3Url).port);
  // Looked up on each use, so a Tailscale installed after this started is found (Check again); a command the start named itself stays.
  const startBin = config.remote?.tailscale ?? "tailscale";
  const tailscaleCommand = () => (startBin === "tailscale" ? tailscaleBin(process.env) : startBin);
  const tailscale = (args) => runTailscale(args, { bin: tailscaleCommand(), env: { ...process.env, ...(config.remote?.tailscaleEnv ?? {}) } });
  remoteManager = createRemoteManager({
    controlDir,
    ports: { t3: t3Port, web: config.webPort, control: config.control.port },
    // No Serve mapping may reach the server itself, Executor (prod and dev) or the user's own T3.
    forbidden: [t3Port, 4312, 4399, ...[Executor.recordedExecutorPort(rulesPaths, { dev: rulesPaths.dev })].filter((port) => port !== null), ...(config.remote?.forbiddenPorts ?? [])],
    run: tailscale,
    log: note,
    onOff: (change) => controlServer?.remoteOff?.(change),
    // A phone's bearer goes upstream only to this install's server.
    upstreamGuard: () => serverGuard.check().ok,
    upstreamConnection: checkedConnection(serverGuard),
    // One origin: the router hands `/v1/*` to the launcher API and the rest to the web app, these listeners.
    destinations: { launcher: () => controlServer, web: () => webServer },
  });
  // Each Bot's own browser (computer/host.mjs): sockets for the Bots whose computer is on; browsers start on first use.
  const computerPaths = config.control.paths;
  // None where a Bot's browser can't run (macOS today): the computer routes answer 503 and the app hides it.
  computerHost = !computerRunsHere() ? null : createComputerHost({
    paths: computerPaths,
    log: note,
    isEnabled: (botId) => storedBotState(computerPaths, botId)?.computer?.enabled === true,
    // Those whose stored state says off are left out here: the listing read it already.
    botIds: async () => (await listBotsInTurns(computerPaths)).bots.filter((bot) => bot.state === null || bot.state.computer?.enabled === true).map((bot) => bot.botId),
    // A QA run's fixture sites on loopback (dev launchers only; OPEN_BOTS_COMPUTER_TEST_ALLOW, proxy.mjs).
    testAllow: computerPaths.dev === true ? testAllowFromEnv(process.env) : [],
    // "Allow for this site": the Bot's active browser-site rules (Claude Bots only; cached by the store's mtime and size).
    siteAllowed: createSiteAllowed(computerPaths, { isClaudeBot: (botId) => storedBotState(computerPaths, botId)?.providerInstanceId === RULES_INSTANCE_ID }),
  });
  // A phone's narrowed session on the server, and an approved browser's pairing, through the pinned server's CLI (remote/deviceSessions.mjs).
  const deviceSessions = createDeviceSessions({ command: config.command, env: config.extraEnv ?? {}, t3Home: config.t3Home });
  const ownEnvironmentId = () => {
    try {
      return fs.readFileSync(path.join(config.t3Home, "userdata", "environment-id"), "utf8").trim() || null;
    } catch {
      return null;
    }
  };
  // What Tailscale still needs (GET /v1/remote/setup): read at most every 3 s however many tabs ask.
  let setupRead = null;
  const remoteSetup = () => {
    if (setupRead === null || Date.now() - setupRead.at > 3_000) setupRead = { at: Date.now(), value: tailscaleReadiness({ run: tailscale }) };
    return setupRead.value;
  };
  // The web app's switch (POST /v1/remote/on): the CLI's own `turnOn`, in process, with this
  // supervisor's token, tailscale command and listeners; its words go to the log. A record from
  // before (turned off, or stopped) keeps its loopback ports and, when still free, its address.
  const remoteEnable = ({ progress, warn }) =>
    turnOnInProcess({
      root: config.control.paths.root,
      dev: config.control.paths.dev,
      t3Home: config.t3Home,
      ports: { t3: t3Port, web: config.webPort, control: config.control.port },
      token: () => readControlToken(controlDir),
      listeners: async () => ({ gate: remoteManager.gateStatus(), router: remoteManager.routerStatus() }),
      bin: tailscaleCommand(),
      log: note,
      ownEnvironmentId,
      progress,
      warn,
      stored: readRemote(controlDir),
    });
  try {
    controlServer = await startControlServer({
      ...config.control,
      computerHost,
      limits,
      events,
      proactive,
      channels,
      notifier,
      sessionRestarter,
      rulesAnswerer,
      ruleClaims,
      handoffWorker,
      roomHost,
      // A side chat's delete reads and deletes the thread through the launcher's own session.
      t3Connect: limitsSession === null ? null : t3Connector({ url: config.t3Url, session: limitsSession }),
      // "Describe a Bot": one line per draft (never the text); the apps lines too.
      log: note,
      // Apps are on by default: Executor is set up, downloaded and started in the background.
      appsOnStart: true,
      // Claude Code and Codex picked up while this runs: the Bots instances written through a short server session (providerPickup.mjs).
      providerSync: createProviderSync({ url: config.t3Url, t3: t3Cli, guard: serverGuard, revoker }),
      deviceSessions,
      // An approved browser's pairing goes to the server's port only while this install's server holds it.
      browserPairing: {
        serverUrl: config.t3Url,
        mint: guardedBrowserPairing(deviceSessions, serverGuard),
      },
      remoteEnable,
      remoteSetup,
      remoteVerifier: () => remoteManager.verifyNow(),
      gateStatus: () => remoteManager.gateStatus(),
      routerStatus: () => remoteManager.routerStatus(),
      onRemoteOff: () => void remoteManager.tick(),
      defaultClickOrigin: webOrigin,
      // A page asks this before it sends the server anything (control/browserProof.mjs).
      serverPort: { port: serverGuard.port, look: () => lookAtServer(serverGuard, () => serverRun) },
      t3StartedAt: () => (child === null ? null : t3StartedAtIso),
      stopping: () => stoppingFor,
      onError: (error) => note(`control API error: ${error?.message ?? error}`),
    });
    note(`control API on http://127.0.0.1:${config.control.port}`);
    listeners.control = { ok: true };
  } catch (error) {
    note(`could not start the control API on port ${config.control.port}: ${error.message}`);
    listeners.control = { ok: false, code: error?.code ?? null, message: String(error?.message ?? error) };
  }
  writeState();
  // Each worker's start reads a little; the thread is given back between them, now that the API answers.
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  remoteManager.start();
  await turn();
  try {
    rulesAnswerer.start();
    note("rules answerer started (saved approval rules)");
  } catch (error) {
    note(`rules answerer not started: ${error.message}`);
  }
  await turn();
  try {
    handoffWorker.start();
    note("handoff worker started (handoffs between Bots)");
  } catch (error) {
    note(`handoff worker not started: ${error.message}`);
  }
  await turn();
  try {
    roomHost.start();
    note("room host started (rooms)");
  } catch (error) {
    note(`room host not started: ${error.message}`);
  }
  await turn();
  try {
    limits.start();
    note("limits worker started (automatic runs per Bot per day)");
    // One per state root, like the limits worker whose lock it shares.
    fallbackWorker.start();
  } catch (error) {
    note(`limits worker not started: ${error.message}`);
  }
  await turn();
  try {
    events.start();
    note(`events worker started (event routines, every ${Math.round(events.intervalMs / 1000)} s)`);
  } catch (error) {
    note(`events worker not started: ${error.message}`);
  }
  await turn();
  try {
    proactive.start();
    note(`proactive worker started (morning brief and check-ins, every ${Math.round(proactive.intervalMs / 1000)} s)`);
  } catch (error) {
    note(`proactive worker not started: ${error.message}`);
  }
  chatSweeper.start();
  note("chat sweep started (chats deleted on the server directly)");
  await turn();
  try {
    channels.start();
    note("channels started (Slack and Telegram: each gateway runs while it has tokens and is on)");
  } catch (error) {
    note(`channels not started: ${error.message}`);
  }
  if (computerHost === null) note("computer host off (a Bot's browser runs on Linux only)");
  else
    computerHost.start().then(
      () => note("computer host started (each Bot's own browser)"),
      (error) => note(`computer host not started: ${error?.message ?? error}`),
    );
  try {
    notifier?.reload();
  } catch (error) {
    note(`could not start push notifications: ${error.message}`);
  }
}
