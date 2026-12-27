// The supervisor died without stopping its server (a crash, a SIGKILL): the next `stop`, `start`,
// `restart` or update stops that server, and no other process, whatever holds the recorded pid. The
// real CLI and supervisor with a stand-in server (standInServer.mjs), on Linux and macOS.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { describe, it } from "node:test";

import { lookAt, signalOurs, startOf } from "../src/ownProcess.mjs";
import { ourProcess } from "../src/pidFile.mjs";
import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli, plantStandInServer } from "./standInServer.mjs";
import { keepsEnv, stuckEnv } from "./stuck.mjs";
import { until } from "./until.mjs";

const BIN = path.resolve(import.meta.dirname, "..", "bin", "openbots.mjs");
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

/** An install with the stand-in server as a program of its own name, as the real one is; `end()` stops what is left of it. */
async function install({ first = "" } = {}) {
  const state = path.join(fs.realpathSync(scratchDir("openbots-leftover-")), "state");
  plantStandInServer(state);
  const [runtime] = fs.readdirSync(path.join(state, "runtime")).filter((name) => name.startsWith("t3-"));
  const program = path.join(state, "runtime", runtime, "t3");
  fs.chmodSync(program, 0o755);
  fs.writeFileSync(program, `#!/usr/bin/env node\n${first}\nrequire(${JSON.stringify(path.join(path.dirname(state), "server-package", "stand-in.cjs"))});\n`);
  const ports = await freePorts(3);
  const env = { ...baseEnv(), OPEN_BOTS_HOME: state, OPEN_BOTS_DEV_DIR: path.join(path.dirname(state), "dev"), OPEN_BOTS_GLIBC_COMPAT: "0", OPEN_BOTS_TEST_DEFAULT_PORTS: ports.join(",") };
  const run = path.join(state, "run");
  const stateFile = path.join(run, "state.json");
  const servers = [];
  const made = {
    state,
    stateFile,
    port: ports[0],
    cli: (...args) => cli(args, env),
    /** The CLI on a system that ends no process (one stuck in the kernel stays after SIGKILL), its waits 20 times as fast. */
    stuck: (...args) => cli(args, stuckEnv(env)),
    /** The same, but only `pid` can't be ended (a group's signal reaches its leader alone). */
    keeps: (pid, ...args) => cli(args, keepsEnv(env, pid)),
    spawn: (...args) => spawn(process.execPath, [BIN, ...args], { env, stdio: ["ignore", "pipe", "ignore"] }),
    answers: () => fetch(`http://127.0.0.1:${ports[0]}/.well-known/t3/environment`, { signal: AbortSignal.timeout(2_000) }).then((response) => response.ok, () => false),
    /** Starts it; resolves the server's process. */
    async start() {
      const result = await cli(["start", "--no-web"], env);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const server = lookAt(read(stateFile).t3Pid);
      servers.push(server);
      return server;
    },
    /** Ends the supervisor as a crash does, its server left running. */
    async crash() {
      const pid = Number(fs.readFileSync(path.join(run, "supervisor.pid"), "utf8"));
      const supervisor = ourProcess(pid, path.join(run, "supervisor.json"));
      assert.equal(signalOurs(supervisor, "SIGKILL"), "process");
      await until("the supervisor is gone", () => lookAt(pid) === null);
      assert.equal(await made.answers(), true, "its server lives on");
    },
    async end() {
      await cli(["stop"], env);
      for (const server of servers) signalOurs(server, "SIGKILL");
    },
  };
  return made;
}
const ended = (server) => lookAt(server.pid)?.start !== server.start;

describe("a server whose supervisor died", { concurrency: 3 }, () => {
  it("state.json says which processes they are: each pid with its start", async () => {
    const it = await install();
    try {
      const server = await it.start();
      const state = read(it.stateFile);
      assert.equal(state.t3Started, startOf(server.pid));
      assert.equal(state.supervisorStarted, startOf(state.supervisorPid));
      assert.equal(lookAt(server.pid).pgid, state.supervisorPid, "it runs in the supervisor's group");
      // What an older version reads there is as it was.
      assert.deepEqual([typeof state.supervisorPid, typeof state.t3Pid], ["number", "number"]);
    } finally {
      await it.end();
    }
  });

  it("`stop` stops it, and says so", async () => {
    const it = await install();
    try {
      const server = await it.start();
      await it.crash();
      const stopped = await it.cli("stop");
      assert.equal(stopped.status, 0, stopped.stderr);
      assert.match(stopped.stdout, new RegExp(`stopped an orphaned server \\(pid ${server.pid}\\)`));
      assert.ok(ended(server));
      assert.equal(await it.answers(), false);
      assert.match((await it.cli("stop")).stdout, /not running/);
    } finally {
      await it.end();
    }
  });

  for (const command of ["start", "restart"]) {
    it(`\`${command}\` stops it and comes up with one server`, async () => {
      const it = await install();
      try {
        const server = await it.start();
        await it.crash();
        const again = await it.cli(command, "--no-web");
        assert.equal(again.status, 0, again.stdout + again.stderr);
        assert.ok(ended(server), "the old one is stopped");
        const next = read(it.stateFile);
        assert.equal(startOf(next.t3Pid), next.t3Started);
        assert.equal(await it.answers(), true);
      } finally {
        await it.end();
      }
    });
  }

  it("one that can't be ended keeps its record: `stop` names it, `start` starts no second one on any port, a later `stop` still ends it", async () => {
    const it = await install();
    try {
      const server = await it.start();
      await it.crash();
      const record = fs.readFileSync(it.stateFile, "utf8");
      const stopped = await it.stuck("stop");
      assert.equal(stopped.status, 1, stopped.stdout + stopped.stderr);
      assert.match(stopped.stderr, new RegExp(`OpenBots \\(pid ${server.pid}\\) could not be stopped: it still runs[^]*\\(SERVER_NOT_STOPPED\\)`));
      assert.doesNotMatch(stopped.stdout, /stopped an orphaned|OpenBots stopped|not running/);
      assert.equal(fs.readFileSync(it.stateFile, "utf8"), record);
      const [other] = await freePorts(1);
      for (const args of [["start", "--no-web"], ["restart", "--no-web"], ["start", "--no-web", "--port", String(other)]]) {
        const again = await it.stuck(...args);
        assert.equal(again.status, 1, again.stdout + again.stderr);
        assert.match(again.stderr, new RegExp(`(?:server from before|OpenBots) \\(pid ${server.pid}\\) could not be stopped: it still runs and holds port ${it.port}, so no second one was started`), args.join(" "));
        assert.match(again.stderr, /\(SERVER_NOT_STOPPED\)/);
        assert.equal(fs.readFileSync(it.stateFile, "utf8"), record, `${args.join(" ")}: the record stays`);
        assert.ok(!ended(server));
      }
      assert.match((await it.cli("stop")).stdout, new RegExp(`stopped an orphaned server \\(pid ${server.pid}\\)`));
      assert.ok(ended(server));
      assert.equal(fs.existsSync(it.stateFile), false);
    } finally {
      await it.end();
    }
  });

  it("a stop whose supervisor went but whose server can't be ended keeps the record too", async () => {
    const it = await install();
    try {
      const server = await it.start();
      const { supervisorPid } = read(it.stateFile);
      // The supervisor is held, so it is killed; nothing ends the server.
      process.kill(supervisorPid, "SIGSTOP");
      const stopped = await it.keeps(server.pid, "stop");
      assert.equal(stopped.status, 1, stopped.stdout + stopped.stderr);
      assert.match(stopped.stderr, new RegExp(`OpenBots \\(pid ${server.pid}\\) could not be stopped: it still runs[^]*\\(SERVER_NOT_STOPPED\\)`));
      assert.doesNotMatch(stopped.stdout, /OpenBots stopped/);
      assert.equal(lookAt(supervisorPid), null);
      assert.equal(read(it.stateFile).t3Pid, server.pid);
      assert.match((await it.cli("stop")).stdout, /stopped an orphaned server/);
      assert.ok(ended(server));
    } finally {
      await it.end();
    }
  });

  it("setup, and so an update's check, doesn't take it for another program on its port; it still names one that is", async () => {
    const it = await install();
    const other = net.createServer();
    try {
      await it.start();
      const up = await it.cli("setup", "--check");
      assert.doesNotMatch(up.stderr, /PORT_BUSY/, "(witness) nothing in its way while it runs");
      await it.crash();
      const left = await it.cli("setup", "--check");
      assert.doesNotMatch(left.stderr, /PORT_BUSY/, left.stderr);
      assert.equal(left.status, up.status, left.stdout + left.stderr);
      assert.equal((await it.cli("stop")).status, 0);
      await new Promise((resolve) => other.listen(it.port, "127.0.0.1", resolve));
      assert.match((await it.cli("setup", "--check")).stderr, new RegExp(`Port ${it.port} \\(the server; .*is in use by another program`));
    } finally {
      await new Promise((resolve) => other.close(resolve));
      await it.end();
    }
  });

  it("with an older version's record, without starts, it is stopped all the same (an update's first start)", async () => {
    const it = await install();
    try {
      const server = await it.start();
      await it.crash();
      const { supervisorStarted: _supervisor, t3Started: _server, ...older } = read(it.stateFile);
      fs.writeFileSync(it.stateFile, JSON.stringify(older));
      const again = await it.cli("start", "--no-web");
      assert.equal(again.status, 0, again.stdout + again.stderr);
      assert.ok(ended(server));
    } finally {
      await it.end();
    }
  });

  it("one that takes a while to end is waited for, also once its command line is gone: the start finds its port free", async () => {
    const it = await install({ first: "process.on('SIGTERM', () => { process.title = 'x'; setTimeout(() => process.exit(0), 1500); });" });
    try {
      const server = await it.start();
      await it.crash();
      const { supervisorStarted: _supervisor, t3Started: _server, ...older } = read(it.stateFile);
      fs.writeFileSync(it.stateFile, JSON.stringify(older));
      const again = await it.cli("start", "--no-web");
      assert.equal(again.status, 0, again.stdout + again.stderr);
      assert.ok(ended(server));
    } finally {
      await it.end();
    }
  });

  it("one outside its supervisor's group is ended and waited for too: its port is free when `stop` returns", async () => {
    const it = await install({ first: "process.on('SIGTERM', () => { process.title = 'x'; setTimeout(() => process.exit(0), 1500); });" });
    let server = null;
    try {
      await it.start();
      const { supervisorPid } = read(it.stateFile);
      assert.equal((await it.cli("stop")).status, 0);
      // The same program and arguments, in a group of its own; an older version's record, without starts.
      const { command, args, extraEnv } = read(path.join(it.state, "run", "supervisor.json"));
      const child = spawn(command, args, { env: { ...process.env, ...extraEnv }, stdio: "ignore", detached: true });
      await until("it answers", () => it.answers());
      server = lookAt(child.pid);
      fs.writeFileSync(it.stateFile, JSON.stringify({ supervisorPid, t3Pid: child.pid }));
      const stopped = await it.cli("stop");
      assert.equal(stopped.status, 0, stopped.stdout + stopped.stderr);
      assert.match(stopped.stdout, new RegExp(`stopped an orphaned server \\(pid ${child.pid}\\)`));
      assert.ok(ended(server));
      assert.equal(await it.answers(), false);
    } finally {
      if (server !== null) signalOurs(server, "SIGKILL");
      await it.end();
    }
  });

  it("a running one from before the update, without starts in its record, is stopped whole by `stop`", async () => {
    const it = await install();
    try {
      const server = await it.start();
      const { supervisorStarted: _supervisor, t3Started: _server, ...older } = read(it.stateFile);
      fs.writeFileSync(it.stateFile, JSON.stringify(older));
      const stopped = await it.cli("stop");
      assert.equal(stopped.status, 0, JSON.stringify(stopped));
      assert.match(stopped.stdout, /^\[openbots\] OpenBots stopped$/m, JSON.stringify(stopped));
      assert.ok(ended(server));
      assert.equal(lookAt(older.supervisorPid), null);
    } finally {
      await it.end();
    }
  });

  it("the recorded pids went to other programs: `stop` and `start` leave each alone, with the group it leads", async () => {
    const it = await install();
    const children = [];
    try {
      await it.start();
      await it.crash();
      const state = read(it.stateFile);
      assert.equal((await it.cli("stop")).status, 0);
      // An editor on the server's folder that leads a group with one more in it.
      const file = path.join(path.dirname(it.state), "editor.cjs");
      fs.writeFileSync(file, `const more = require("node:child_process").spawn("sleep", ["120"], { stdio: "ignore" }); process.on("SIGTERM", () => { more.kill("SIGKILL"); process.exit(0); }); process.stdout.write(more.pid + "\\n"); setInterval(() => {}, 1000);`);
      const editor = spawn(process.execPath, [file, path.join(it.state, "t3"), path.join(it.state, "run", "supervisor.json")], { stdio: ["ignore", "pipe", "ignore"], detached: true });
      children.push(editor);
      const more = Number(await new Promise((resolve) => editor.stdout.once("data", (chunk) => resolve(String(chunk)))));
      const records = {
        "a start of its own": { ...state, supervisorPid: editor.pid, t3Pid: editor.pid },
        "an older version's record": { ...state, supervisorPid: editor.pid, t3Pid: editor.pid, supervisorStarted: undefined, t3Started: undefined },
        "one more in its group": { ...state, supervisorPid: editor.pid, t3Pid: more },
      };
      for (const [what, record] of Object.entries(records)) {
        fs.writeFileSync(it.stateFile, JSON.stringify(record));
        fs.writeFileSync(path.join(it.state, "run", "supervisor.pid"), `${editor.pid}\n`);
        const stopped = await it.cli("stop");
        assert.match(stopped.stdout, /not running/, what);
        assert.equal(editor.exitCode ?? editor.signalCode, null, `${what}: the editor still runs`);
        assert.notEqual(lookAt(more), null, `${what}: so does the other`);
      }
      fs.writeFileSync(it.stateFile, JSON.stringify(records["a start of its own"]));
      fs.writeFileSync(path.join(it.state, "run", "supervisor.pid"), `${editor.pid}\n`);
      await it.start();
      assert.equal(editor.exitCode ?? editor.signalCode, null, "nor does a start touch it");
      assert.notEqual(lookAt(more), null);
    } finally {
      for (const child of children) {
        const gone = new Promise((resolve) => child.once("exit", resolve));
        child.kill("SIGTERM");
        await gone;
      }
      await it.end();
    }
  });

  it("`run` that watches a supervisor started before stops it, and its server, when it is told to stop", async () => {
    const it = await install();
    try {
      const server = await it.start();
      const { supervisorPid } = read(it.stateFile);
      const watching = it.spawn("run", "--no-web");
      let said = "";
      watching.stdout.on("data", (chunk) => (said += chunk));
      const exited = new Promise((resolve) => watching.once("exit", resolve));
      await until("run is watching", () => said.includes("watching the supervisor that was already running"));
      watching.kill("SIGTERM");
      const code = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve("still running after 20 s"), 20_000).unref())]);
      watching.kill("SIGKILL");
      assert.equal(code, 0, said);
      assert.ok(ended(server));
      assert.equal(lookAt(supervisorPid), null);
    } finally {
      await it.end();
    }
  });
});
