// "Is our supervisor running" while one is starting (pidFile.mjs): `openbots start` spawns
// supervisor.mjs and writes supervisor.pid, the supervisor writes it again as it comes up, and the
// launcher reads it (a second start under start.lock, `status`) and the process's argv (`waitForStart`)
// at any moment. A truncating rewrite read as empty and a process still in exec has an empty argv:
// either one said "none" or "died" for a supervisor that was starting.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { ourLivePid, ourProcess, readPidFile, writeWhole } from "../src/pidFile.mjs";
import { SERVER_ENV } from "../src/runtime.mjs";
import { scratchDir } from "./scratch.mjs";

const SUPERVISOR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "supervisor.mjs");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A supervisor started the way `openbots start` starts it, whose "server" sleeps. */
function startSupervisor(root) {
  const runDir = path.join(root, "run");
  fs.mkdirSync(runDir, { recursive: true });
  const configPath = path.join(runDir, "supervisor.json");
  const pidFile = path.join(runDir, "supervisor.pid");
  const config = { runDir, pidFile, logFile: path.join(root, "server.log"), command: "/bin/sleep", args: ["300"], t3Url: "http://127.0.0.1:1", t3Home: root, extraEnv: SERVER_ENV };
  fs.writeFileSync(configPath, JSON.stringify(config));
  const out = fs.openSync(path.join(root, "supervisor.log"), "a");
  const child = spawn(process.execPath, [SUPERVISOR, configPath], { detached: true, stdio: ["ignore", out, out] });
  child.unref();
  fs.closeSync(out);
  writeWhole(pidFile, `${child.pid}\n`);
  return { child, configPath, pidFile, stateFile: path.join(runDir, "state.json") };
}

const gone = (pid) => {
  try {
    return process.kill(pid, 0) && false;
  } catch {
    return true;
  }
};
async function stop(pid) {
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    return;
  }
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && !gone(pid)) await sleep(100);
}

describe("our supervisor while it starts (pidFile.mjs)", () => {
  it("reads as running from spawn until it runs its server: the pid file is never empty, the process never 'died'", { timeout: 120_000 }, async () => {
    for (let round = 0; round < 4; round += 1) {
      const root = scratchDir("openbots-pidfile-");
      const s = startSupervisor(root);
      try {
        // The supervisor writes its pid file, then its state file once the server runs: read through both.
        const deadline = Date.now() + 30_000;
        while (!fs.existsSync(s.stateFile) && Date.now() < deadline) {
          assert.equal(ourLivePid(s.child.pid, s.configPath), s.child.pid, `round ${round}: the start's own check (waitForStart)`);
          const pid = readPidFile(s.pidFile);
          assert.equal(pid, s.child.pid, `round ${round}: supervisor.pid`);
          assert.equal(ourLivePid(pid, s.configPath), pid, `round ${round}: a second start's check`);
        }
        assert.ok(fs.existsSync(s.stateFile), `the supervisor came up:\n${fs.readFileSync(path.join(root, "supervisor.log"), "utf8")}`);
      } finally {
        await stop(s.child.pid);
      }
    }
  });

  it("is not ours: a dead pid, a live process started with another config, and no pid", async () => {
    const root = scratchDir("openbots-pidfile-");
    const other = spawn("sleep", ["30"]);
    try {
      await sleep(100);
      assert.equal(ourLivePid(other.pid, path.join(root, "supervisor.json")), null);
      assert.equal(ourLivePid(null, "x"), null);
    } finally {
      other.kill();
    }
    await new Promise((resolve) => other.once("exit", resolve));
    assert.equal(ourLivePid(other.pid, "sleep"), null);
    const file = path.join(root, "a.pid");
    assert.equal(readPidFile(file), null);
    writeWhole(file, "42\n");
    assert.equal(readPidFile(file), 42);
    assert.deepEqual(fs.readdirSync(root), ["a.pid"], "no temp file left");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  });
});

describe("our process without /proc (macOS)", () => {
  const marker = "/state/run/sidecar.json";
  const procRoot = scratchDir("openbots-noproc-");
  const ps = (args, result = {}) => {
    const calls = [];
    const run = (file, given) => {
      calls.push([file, ...given]);
      return { status: 0, stdout: `${process.pid} 1 ${process.pid} S Thu Dec 24 10:00:00 2026 ${args}\n`, ...result };
    };
    return { run, calls };
  };

  it("reads a live pid's command line from ps: another program's pid is not ours, ours is", () => {
    for (const args of ["/usr/bin/sleep 30", `/usr/bin/tail -f ${marker}`, `/usr/bin/vim /app/src/sidecar.mjs ${marker} notes`, `/opt/node /app/src/other.mjs ${marker}`]) assert.equal(ourLivePid(process.pid, marker, { ...ps(args), procRoot }), null, args);
    const ours = ps(`/opt/node/bin/node /app/src/sidecar.mjs ${marker}`);
    assert.equal(ourLivePid(process.pid, marker, { ...ours, procRoot }), process.pid);
    assert.equal(ours.calls[0][0], "/bin/ps");
    assert.deepEqual(ours.calls[0].slice(-2 - 12, -12), ["-p", String(process.pid)]);
  });

  it("reports a live pid where ps can't run at all, and never hands it out to be signalled", () => {
    const broken = { run: () => ({ error: new Error("ENOENT"), status: null, stdout: "" }), procRoot };
    assert.equal(ourLivePid(process.pid, marker, broken), process.pid);
    assert.equal(ourProcess(process.pid, marker, broken), null);
  });
});
