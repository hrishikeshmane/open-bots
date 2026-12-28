// `openbots executor <setup|start|stop|status|off>`: the Executor lifecycle for a self-hoster.
//
//   openbots executor setup [--executor-port N] [--data-dir D] [--catalog-url U] managed (default): the launcher mints Executor's
//                                                   keys in <state>/executor/secrets and supervises
//                                                   `executor serve` (pinned) next to T3
//   openbots executor setup --external --url U --key-file F [--data-dir D]
//                                                   you run Executor yourself (e.g. as its own Unix user)
//   openbots executor setup --fake [--fixture F]    dev only: the connectors-mcp fake backend (QA)
//   openbots executor start | stop | status [--json] | off
//
// Apps are on by default: a launcher that starts gets them ready in the background
// (`appsStartPlan`, control/server.mjs) unless `off` turned them off; `openbots stop` stops a
// managed Executor too. Setup rewrites the bots
// settings so the key file and data dir are read- and write-denied to Bots before any Bot uses
// connectors.
import * as fs from "node:fs";
import * as path from "node:path";

import { ensureBotsSettings, ensureBotsSettingsWhenFree } from "./control/botsSettings.mjs";
import { assertManagedRoots, controlPaths } from "./control/config.mjs";
import { connectorBotIds, readInstalled } from "./control/connectors.mjs";
import {
  askedExecutorPort,
  checkKeyFile,
  CONNECTORS_CLI,
  DEFAULT_CATALOG_URL,
  ensureManagedKeys,
  envExecutorPort,
  EXECUTOR_PORT_ENV,
  executorCompat,
  executorFirstPort,
  executorHostProblem,
  executorPortBusy,
  executorPortUser,
  executorStatus,
  freeExecutorPort,
  holdFakeExecutor,
  installFakeFixture,
  probeExecutor,
  readAppsOff,
  readExecutorConfig,
  writeExecutorConfig,
} from "./control/executor.mjs";
import { allowedHttpOrigins, setUpUnlessTurnedOff, sidecarStatus, startSidecar, stopSidecar, turnOffExecutor } from "./control/executorSidecar.mjs";
import { refreshGrants } from "./control/grants.mjs";
import { compatTools } from "./executorCompat.mjs";
import { ensureExecutorRuntime } from "./executorFetch.mjs";
import { REPO_ROOT } from "./paths.mjs";
import { leftWords } from "./processGroup.mjs";
import { wordOf } from "./statusWords.mjs";

const DEFAULT_FIXTURE = path.join(REPO_ROOT, "packages", "connectors-mcp", "integration", "fake-executor.json");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** A managed Executor's port, from its config's URL. */
const portOf = (url) => Number(new URL(url).port || 80);

/** "port 4312 on this computer is in use by another program (pid 4242, python3)": the apps' own words (the web app shows them: no command, no "Executor"). */
const portWords = (port, code, by) => (code === "EADDRINUSE" ? `port ${port} on this computer is in use by ${by ?? "another program"}` : `port ${port} on this computer can't be opened (${code})`);

/** The CLI's words for a refused port: the apps' words, then the fix (`free`: a port to move to, or null). */
const movePortLine = ({ message, code }, free) =>
  `${message}, so Executor can't start there: ${code === "EADDRINUSE" ? "stop that program, or " : ""}move apps with \`openbots executor setup --executor-port ${free ?? "<a free port>"}\`, then \`openbots executor start\``;

/**
 * Why a managed Executor can't listen on `port` now, as the Error turnOnExecutor throws
 * (`reason: "port"`, `port`, `code`; its message is portWords'), or null. With `config`, null
 * as well once this install's own sidecar runs (another process just started it), and a busy
 * port is tried again for `settleMs`: right after a stop its socket may still be closing.
 */
async function portRefusal(paths, port, { config = null, bindError, settleMs = 0 } = {}) {
  const deadline = Date.now() + settleMs;
  for (;;) {
    if (config !== null && sidecarStatus(paths, config).running) return null;
    const code = await executorPortBusy(port, { bindError });
    if (code === null) return null;
    if (Date.now() >= deadline) return Object.assign(new Error(portWords(port, code, code === "EADDRINUSE" ? executorPortUser(paths, port) : null)), { reason: "port", port, code });
    await sleep(250);
  }
}

/**
 * Once Executor answers at `config.url`: when an installed Bot's apps still reach another address
 * (it moved: `openbots executor setup --executor-port`), or run another version's adapter (an update:
 * the one before checked nothing about who holds the vault's port), every installed Bot is rewritten for this
 * one (grants.mjs `refreshGrants`, from the catalog of the Executor that answers now). The
 * launcher's ensure never does it: it checks each Bot's .mcp.json against its install record, not
 * executor.json. `{ refreshed, failed }`, or null when no Bot needed it.
 */
async function followAddress(paths, config, { dev, refresh }) {
  if (config.url === undefined) return null;
  const elsewhere = connectorBotIds(paths.connectorsDir).some((botId) => {
    try {
      const entry = readInstalled(paths.connectorsDir, botId)?.entry;
      const url = entry?.env.CONNECTORS_EXECUTOR_URL;
      return url !== undefined && (url !== config.url || entry.args[0] !== CONNECTORS_CLI);
    } catch {
      return false;
    }
  });
  return elsewhere ? refresh(paths, {}, { dev }) : null;
}

/**
 * The managed Executor's runtime for this computer: the pinned release, patched to load OpenBots'
 * own system libraries when this system's glibc is too old for it (executorCompat.mjs; the glibc
 * tree and patchelf are fetched once, by sha256, and `log` says so). Options go to ensureExecutorRuntime.
 */
export async function managedRuntime(paths, { compat = executorCompat(), tools = compatTools, ensure = ensureExecutorRuntime, ...options } = {}) {
  const log = options.log ?? (() => {});
  return ensure(paths, { ...options, compat: compat ? await tools(paths, { log }) : null });
}

/** Re-applies the bots settings when the bots dir exists (so the Executor paths are denied now). */
export function reapply(paths) {
  if (!fs.existsSync(paths.claudeBotsDir)) return false;
  ensureBotsSettings(paths);
  return true;
}

/** `reapply` for the launcher's thread: another process's ensure is waited for off it. */
async function reapplyWhenFree(paths) {
  if (!fs.existsSync(paths.claudeBotsDir)) return false;
  await ensureBotsSettingsWhenFree(paths);
  return true;
}

/**
 * What's wrong with a managed Executor, as one line for `openbots status` and `executor status`,
 * or null: this computer can't run it (executorHostProblem), another program holds its port while
 * it is down (`held`: heldPort's answer), its sidecar gave up after it kept crashing, or it keeps
 * crashing now. `sidecar` is sidecarStatus's answer.
 */
export function executorTrouble(sidecar, { hostProblem = executorHostProblem(), held = null } = {}) {
  if (hostProblem) return `${hostProblem}, so Executor can't run here: \`openbots executor off\` turns apps off`;
  if (sidecar === null || sidecar === undefined) return null;
  if (held !== null) return movePortLine({ message: portWords(held.port, "EADDRINUSE", held.by), code: "EADDRINUSE" }, null);
  const exit = sidecar.lastExit ? `; last exit ${sidecar.lastExit.signal ? `signal ${sidecar.lastExit.signal}` : `code ${sidecar.lastExit.code}`}` : "";
  if (sidecar.gaveUp) return `Executor stopped: it crashed ${sidecar.quickFailures} times in a row right after starting${exit} (log ${sidecar.log}); \`openbots executor start\` tries again`;
  if (sidecar.running && sidecar.quickFailures >= 2) return `Executor keeps crashing: ${sidecar.quickFailures} times in a row${exit} (log ${sidecar.log})`;
  return null;
}

/** A managed Executor's port held by someone the listener table names while its sidecar is down: `{ port, by }`, or null (no bind: `status` stays sync). */
function heldPort(paths, url, sidecar) {
  if (!url || !sidecar || sidecar.running) return null;
  const by = executorPortUser(paths, portOf(url));
  return by === null ? null : { port: portOf(url), by };
}

/** `executorTrouble` for this install's managed Executor (null when there is none, or it is fine). */
export function managedExecutorTrouble(layout) {
  const paths = controlPaths(layout);
  const { config } = readExecutorConfig(paths, { dev: layout.dev });
  if (config?.mode !== "managed") return null;
  const sidecar = sidecarStatus(paths, config);
  return executorTrouble(sidecar, { held: heldPort(paths, config.url, sidecar) });
}

/**
 * Whether a launcher that just started gets apps ready by itself (`turnOnExecutor` in the
 * background: set up, download, check, start), as `{ ensure: true }` or `{ ensure: false, why }`.
 * Apps are on unless the owner turned them off (`readAppsOff`). Left alone: a computer that can't
 * run a managed Executor, and one whose sidecar gave up after crashing (sidecar.mjs: its crash
 * limit holds across launcher starts; `openbots executor start` tries again). A dev launcher
 * starts the Executor it has and never sets one up by itself (QA scripts own its apps).
 */
export function appsStartPlan(paths, { dev = false, hostProblem = executorHostProblem() } = {}) {
  const { config, problem } = readExecutorConfig(paths, { dev });
  if (problem) return { ensure: false, why: problem };
  if (config === null && readAppsOff(paths) !== null) return { ensure: false, why: "you turned them off (`openbots executor setup` turns them on)" };
  if (config === null && dev) return { ensure: false, why: "not set up (a dev launcher never sets them up by itself)" };
  if (config === null || config.mode === "managed") {
    if (hostProblem) return { ensure: false, why: hostProblem };
    if (config !== null && sidecarStatus(paths, config).gaveUp) return { ensure: false, why: "Executor gave up after crashing right after each start; `openbots executor start` tries again" };
  }
  return { ensure: true, why: null };
}

/** `openbots status`' words for a managed Executor on OpenBots' own system libraries, or null (`compat`: executorCompat's answer). */
export function compatWords(compat = executorCompat()) {
  return compat ? `running with OpenBots' own system libraries (this system's glibc ${compat.glibc} is older than they need)` : null;
}

/** `openbots status`' apps line for this install, or null: only a managed Executor on OpenBots' own system libraries has one. */
export function managedAppsLine(layout, { compat = executorCompat(), hostProblem = executorHostProblem() } = {}) {
  const paths = controlPaths(layout);
  const { config } = readExecutorConfig(paths, { dev: layout.dev });
  if (config?.mode !== "managed" || hostProblem || !compat) return null;
  return `apps: ${sidecarStatus(paths, config).running ? compatWords(compat) : `stopped; they run with OpenBots' own system libraries here (glibc ${compat.glibc})`}`;
}

/** Stops a managed Executor. Resolves `{ gone, pids, group }`, as the launcher's own stop does (cli/lifecycle.mjs stopUnlocked). */
export async function stopManagedExecutor(layout, say) {
  const paths = controlPaths(layout);
  const result = await stopSidecar(paths);
  if (result.stopped) say(`stopped Executor (sidecar pid ${result.pid})`);
  return { gone: result.gone, pids: result.pids, group: result.pid ?? null };
}

/**
 * `openbots executor setup` as a function (the CLI, `openbots setup` and `turnOnExecutor` share
 * it): writes executor.json for `mode` (managed by default: keys minted once in
 * <state>/executor/secrets), then rewrites the bots settings so the key file and data dir are
 * denied to Bots before any Bot uses an app. A managed one set up again keeps what this call
 * doesn't change: its port (Bots' apps reach it there), data dir, catalog and the origins the web
 * app added; a first one gets the default port unless `port` says another. `{ config, keys,
 * reapplied }`. Throws on a bad input.
 */
export function setUpExecutor(paths, { dev = false, mode = "managed", fixture, url, keyFile, dataDir, port, catalogUrl, deferReapply = false } = {}) {
  let config;
  let keys = null;
  if (mode === "fake") {
    if (!dev) throw new Error("the fake Executor is for --dev only");
    const installed = installFakeFixture(paths, path.resolve(fixture ?? DEFAULT_FIXTURE));
    config = writeExecutorConfig(paths, { version: 1, mode: "fake", fixture: installed }, { dev });
  } else if (mode === "external") {
    const file = path.resolve(keyFile);
    const check = checkKeyFile(file);
    if (!check.ok) throw new Error(`the key file ${check.problem}`);
    config = writeExecutorConfig(paths, { version: 1, mode: "external", url, keyFile: file, ...(dataDir ? { dataDir: path.resolve(dataDir) } : {}) }, { dev });
  } else {
    keys = ensureManagedKeys(paths);
    const before = readExecutorConfig(paths, { dev }).config;
    const kept = before?.mode === "managed" ? before : null;
    config = writeExecutorConfig(
      paths,
      {
        version: 1,
        mode: "managed",
        port: Number(port ?? (kept ? portOf(kept.url) : executorFirstPort(paths, { dev }))),
        keyFile: keys.keyFile,
        dataDir: dataDir ? path.resolve(dataDir) : kept?.dataDir,
        catalogUrl: catalogUrl || kept?.catalogUrl,
        localOrigins: kept?.localOrigins,
        callbackOrigins: kept?.callbackOrigins,
      },
      { dev },
    );
  }
  // `deferReapply`: the caller re-applies them itself, before anything uses the new config (turnOnExecutor).
  return { config, keys, reapplied: deferReapply ? null : reapply(paths) };
}

/**
 * Turn on apps: what `openbots executor setup` then `openbots executor start` do, in one step,
 * for the launcher's start (`appsStartPlan`) and its `POST /v1/executor/turn-on`. An Executor
 * already set up is kept as it is (managed: started if it is down; external or fake: nothing to
 * start); none yet is set up managed (`fake: true`, a dev launcher's QA, the fake instead).
 * A managed one runs the pinned release (executorFetch.mjs: downloaded and checked on the first
 * start). `onProgress(percent)` (0-100) as it goes: the download is most of it.
 * A first managed setup takes `port` when given, else `OPEN_BOTS_EXECUTOR_PORT` from `env` (never
 * another), else executorFirstPort or the next free one up (freeExecutorPort). A port someone else holds (`reason: "port"`) is refused before
 * anything is written, downloaded or started: a recorded one is never moved, since every Bot's
 * apps carry its address.
 * Resolves `{ mode, setUp, started, reachable, error, declined, port, refreshed }` once it answers
 * or `timeoutMs` passes; `declined: "off"`: apps were turned off meanwhile, so nothing was
 * started. `port`: a managed Executor's; `refreshed`: followAddress's answer.
 */
export async function turnOnExecutor(
  paths,
  { dev = false, fake = false, port, env = process.env, timeoutMs = 120_000, hostProblem = executorHostProblem(), onProgress = () => {}, ensureRuntime = managedRuntime, bindError, portSettleMs = 2_000, refresh = refreshGrants } = {},
) {
  const read = readExecutorConfig(paths, { dev });
  if (read.config === null && read.problem) throw new Error(read.problem);
  // A managed Executor this computer can't run is never set up or started (QA v0.4 bug 4).
  if (hostProblem && !fake && (read.config === null || read.config.mode === "managed")) throw Object.assign(new Error(hostProblem), { reason: "host" });
  let config = read.config;
  const setUp = config === null;
  // The owner's off as this began: one written while the ports are checked is never undone below.
  const offBefore = readAppsOff(paths);
  const declinedOff = () => ({ mode: null, setUp: false, started: false, reachable: false, error: null, declined: "off" });
  if (config === null && !fake) {
    const fromEnv = port === undefined ? envExecutorPort(env) : undefined;
    const asked = port !== undefined ? askedExecutorPort(paths, port) : fromEnv !== undefined ? askedExecutorPort(paths, fromEnv, { name: EXECUTOR_PORT_ENV }) : null;
    const refusal = asked === null ? null : await portRefusal(paths, asked, { bindError });
    if (refusal) throw refusal;
    const chosen = asked ?? (await freeExecutorPort(paths, { dev, bindError }));
    config = await setUpUnlessTurnedOff(paths, offBefore, () => setUpExecutor(paths, { dev, port: chosen, deferReapply: true }).config);
    if (config === null) return declinedOff();
    await reapplyWhenFree(paths);
  } else if (config === null) {
    config = await setUpUnlessTurnedOff(paths, offBefore, () => setUpExecutor(paths, { dev, mode: "fake", deferReapply: true }).config);
    if (config === null) return declinedOff();
    await reapplyWhenFree(paths);
  }
  let started = false;
  if (config.mode === "managed") {
    const refusal = setUp ? null : await portRefusal(paths, portOf(config.url), { config, bindError, settleMs: portSettleMs });
    if (refusal) throw refusal;
    // The download is 0-90 %, unpacking and the trial 90-95 %, Executor's first start the rest.
    // Its download or its checks failed (`install`): nothing was installed; another computer is the way on.
    const runtime = await ensureRuntime(paths, { onProgress: ({ phase, percent }) => onProgress(phase === "download" ? Math.round(percent * 0.9) : phase === "unpack" ? 90 : 93) }).catch((error) => {
      throw Object.assign(new Error(error.message), { reason: "install" });
    });
    onProgress(95);
    const result = await startSidecar(paths, { runtime, probe: () => probeExecutor(config), timeoutMs });
    if (result.declined === "off") return { mode: config.mode, setUp, started: false, reachable: false, error: null, declined: "off" };
    started = result.started;
    if (result.keys?.problem) throw new Error(result.keys.problem);
  }
  const probe = await probeExecutor(config);
  const refreshed = probe.reachable ? await followAddress(paths, config, { dev, refresh }) : null;
  return { mode: config.mode, setUp, started, reachable: probe.reachable, error: probe.error, declined: null, port: config.mode === "managed" ? portOf(config.url) : null, refreshed };
}

/** `openbots executor <sub>`. `bindError` (ports.mjs `portBindError`) and `ensureRuntime` are for tests. */
export async function executorCommand(sub, values, layout, { say, die, bindError, ensureRuntime = managedRuntime, env = process.env }) {
  const paths = assertManagedRoots(controlPaths(layout));
  const dev = layout.dev;
  switch (sub) {
    case "setup": {
      if (values.fake && !dev) die("the fake Executor is for --dev only", "USAGE");
      if (values.external && (!values.url || !values["key-file"])) die("--external needs --url and --key-file", "USAGE");
      const mode = values.fake ? "fake" : values.external ? "external" : "managed";
      const before = readExecutorConfig(paths, { dev }).config;
      const kept = before?.mode === "managed" ? before : null;
      let port;
      // A first setup takes OPEN_BOTS_EXECUTOR_PORT like --executor-port; one set up keeps its port unless the flag moves it.
      const askedRaw = values["executor-port"] ?? (kept === null ? envExecutorPort(env) : undefined);
      const askedName = values["executor-port"] !== undefined ? "--executor-port" : EXECUTOR_PORT_ENV;
      if (mode === "managed" && askedRaw !== undefined) {
        try {
          port = askedExecutorPort(paths, askedRaw, { name: askedName });
        } catch (error) {
          die(error.message, "USAGE");
        }
        const ours = kept !== null && portOf(kept.url) === port && sidecarStatus(paths, kept).running;
        const refusal = ours ? null : await portRefusal(paths, port, { bindError });
        if (refusal) {
          const free = await freeExecutorPort(paths, { dev, bindError }).catch(() => null);
          die(`${refusal.message}; nothing changed: pick another with --executor-port${free === null ? "" : `, such as ${free}`}`, "EXECUTOR_FAILED");
        }
      } else if (mode === "managed" && kept === null) {
        const usual = executorFirstPort(paths, { dev });
        try {
          port = await freeExecutorPort(paths, { dev, bindError });
        } catch (error) {
          die(`${error.message}: pick a port with --executor-port`, "EXECUTOR_FAILED");
        }
        if (port !== usual) say(`port ${usual} is in use on this computer, so Executor uses port ${port}`);
      }
      // Not over a QA run that is using the shared fake Executor now (holdFakeExecutor).
      const release = values.fake ? await holdFakeExecutor(layout, { say }) : () => {};
      let result;
      try {
        result = setUpExecutor(paths, {
          dev,
          mode,
          fixture: values.fixture,
          url: values.url,
          keyFile: values["key-file"],
          dataDir: values["data-dir"],
          port,
          catalogUrl: values["catalog-url"],
        });
      } catch (error) {
        die(error.message, wordOf(error, "EXECUTOR_FAILED"));
      } finally {
        release();
      }
      const { config, keys } = result;
      if (keys) say(keys.minted ? `minted Executor keys in ${path.dirname(keys.keyFile)} (0600)` : `reusing Executor keys in ${path.dirname(keys.keyFile)}`);
      say(`Executor: ${config.mode}${config.url ? ` at ${config.url}` : ""}`);
      if (result.reapplied) say("bots settings rewritten: Executor's key file and data dir are denied to Bots");
      if (kept !== null && config.mode === "managed" && portOf(kept.url) !== portOf(config.url)) {
        // A running one serves the old port. The Bots are rewritten only once one answers on the new
        // port (followAddress, at the next start): their bundles come from its catalog.
        const stopped = await stopSidecar(paths);
        if (stopped.stopped) say(`stopped Executor on port ${portOf(kept.url)} (sidecar pid ${stopped.pid})`);
        else if (!stopped.gone) say(leftWords(stopped.pids, stopped.pid));
        say(`apps moved from port ${portOf(kept.url)} to ${portOf(config.url)}: \`openbots executor start\` starts them there, and every Bot's apps follow`);
      } else if (config.mode === "managed") say("start it with `openbots executor start` (or `openbots start`)");
      if (config.mode === "external") {
        // What OpenBots needs from an Executor it doesn't run (research 22 §3, §4): the apps catalog, and sign-ins that come back to OpenBots.
        const origins = allowedHttpOrigins(paths, config);
        say(`for the apps catalog, run it with EXECUTOR_CATALOG_URL=${DEFAULT_CATALOG_URL}`);
        say(`so sign-ins come back to OpenBots, also with EXECUTOR_URL_ALLOW_HTTP_ORIGINS='${JSON.stringify(origins.length > 0 ? origins : ["http://127.0.0.1:<the OpenBots web port>"])}' (OpenBots' web origins; its return page is /apps/callback)`);
      }
      return;
    }
    case "start": {
      const { config, problem } = readExecutorConfig(paths, { dev });
      if (config === null) die(problem ?? "Executor is not set up: `openbots executor setup`", "EXECUTOR_NOT_SET_UP");
      if (config.mode !== "managed") die(`Executor is ${config.mode}: the launcher does not run it`, "EXECUTOR_FAILED");
      const hostProblem = executorHostProblem();
      if (hostProblem) die(hostProblem, "EXECUTOR_FAILED");
      const refusal = await portRefusal(paths, portOf(config.url), { config, bindError, settleMs: 2_000 });
      if (refusal) die(movePortLine(refusal, await freeExecutorPort(paths, { dev, bindError }).catch(() => null)), "EXECUTOR_FAILED");
      let runtime;
      try {
        runtime = await ensureRuntime(paths, { log: say });
      } catch (error) {
        die(`could not install Executor: ${error.message}`, "EXECUTOR_FAILED");
      }
      const result = await startSidecar(paths, { runtime, probe: () => probeExecutor(config), log: say });
      if (result.declined === "off") die("apps were turned off meanwhile: `openbots executor setup` turns them on", "EXECUTOR_NOT_SET_UP");
      const probe = await probeExecutor(config);
      say(`${result.started ? "started" : "already running"}: Executor ${config.executorVersion} at ${config.url} (sidecar pid ${result.pid}); ${probe.reachable ? "answering" : `not answering yet (${probe.error}); log ${result.log}`}`);
      const moved = probe.reachable ? await followAddress(paths, config, { dev, refresh: refreshGrants }) : null;
      if (moved) say(`Bots' apps now reach it at ${config.url}: ${moved.refreshed.join(", ") || "none"}${moved.failed.length > 0 ? `; not moved: ${moved.failed.map((item) => `${item.botId} (${item.error})`).join("; ")}` : ""}`);
      if (result.keys?.problem) say(`warning: ${result.keys.problem}`);
      if (runtime.compat) say(`apps: ${compatWords()}`);
      return;
    }
    case "stop": {
      const result = await stopSidecar(paths);
      if (!result.gone) die(result.pids === null ? leftWords(null, result.pid) : `Executor (pid ${result.pids.join(", ")}) could not be stopped: ${result.pids.length === 1 ? "it still runs" : "they still run"}`, "SERVER_NOT_STOPPED");
      say(result.stopped ? `stopped (sidecar pid ${result.pid})` : "not running");
      return;
    }
    case "status": {
      const status = await executorStatus(paths, { dev, sidecar: (config) => sidecarStatus(paths, config) });
      if (values.json) {
        process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
        return;
      }
      if (!status.configured) {
        say(`not set up${status.problems.length ? ` (${status.problems.join("; ")})` : ""}: \`openbots executor setup\``);
        return;
      }
      say(`${status.mode}${status.url ? ` at ${status.url}` : ""}: ${status.reachable ? "answering" : `not answering (${status.error})`}`);
      if (status.keyFile && !status.keyFile.ok) say(`key file ${status.keyFile.path}: ${status.keyFile.problem}`);
      if (status.protection && !status.protection.ok) say(`not denied to Bots yet: ${status.protection.uncovered.join(", ") || status.protection.settings}`);
      if (status.sidecar) say(`sidecar: ${status.sidecar.running ? `pid ${status.sidecar.pid}, ${status.sidecar.restarts} restarts` : status.sidecar.gaveUp ? "gave up" : "stopped"}; log ${status.sidecar.log}`);
      const trouble = status.mode === "managed" ? executorTrouble(status.sidecar, { hostProblem: status.hostProblem, held: heldPort(paths, status.url, status.sidecar) }) : null;
      if (trouble) say(`! ${trouble}`);
      for (const finding of status.findings) say(`${finding.level}: ${finding.message}`);
      for (const problem of status.problems) say(`warning: ${problem}`);
      return;
    }
    case "off": {
      const fake = readExecutorConfig(paths, { dev }).config?.mode === "fake";
      const release = fake ? await holdFakeExecutor(layout, { say }) : () => {};
      let result;
      try {
        result = await turnOffExecutor(paths, { by: "openbots executor off", log: say });
      } finally {
        release();
      }
      reapply(paths);
      if (!result.gone) say(leftWords(result.pids, result.pid));
      say(`${result.removed ? "Executor config removed (its data and keys stay in place); Bots keep their grants but their adapters can't reach it" : "Executor was not set up"}. Apps stay off until you turn them on: \`openbots executor setup\`, or Connect apps in the web app`);
      return;
    }
    default:
      die("usage: openbots executor setup [--external --url U --key-file F | --fake] | start | stop | status [--json] | off", "USAGE");
  }
}
