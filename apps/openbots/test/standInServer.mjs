// A launcher install a test can start and stop for real, without the chat server: the pinned
// server's runtime planted with a stand-in executable, and the CLI spawned as a person runs it.
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { writeAppsOff } from "../src/control/executor.mjs";
import { installRuntime, t3Version } from "../src/runtime.mjs";
import { readPin, serverArchivePin } from "../src/serverFetch.mjs";

export const BIN = path.resolve(import.meta.dirname, "..", "bin", "openbots.mjs");

/** The shell's environment without its OPEN_BOTS_ settings (a QA shell's ports and state dirs), the stand-ins' own kept. */
export function baseEnv() {
  const keep = /^OPEN_BOTS_(TEST_|CLAUDE_SETTINGS$|SHORT_TMP_DIR$)/;
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("OPEN_BOTS_") || keep.test(name)));
}

/** `openbots <args>` with `env` (this process keeps serving its own listeners meanwhile). */
export function cli(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    // "close": it ended and all it printed was read. What it leaves running writes to log files, not to these pipes.
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

/**
 * The pinned server's runtime in `layout`, as setup leaves it, whose executable is a stand-in: it
 * answers the server's descriptor on the port it is given and nothing else (no real server, no
 * download). Apps are off, as `openbots executor off` leaves them: otherwise every start sets up
 * the managed Executor, downloads its release archive from the network and starts its sidecar, a
 * detached process (its own group) that writes into the state folder. (Measured: 10 of 10 starts
 * did so; a runner's firstStartPorts run then met its scratch folder still being written to at exit.)
 * `auth`: the source of a CommonJS program that answers the server's `auth …` commands instead.
 */
export function plantStandInServer(state, { auth = null } = {}) {
  const controlDir = path.join(state, "control");
  fs.mkdirSync(controlDir, { recursive: true, mode: 0o700 });
  writeAppsOff({ controlDir }, "the launcher's tests (test/standInServer.mjs)");
  const pkgDir = path.join(path.dirname(state), "server-package");
  fs.mkdirSync(pkgDir, { recursive: true });
  const script = path.join(pkgDir, "stand-in.cjs");
  fs.writeFileSync(
    script,
    `if (process.argv.includes("--version")) {
  console.log(${JSON.stringify(t3Version())});
  process.exit(0);
}
if (process.argv[2] === "auth" && ${auth !== null}) return require(${JSON.stringify(path.join(pkgDir, "stand-in-auth.cjs"))});
if (process.argv[2] === "auth") {
  // A first start's pairing link (auth pairing create --json).
  console.log(JSON.stringify({ credential: "stand-in-pairing-code" }));
  process.exit(0);
}
const http = require("node:http");
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
http.createServer((request, response) => {
  if (request.url.startsWith("/.well-known/t3/environment")) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ environmentId: "stand-in", label: "stand-in", serverVersion: ${JSON.stringify(t3Version())}, platform: { os: process.platform, arch: process.arch }, capabilities: {} }));
  } else {
    response.writeHead(404);
    response.end();
  }
}).listen(port, "127.0.0.1");
`,
  );
  if (auth !== null) fs.writeFileSync(path.join(pkgDir, "stand-in-auth.cjs"), auth);
  fs.writeFileSync(path.join(pkgDir, "t3"), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@"\n`, { mode: 0o755 });
  const pin = readPin();
  installRuntime({ layout: { runtimeDir: path.join(state, "runtime") }, pkgDir, version: t3Version(pin), compat: false, glibc: null, sha256: serverArchivePin(pin).sha256 });
}

/** Pids of live processes whose command line names `file` (a supervisor of this state, the stand-in server). */
export function processesNaming(file) {
  if (!fs.existsSync("/proc")) return [];
  return fs.readdirSync("/proc").filter((pid) => {
    try {
      return /^\d+$/.test(pid) && fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").includes(file);
    } catch {
      return false;
    }
  });
}

/**
 * What of Executor a stand-in install's starts set up, downloaded or left running: [] when apps
 * stayed off (plantStandInServer). Each entry names the file or process.
 */
export function executorTraces(state, cache = path.join(process.env.XDG_CACHE_HOME ?? path.join(process.env.HOME ?? "", ".cache"), "openbots", "executor")) {
  const files = [path.join(state, "control", "executor.json"), path.join(state, "executor"), cache].filter((file) => fs.existsSync(file));
  const sidecars = processesNaming(path.join(state, "executor", "run", "sidecar.json")).map((pid) => `sidecar pid ${pid}`);
  return [...files, ...sidecars];
}
