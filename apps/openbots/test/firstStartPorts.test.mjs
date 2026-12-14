// `openbots start` on a machine whose usual ports are taken (cli/context.mjs chooseFirstStartPorts):
// the CLI moves each taken default port to a free one, says so once, and records them, so every
// later command finds the install where it is. The pure choice is in desktopReady.test.mjs; this is
// the command itself. The defaults are this test's own ports (OPEN_BOTS_TEST_DEFAULT_PORTS), held by
// its own listeners on 127.0.0.1: it never touches 4773, 5174 or 4779 (another stack's) or the
// owner's 3773 and 3774.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { describe, it } from "node:test";

import { installRuntime, t3Version } from "../src/runtime.mjs";
import { readPin, serverArchivePin } from "../src/serverFetch.mjs";
import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";

const BIN = path.resolve(import.meta.dirname, "..", "bin", "openbots.mjs");

/** The shell's environment without its OPEN_BOTS_ settings (a QA shell's ports and state dirs), the stand-ins' own kept. */
function baseEnv() {
  const keep = /^OPEN_BOTS_(TEST_|CLAUDE_SETTINGS$|SHORT_TMP_DIR$)/;
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("OPEN_BOTS_") || keep.test(name)));
}

function cli(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], { env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("exit", (status) => resolve({ status, stdout, stderr }));
  });
}

/** A listener of this test's on 127.0.0.1:`port` (another program on a usual port). */
async function hold(port) {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return () => new Promise((resolve) => server.close(resolve));
}

/**
 * The pinned server's runtime in `layout`, as setup leaves it, whose executable is a stand-in: it
 * answers the server's descriptor on the port it is given and nothing else (no real server, no
 * download).
 */
function plantStandInServer(state) {
  const pkgDir = path.join(path.dirname(state), "server-package");
  fs.mkdirSync(pkgDir, { recursive: true });
  const script = path.join(pkgDir, "stand-in.cjs");
  fs.writeFileSync(
    script,
    `if (process.argv.includes("--version")) {
  console.log(${JSON.stringify(t3Version())});
  process.exit(0);
}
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
  fs.writeFileSync(path.join(pkgDir, "t3"), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@"\n`, { mode: 0o755 });
  const pin = readPin();
  installRuntime({ layout: { runtimeDir: path.join(state, "runtime") }, pkgDir, version: t3Version(pin), compat: false, glibc: null, sha256: serverArchivePin(pin).sha256 });
}

/** Pids of live processes whose command line names `file` (a supervisor of this state, the stand-in server). */
function processesNaming(file) {
  if (!fs.existsSync("/proc")) return [];
  return fs.readdirSync("/proc").filter((pid) => {
    try {
      return /^\d+$/.test(pid) && fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").includes(file);
    } catch {
      return false;
    }
  });
}

describe("openbots start on a machine whose usual ports are taken", { skip: process.platform === "win32" }, () => {
  it("moves off the taken ones, says so once, and records them for every later command", { timeout: 120_000 }, async () => {
    const base = scratchDir("openbots-first-ports-");
    const state = path.join(base, "state");
    const [t3, web, control] = await freePorts(3);
    const env = {
      ...baseEnv(),
      OPEN_BOTS_HOME: state,
      OPEN_BOTS_DEV_DIR: path.join(base, "dev"),
      OPEN_BOTS_GLIBC_COMPAT: "0",
      OPEN_BOTS_TEST_DEFAULT_PORTS: `${t3},${web},${control}`,
    };
    // These are the defaults this command sees (and nothing is started yet): never the usual ones.
    const before = JSON.parse((await cli(["status", "--json"], env)).stdout);
    assert.deepEqual(before.ports, { t3, web, control, recorded: null }, "the test's own defaults, never 4773, 5174, 4779");
    plantStandInServer(state);
    // Another program holds the usual server and launcher API ports; the web app's is free.
    const releases = [await hold(t3), await hold(control)];
    try {
      const started = await cli(["start", "--no-web"], env);
      assert.equal(started.status, 0, started.stdout + started.stderr);
      const said = started.stdout.split("\n").filter((line) => line.includes("usual ports"));
      assert.equal(said.length, 1, started.stdout);
      const [, movedT3, movedControl] = said[0].match(/^\[openbots\] the usual ports are taken here, so this install uses server :(\d+), launcher API :(\d+) \(remembered\)$/) ?? [];
      assert.ok(Number(movedT3) > t3 && Number(movedControl) > control, said[0]);
      assert.match(started.stdout, new RegExp(`is up: http://127\\.0\\.0\\.1:${movedT3} `));
      const recorded = JSON.parse(fs.readFileSync(path.join(state, "run", "ports.json"), "utf8"));
      assert.deepEqual([recorded.t3, recorded.web, recorded.control], [Number(movedT3), web, Number(movedControl)]);
      // A later command uses the recorded ports, with the usual ones still taken, and never moves again.
      const status = await cli(["status", "--json"], env);
      const json = JSON.parse(status.stdout);
      assert.equal(json.running, true, status.stdout + status.stderr);
      assert.deepEqual([json.ports.t3, json.ports.web, json.ports.control], [Number(movedT3), web, Number(movedControl)]);
      assert.doesNotMatch(status.stdout + status.stderr, /usual ports/);
    } finally {
      const stopped = await cli(["stop"], env);
      for (const release of releases) await release();
      assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
    }
    assert.deepEqual(processesNaming(path.join(state, "run", "supervisor.json")), [], "no supervisor left");
    assert.deepEqual(processesNaming(path.join(base, "server-package", "stand-in.cjs")), [], "no server left");
  });

  it("never takes the owner's ports 3773 and 3774 as defaults, and refuses a value that is not three ports", async () => {
    const base = scratchDir("openbots-first-ports-");
    const [web, control] = await freePorts(2);
    for (const [defaults, word] of [
      [`3773,${web},${control}`, "NOT_ISOLATED"],
      [`${web},3774,${control}`, "NOT_ISOLATED"],
      [`${web},${control},3773`, "NOT_ISOLATED"],
      [`${web},${control}`, "BAD_SETTING"],
      [`${web},${control},70000`, "BAD_SETTING"],
    ]) {
      const state = path.join(base, word + defaults.replaceAll(",", "-"));
      const env = { ...baseEnv(), OPEN_BOTS_HOME: state, OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_TEST_DEFAULT_PORTS: defaults };
      for (const args of [["start", "--no-web"], ["status"]]) {
        const result = await cli(args, env);
        assert.equal(result.status, 1, `${defaults} ${args[0]}: ${result.stdout}${result.stderr}`);
        assert.match(result.stderr, new RegExp(`\\] ${word}: `), `${defaults} ${args[0]}`);
        assert.equal(fs.existsSync(path.join(state, "run", "ports.json")), false, `${defaults}: nothing recorded`);
        assert.equal(fs.existsSync(path.join(state, "run", "supervisor.pid")), false, `${defaults}: nothing started`);
      }
    }
  });
});
