// The managed Executor: `executor serve` supervised by its own detached sidecar process
// (src/sidecar.mjs), started as the launcher starts (apps are on by default: executorCli.mjs
// `appsStartPlan`) and by `openbots executor start`, stopped by `openbots stop` / `openbots executor stop`. It runs
// apart from the T3 supervisor, so starting, stopping or upgrading Executor never restarts T3.
//
// Everything lives in <state>/executor: data/ (PGlite vault, and keys.json: Executor reads its
// keys from there, EXECUTOR_KEY_STORAGE=file, never from its environment), secrets/{api.key,
// encryption.key} (minted once, raw, 0600; api.key is what connectors-mcp authenticates with),
// runtime/<version>-<platform>/ (the pinned release, executorFetch.mjs), logs/executor.log, run/{sidecar.pid,sidecar.json,
// state.json}. Loopback only, telemetry and update checks off. Executor still runs as the user:
// a process of the same user can read its memory (ptrace) or these files outside the Bots'
// rules; its own Unix user is the v1.1 step (CONNECTORS.md §5).
//
// One start, stop or off at a time per state dir (research 32): run/sidecar.lock (lock.mjs) is
// acquired only in `withSidecar`. Every export that changes the sidecar calls it once and runs
// the private `*Unlocked` bodies inside; no export calls another, since a nested acquire would
// wait for itself. A start re-reads executor.json under the lock, so an off that came first wins.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { APP_DIR } from "../paths.mjs";
import { cleanEnv } from "../env.mjs";
import { withLock } from "../lock.mjs";
import { DEFAULT_CATALOG_URL, executorDirs, probeExecutor, readExecutorConfig, removeExecutorConfig, validateLocalOrigin, writeAppsOff } from "./executor.mjs";
import { readAllowedOrigins } from "./token.mjs";

/**
 * The http origins on this computer a managed Executor may reach or send a browser back to
 * (`EXECUTOR_URL_ALLOW_HTTP_ORIGINS`): local apps the owner added, and bot-web's own origins (the
 * registered ones in origins.json and any a sign-in added), whose `/apps/callback` is OpenBots'
 * sign-in return page (research 22 §4). Loopback http origins only, never 3773/3774.
 */
export function allowedHttpOrigins(paths, config) {
  const origins = [...(config.localOrigins ?? []), ...(config.callbackOrigins ?? [])];
  for (const origin of readAllowedOrigins(paths.controlDir)) {
    try {
      origins.push(validateLocalOrigin(origin));
    } catch {
      // https or another host: not one Executor needs listed
    }
  }
  return [...new Set(origins)].slice(0, 40);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function runFiles(paths) {
  const dirs = executorDirs(paths);
  return { ...dirs, pidFile: path.join(dirs.runDir, "sidecar.pid"), stateFile: path.join(dirs.runDir, "state.json"), configFile: path.join(dirs.runDir, "sidecar.json") };
}

const EXEC_NAP = new Int32Array(new SharedArrayBuffer(4));

/** The sidecar's pid when it is alive and provably ours (its argv names our sidecar config). */
function livePid(files) {
  let pid;
  try {
    pid = Number(fs.readFileSync(files.pidFile, "utf8").trim()) || null;
  } catch {
    return null;
  }
  if (pid === null) return null;
  try {
    process.kill(pid, 0);
  } catch {
    return null;
  }
  // A process in the middle of exec has an empty cmdline: a sidecar spawned a moment ago (spawn
  // returns before its new image has its argv, and a wrapper `node` script execs once more). Look
  // again for up to 200 ms before calling it someone else's; a zombie or kernel thread stays empty.
  for (let look = 0; ; look += 1) {
    let cmdline;
    try {
      cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    } catch {
      return pid; // no /proc (macOS): trust the pidfile
    }
    if (cmdline !== "" || look >= 20) return cmdline.includes(files.configFile) ? pid : null;
    Atomics.wait(EXEC_NAP, 0, 0, 10);
  }
}

/**
 * `{ running, pid, childPid, startedAt, restarts, quickFailures, gaveUp, lastExit, log }` for GET
 * /v1/executor. `gaveUp`: the sidecar stopped restarting a child that kept dying young (sidecar.mjs).
 */
export function sidecarStatus(paths, config = null) {
  const files = runFiles(paths);
  const pid = livePid(files);
  let state = null;
  try {
    state = JSON.parse(fs.readFileSync(files.stateFile, "utf8"));
  } catch {
    state = null;
  }
  return {
    running: pid !== null,
    pid,
    childPid: pid !== null ? (state?.childPid ?? null) : null,
    startedAt: pid !== null ? (state?.startedAt ?? null) : null,
    restarts: state?.restarts ?? 0,
    quickFailures: state?.quickFailures ?? 0,
    gaveUp: pid === null && state?.gaveUp === true,
    lastExit: state?.lastExit ?? null,
    log: files.logFile,
    /** Where its keys live (read-only check): `env` (a legacy data dir) comes with a problem to show. */
    keys: config === null ? null : managedKeyState(paths, config),
  };
}

/**
 * Where the managed Executor reads its keys. Executor (2.0.0-beta.18 to beta.37) keeps them in
 * `<data>/keys.json` (0600) when told `EXECUTOR_KEY_STORAGE=file`, or when a new data dir
 * already holds one; its `installation.json` records the choice (`file`, `external` = keys in
 * the environment, `ready` = OS keychain) and it never switches on its own.
 *   - a new data dir (no installation.json, no vault yet): we write keys.json from our minted
 *     keys, so the keys are in no process environment (/proc/<pid>/environ is readable by any
 *     process of the same user);
 *   - `file`: keys.json must hold our API key;
 *   - `external` (made by an earlier build that passed env keys): env keys, reported as such;
 *   - anything else: refused (the launcher could not authenticate to it).
 * Returns `{ storage: "file" | "env", problem }`.
 */
export function managedKeyStorage(paths, config) {
  const current = managedKeyState(paths, config);
  if (current.storage !== "new") return current;
  const dirs = executorDirs(paths);
  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(config.dataDir, 0o700);
  const keysFile = path.join(config.dataDir, "keys.json");
  const apiKey = fs.readFileSync(config.keyFile, "utf8").trim();
  const encryptionKey = fs.readFileSync(dirs.encryptionKeyFile, "utf8").trim();
  const fd = fs.openSync(keysFile, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try {
    fs.writeSync(fd, JSON.stringify({ apiKey, encryptionKey }));
  } finally {
    fs.closeSync(fd);
  }
  fs.chmodSync(keysFile, 0o600);
  return { storage: "file", problem: null };
}

/** The legacy data dir's line (`installation.json` `external`): GET /v1/executor and readiness show it. */
export const ENV_KEYS_PROBLEM =
  "This Executor data dir takes its keys from the environment (made by an earlier OpenBots), so any process of your user can read them in /proc. To keep them in keys.json: `openbots executor stop`, `openbots executor setup --data-dir <a new dir>`, `openbots executor start`, then connect your accounts again there.";

/**
 * What `managedKeyStorage` would find, without writing anything (status reads this):
 * `{ storage: "file" | "env" | "new" | null, problem }`. `new`: a fresh data dir that gets keys.json at start.
 */
export function managedKeyState(paths, config) {
  const dataDir = config.dataDir;
  const keysFile = path.join(dataDir, "keys.json");
  let state = null;
  try {
    state = JSON.parse(fs.readFileSync(path.join(dataDir, "installation.json"), "utf8"))?.state ?? null;
  } catch (error) {
    if (error.code !== "ENOENT") return { storage: null, problem: `Executor's installation.json is unreadable (${error.code ?? "invalid JSON"})` };
  }
  if (state === "external") return { storage: "env", problem: ENV_KEYS_PROBLEM };
  if (state !== null && state !== "file" && state !== "pending") return { storage: null, problem: `this Executor data dir keeps its keys in the OS keychain (${state}); use a new data dir for the managed Executor` };
  let existing = null;
  try {
    const stat = fs.lstatSync(keysFile);
    if (!stat.isFile()) return { storage: null, problem: "Executor's keys.json is not a regular file" };
    existing = JSON.parse(fs.readFileSync(keysFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") return { storage: null, problem: `Executor's keys.json is unreadable (${error.code ?? "invalid JSON"})` };
  }
  if (existing === null) {
    if (state === null && ["executor.pglite", "browser-auth.pglite", "mcp-auth.pglite"].some((name) => fs.existsSync(path.join(dataDir, name)))) {
      return { storage: null, problem: "this Executor data dir has a vault but no installation record; restore its installation.json or use a new data dir" };
    }
    return { storage: "new", problem: null };
  }
  let apiKey = null;
  try {
    apiKey = fs.readFileSync(config.keyFile, "utf8").trim();
  } catch {
    apiKey = null;
  }
  if (existing?.apiKey !== apiKey) return { storage: null, problem: "Executor's keys.json holds another API key than the launcher's; restore secrets/api.key or use a new data dir" };
  return { storage: "file", problem: null };
}

/**
 * The command line and environment of `executor serve` for a managed config: the pinned release
 * runtime (executorFetch.mjs `ensureExecutorRuntime`, its `binary`).
 */
export function managedCommand(paths, config, { runtime, storage = "file" } = {}) {
  if (typeof runtime?.binary !== "string") throw new Error("the managed Executor has no runtime installed");
  const dirs = executorDirs(paths);
  const port = new URL(config.url).port || "4312";
  const allowed = allowedHttpOrigins(paths, config);
  const env = {
    DO_NOT_TRACK: "1",
    EXECUTOR_DISABLE_ANALYTICS: "1",
    EXECUTOR_NO_UPDATE_CHECK: "1",
    EXECUTOR_DATA_DIR: config.dataDir,
    EXECUTOR_PORT: port,
    // Keys from <data>/keys.json (managedKeyStorage), never the environment.
    ...(storage === "file" ? { EXECUTOR_KEY_STORAGE: "file" } : {}),
    // Loopback http off (review r-m10 finding 4: a remote server's OAuth metadata could steer
    // Executor's discovery at http://127.0.0.1:<any port>); a local app the owner added is
    // allowed by its exact origin only.
    EXECUTOR_URL_ALLOW_LOOPBACK_HTTP: "false",
    ...(allowed.length > 0 ? { EXECUTOR_URL_ALLOW_HTTP_ORIGINS: JSON.stringify(allowed) } : {}),
    // Executor's app catalog: the public feed unless `openbots executor setup --catalog-url` named another.
    EXECUTOR_CATALOG_URL: config.catalogUrl ?? DEFAULT_CATALOG_URL,
    // workerd looks for Debian-style CA paths; point it at the host bundle when there is one.
    ...(process.env.SSL_CERT_FILE === undefined && fs.existsSync("/etc/pki/tls/certs/ca-bundle.crt") ? { SSL_CERT_FILE: "/etc/pki/tls/certs/ca-bundle.crt" } : {}),
  };
  return {
    command: runtime.binary,
    args: ["serve"],
    env,
    // Only a legacy data dir (installation.json `external`) still gets its keys this way.
    ...(storage === "env" ? { secretEnvFiles: { EXECUTOR_API_KEY: config.keyFile, EXECUTOR_ENCRYPTION_KEY: dirs.encryptionKeyFile } } : {}),
  };
}

/** The runtime the last start ran (its sidecar config), or null: a restart for new origins reuses it. */
function lastRuntime(files) {
  try {
    const runtime = JSON.parse(fs.readFileSync(files.configFile, "utf8")).runtime;
    return typeof runtime?.binary === "string" && fs.existsSync(runtime.binary) ? runtime : null;
  } catch {
    return null;
  }
}

/** How long a caller waits for another process's start, stop or off (a stop takes up to 15 s). */
const SIDECAR_WAIT_MS = 60_000;

/** Runs `fn(files)` holding run/sidecar.lock: the only place it is acquired. */
async function withSidecar(paths, fn, log = () => {}) {
  const files = runFiles(paths);
  fs.mkdirSync(files.runDir, { recursive: true, mode: 0o700 });
  return withLock(path.join(files.runDir, "sidecar.lock"), () => fn(files), {
    timeoutMs: SIDECAR_WAIT_MS,
    onWait: (pid) => log(`waiting for another OpenBots process (pid ${pid ?? "?"}) starting or stopping Executor`),
  });
}

/**
 * Under the lock: `{ started, declined, config }`. executor.json as it is now must be managed, else
 * `declined: "off"` (apps were turned off while this caller got the runtime). A live sidecar is
 * joined (`started: false`). Without `runtime` it runs the one the last start ran.
 */
function startUnlocked(paths, files, given) {
  const { config } = readExecutorConfig(paths, { dev: paths.dev === true });
  if (config?.mode !== "managed") return { started: false, declined: "off", config: null };
  if (livePid(files) !== null) return { started: false, declined: null, config };
  const runtime = given ?? lastRuntime(files);
  for (const dir of [files.runDir, path.dirname(files.logFile), config.dataDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keys = managedKeyStorage(paths, config);
  if (keys.storage === null) throw new Error(`the managed Executor cannot start: ${keys.problem}`);
  const spec = managedCommand(paths, config, { runtime, storage: keys.storage });
  // A state file a sidecar that gave up left behind (sidecarStatus `gaveUp`) goes with this new try.
  fs.rmSync(files.stateFile, { force: true });
  const sidecarConfig = { name: "executor", cwd: files.dir, logFile: files.logFile, pidFile: files.pidFile, stateFile: files.stateFile, ...spec, runtime: { dir: runtime.dir ?? null, binary: runtime.binary, compat: runtime.compat ?? null } };
  fs.writeFileSync(files.configFile, `${JSON.stringify(sidecarConfig, null, 2)}\n`, { mode: 0o600 });
  const out = fs.openSync(files.logFile, "a", 0o600);
  const child = spawn(process.execPath, [path.join(APP_DIR, "src", "sidecar.mjs"), files.configFile], { detached: true, stdio: ["ignore", out, out], env: cleanEnv() });
  child.unref();
  fs.closeSync(out);
  // Renamed into place, as the sidecar writes it too (sidecar.mjs `writeWhole`): status reads run
  // outside the lock, and a truncated pid file reads as no sidecar.
  const tmp = `${files.pidFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${child.pid}\n`);
  fs.renameSync(tmp, files.pidFile);
  return { started: true, declined: null, config };
}

/** Under the lock: stops the sidecar (its process group: the sidecar and Executor). */
async function stopUnlocked(files) {
  const pid = livePid(files);
  if (pid === null) {
    fs.rmSync(files.pidFile, { force: true });
    return { stopped: false };
  }
  const signal = (name) => {
    try {
      process.kill(-pid, name);
    } catch {
      try {
        process.kill(pid, name);
      } catch {
        // gone
      }
    }
  };
  signal("SIGTERM");
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && livePid(files) !== null) await sleep(250);
  if (livePid(files) !== null) signal("SIGKILL");
  fs.rmSync(files.pidFile, { force: true });
  fs.rmSync(files.stateFile, { force: true });
  return { stopped: true, pid };
}

/** After the lock: waits until Executor answers `probe`, its sidecar dies, or `timeoutMs` passes; then its status. */
async function answered(paths, { started, declined, config }, probe, timeoutMs) {
  if (declined) return { started, declined, ...sidecarStatus(paths, null) };
  const files = runFiles(paths);
  const ask = probe ?? (() => probeExecutor(config));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await ask()).reachable) break;
    if (livePid(files) === null) break;
    await sleep(1000);
  }
  return { started, declined, ...sidecarStatus(paths, config) };
}

/**
 * Starts the sidecar unless it runs or apps were turned off; resolves its status once Executor
 * answers (or the timeout), also when another process had just started it.
 * `{ started, declined: null | "off", ...sidecarStatus }`.
 */
export async function startSidecar(paths, { runtime, probe, timeoutMs = 120_000, log } = {}) {
  return answered(paths, await withSidecar(paths, (files) => startUnlocked(paths, files, runtime), log), probe, timeoutMs);
}

export async function stopSidecar(paths, { log } = {}) {
  // Nothing was ever started here (its pidfile and lock live in run/): nothing to stop or make.
  if (!fs.existsSync(runFiles(paths).runDir)) return { stopped: false };
  return withSidecar(paths, stopUnlocked, log);
}

/** Stop, then start with the config now on disk (new allowed origins), in one hold: nothing starts in between. */
export async function restartSidecar(paths, { runtime, probe, timeoutMs = 60_000, log } = {}) {
  const begun = await withSidecar(
    paths,
    async (files) => {
      await stopUnlocked(files);
      return startUnlocked(paths, files, runtime);
    },
    log,
  );
  return answered(paths, begun, probe, timeoutMs);
}

/**
 * Apps off (`openbots executor off`): stops the sidecar, removes executor.json and records the
 * owner's off, in one hold, so a start waiting for the lock finds no config and declines.
 * `{ stopped, pid, removed }`.
 */
export async function turnOffExecutor(paths, { by, log } = {}) {
  return withSidecar(
    paths,
    async (files) => {
      const { stopped, pid = null } = await stopUnlocked(files);
      const removed = removeExecutorConfig(paths);
      writeAppsOff(paths, by);
      return { stopped, pid, removed };
    },
    log,
  );
}
