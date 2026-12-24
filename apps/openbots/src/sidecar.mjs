// A supervised sidecar process (the managed Executor): `node sidecar.mjs <config.json>`.
// Detached, its own process group; restarts the child with backoff (1 s to 30 s) like the T3
// supervisor, writes <pidFile> and <stateFile>, and stops the child on SIGTERM/SIGINT/SIGHUP.
// A child that keeps dying young (`maxQuickFailures` exits in a row, each within a minute of its
// start, default 5) is not started again: the sidecar records `gaveUp` in the state file, which it
// keeps, and exits 1 (QA v0.4 bug 4: an Executor that can't run on this glibc restarted forever).
// A launcher start leaves it so (executorCli.mjs `appsStartPlan`); `openbots executor start`, or
// Start apps on Connect apps, tries again.
//
// Its log (the child's output and its own lines) is rotated like the launcher's (logRotate.mjs: at
// 10 MB, two copies kept, at start and every hour): an always-on Executor's log would otherwise grow
// without limit. The test-only `rotateAtBytes` and `rotateEveryMs` shrink both.
//
// Config: { name, command, args, cwd, env, secretEnvFiles: { VAR: file }, logFile, pidFile, stateFile, maxQuickFailures?, rotateAtBytes?, rotateEveryMs? }.
// Secrets never sit in the config: each `secretEnvFiles` entry is read (trimmed) from its file,
// which must be a regular owner-only file, right before every launch.
import { spawn } from "node:child_process";
import * as fs from "node:fs";

import { cleanEnv } from "./env.mjs";
import { ROTATE_AT_BYTES, ROTATE_EVERY_MS, rotateLog } from "./logRotate.mjs";
import { startOf } from "./ownProcess.mjs";
import { writeWhole } from "./pidFile.mjs";

const config = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const MIN_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
const HEALTHY_AFTER_MS = 60_000;
const MAX_QUICK_FAILURES = Number.isInteger(config.maxQuickFailures) && config.maxQuickFailures > 0 ? config.maxQuickFailures : 5;

let child = null;
/** When this process began: beside its pid in state.json, it says which process that is (ownProcess.mjs). */
const sidecarStarted = startOf(process.pid);
let childStarted = null;
let stopping = false;
let backoffMs = MIN_BACKOFF_MS;
let restarts = 0;
let startedAt = null;
let quickFailures = 0;
let lastExit = null;

function note(message) {
  process.stdout.write(`[${new Date().toISOString()}] ${config.name}: ${message}\n`);
}

function writeState(extra = {}) {
  const state = { name: config.name, sidecarPid: process.pid, sidecarStarted, childPid: child?.pid ?? null, childStarted: child === null ? null : childStarted, startedAt, restarts, quickFailures, lastExit, updatedAt: new Date().toISOString(), ...extra };
  writeWhole(config.stateFile, `${JSON.stringify(state, null, 2)}\n`);
}

function secrets() {
  const out = {};
  for (const [name, file] of Object.entries(config.secretEnvFiles ?? {})) {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || !stat.isFile() || (stat.mode & 0o077) !== 0) throw new Error(`${file} must be a regular owner-only (0600) file`);
    out[name] = fs.readFileSync(file, "utf8").trim();
  }
  return out;
}

function launch() {
  let env;
  try {
    env = { ...cleanEnv(config.env ?? {}), ...secrets() };
  } catch (error) {
    note(`not started: ${error.message}`);
    quickFailures += 1;
    writeState({ lastError: error.message });
    return scheduleRestart();
  }
  const log = fs.openSync(config.logFile, "a", 0o600);
  fs.fchmodSync(log, 0o600);
  fs.writeSync(log, `\n=== ${new Date().toISOString()} starting ${config.command} ${config.args.join(" ")}\n`);
  const launchedAt = Date.now();
  startedAt = new Date(launchedAt).toISOString();
  child = spawn(config.command, config.args, { cwd: config.cwd, env, stdio: ["ignore", log, log] });
  childStarted = child.pid === undefined ? null : startOf(child.pid);
  fs.closeSync(log);
  writeState();
  note(`started (pid ${child.pid})`);
  child.on("exit", (code, signal) => {
    note(`exited (code ${code}, signal ${signal})`);
    child = null;
    if (stopping) return;
    if (Date.now() - launchedAt > HEALTHY_AFTER_MS) {
      backoffMs = MIN_BACKOFF_MS;
      quickFailures = 0;
    } else quickFailures += 1;
    lastExit = { code, signal, at: new Date().toISOString() };
    writeState();
    scheduleRestart();
  });
  child.on("error", (error) => note(`could not start: ${error.message}`));
}

function scheduleRestart() {
  if (quickFailures >= MAX_QUICK_FAILURES) {
    note(`gave up: it exited ${quickFailures} times in a row within a minute of starting (see above); not starting it again`);
    writeState({ gaveUp: true, childPid: null });
    fs.rmSync(config.pidFile, { force: true });
    process.exit(1);
  }
  restarts += 1;
  note(`restarting in ${backoffMs}ms`);
  setTimeout(launch, backoffMs);
  backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
}

function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  note(`received ${signal}; stopping`);
  const done = () => {
    try {
      fs.rmSync(config.stateFile, { force: true });
      fs.rmSync(config.pidFile, { force: true });
    } finally {
      process.exit(0);
    }
  };
  if (child === null) return done();
  child.once("exit", done);
  child.kill("SIGTERM");
  setTimeout(() => {
    child?.kill("SIGKILL");
    done();
  }, 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGHUP", () => shutdown("SIGHUP"));
process.on("exit", () => child?.kill("SIGKILL"));
process.on("uncaughtException", (error) => note(`uncaught error (ignored): ${error?.stack ?? error}`));

const positive = (value, fallback) => (Number.isInteger(value) && value > 0 ? value : fallback);
const rotate = async () => {
  if (await rotateLog(config.logFile, { maxBytes: positive(config.rotateAtBytes, ROTATE_AT_BYTES) })) note("rotated its log");
};

writeWhole(config.pidFile, `${process.pid}\n`);
rotate();
setInterval(rotate, positive(config.rotateEveryMs, ROTATE_EVERY_MS)).unref();
launch();
