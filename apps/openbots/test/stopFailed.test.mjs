// A stop that could not end what runs: `uninstall` and `reset` delete nothing then, and an update
// never takes its version away. A process that can't be ended (one the system holds) has a stand-in:
// stuck.mjs. The real CLI and supervisor, a stand-in server (standInServer.mjs), on Linux and macOS.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { runningVersion, stillRunsAfter } from "../src/cli/install.mjs";
import { runFiles } from "../src/cli/context.mjs";
import { startSidecar, stopSidecar } from "../src/control/executorSidecar.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { setUpExecutor } from "../src/executorCli.mjs";
import { appPaths, writeInstall, writeShim } from "../src/install.mjs";
import { lookAt, signalOurs } from "../src/ownProcess.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { ourProcess } from "../src/pidFile.mjs";
import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { baseEnv, cli, plantStandInServer } from "./standInServer.mjs";
import { spawnStandIn } from "./standInSupervisor.mjs";
import { keepsEnv, STUCK_CHILD, stuckEnv } from "./stuck.mjs";
import { until } from "./until.mjs";

const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const runs = (seen) => lookAt(seen.pid)?.start === seen.start;

/** Every path under `dirs`, a file with its sha256, a link with its target. */
function filesOf(...dirs) {
  const found = {};
  const walk = (file) => {
    const stat = fs.lstatSync(file);
    if (stat.isDirectory()) {
      found[file] = "dir";
      for (const name of fs.readdirSync(file)) walk(path.join(file, name));
    } else found[file] = stat.isSymbolicLink() ? `-> ${fs.readlinkSync(file)}` : crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  };
  for (const dir of dirs) if (fs.existsSync(dir)) walk(dir);
  return found;
}

/** An install as setup leaves it (an installed version, the command, Bots, chats, a download cache), with a stand-in server. */
async function install() {
  const base = fs.realpathSync(scratchDir("openbots-stop-failed-"));
  const state = path.join(base, "state");
  const bin = path.join(base, "bin");
  const cache = path.join(base, "cache");
  plantStandInServer(state);
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: state } });
  const { versionsDir, launcher } = appPaths(layout);
  const put = (file, text) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text));
  put(path.join(versionsDir, "1.0.0", "bin", "openbots.mjs"), "// the installed launcher\n");
  put(path.join(state, "node-runtime", "v1", "bin", "node"), "node\n");
  put(path.join(state, "projects", "chief", "notes.md"), "the Bot's own file\n");
  put(path.join(cache, "openbots", "server.tar.gz"), "a download\n");
  const { file: command } = writeShim(bin, { nodePath: process.execPath, launcher, root: state });
  writeInstall(layout, { version: "1.0.0", binFile: command });
  const ports = await freePorts(3);
  const env = { ...baseEnv(), OPEN_BOTS_HOME: state, XDG_CACHE_HOME: cache, OPEN_BOTS_CACHE_DIR: "", OPEN_BOTS_DEV_DIR: path.join(base, "dev"), OPEN_BOTS_GLIBC_COMPAT: "0", OPEN_BOTS_TEST_DEFAULT_PORTS: ports.join(",") };
  const ours = [];
  const made = {
    state,
    layout,
    bin,
    command,
    port: ports[0],
    run: path.join(state, "run"),
    t3Home: layout.t3Home,
    env,
    cli: (...args) => cli(args, env),
    stuck: (...args) => cli(args, stuckEnv(env)),
    keeps: (pid, ...args) => cli(args, keepsEnv(env, pid)),
    keep: (seen) => (ours.push(seen), seen),
    async start() {
      const result = await cli(["start", "--no-web"], env);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      put(path.join(layout.t3Home, "userdata", "statev2.sqlite"), "every chat");
      return made.keep(lookAt(read(path.join(made.run, "state.json")).t3Pid));
    },
    async crash() {
      const pid = Number(fs.readFileSync(path.join(made.run, "supervisor.pid"), "utf8"));
      assert.equal(signalOurs(ourProcess(pid, path.join(made.run, "supervisor.json")), "SIGKILL"), "process");
      await until("the supervisor is gone", () => lookAt(pid) === null);
    },
    /** All of it but what a stop itself may write: the stop marker, locks and `except`. */
    files: (...except) => Object.fromEntries(Object.entries(filesOf(state, bin, cache)).filter(([file]) => !/\/run\/(?:stopped[^/]*|[^/]*\.lock)$/.test(file) && !except.some((each) => file.startsWith(path.join(state, each))))),
    async end() {
      if (fs.existsSync(made.run)) await cli(["stop"], env);
      for (const seen of ours) signalOurs(seen, "SIGKILL");
    },
  };
  return made;
}

describe("a stop that failed deletes nothing", { concurrency: 3 }, () => {
  const COMMANDS = [
    { name: "uninstall", args: () => ["uninstall", "--yes"], not: "nothing was removed", gone: (it) => [path.join(it.state, "app"), path.join(it.state, "node-runtime"), it.command], stays: (it) => [it.t3Home, path.join(it.state, "projects"), it.env.XDG_CACHE_HOME + "/openbots"] },
    { name: "uninstall --purge", args: () => ["uninstall", "--yes", "--purge"], not: "nothing was removed", gone: (it) => [it.state, it.command, it.env.XDG_CACHE_HOME + "/openbots"], stays: () => [] },
    { name: "reset", args: (it) => ["reset", "--confirm", it.t3Home], not: "nothing was deleted", gone: (it) => [it.t3Home], stays: (it) => [path.join(it.state, "app"), path.join(it.state, "projects"), it.command] },
  ];
  for (const { name, args, not, gone, stays } of COMMANDS) {
    it(`\`${name}\` beside a server that can't be ended: every file is still there; once it can be, the same command does what it always did`, async () => {
      const it = await install();
      try {
        const server = await it.start();
        await it.crash();
        const before = it.files();
        assert.ok(Object.keys(before).length > 20 && Object.keys(before).some((file) => file.endsWith("statev2.sqlite")), "(witness) the chats are among them");
        const refused = await it.stuck(...args(it));
        assert.equal(refused.status, 1, refused.stdout + refused.stderr);
        assert.match(refused.stderr, new RegExp(`OpenBots \\(pid ${server.pid}\\) could not be stopped: it still runs and holds port ${it.port}, so ${not}`));
        assert.match(refused.stderr, /\(SERVER_NOT_STOPPED\)/);
        assert.doesNotMatch(refused.stdout, /removed |deleted \/|is uninstalled/);
        assert.deepEqual(it.files(), before);
        assert.ok(runs(server));
        if (name !== "reset") {
          assert.match(refused.stderr, /Already done: OpenBots is marked as stopped, so nothing starts it again until `openbots start`/);
          assert.ok(fs.readdirSync(it.run).some((file) => file.startsWith("stopped")), "and it is");
        }
        const done = await it.cli(...args(it));
        assert.equal(done.status, 0, done.stdout + done.stderr);
        assert.ok(!runs(server));
        for (const file of gone(it)) assert.equal(fs.existsSync(file), false, `${file} is gone`);
        for (const file of stays(it)) assert.ok(fs.existsSync(file), `${file} stays`);
      } finally {
        await it.end();
      }
    });

    it(`\`${name}\` beside a running OpenBots that can't be ended deletes nothing either`, async () => {
      const it = await install();
      try {
        const server = await it.start();
        const pid = Number(fs.readFileSync(path.join(it.run, "supervisor.pid"), "utf8"));
        // What runs goes on writing its own files: compared are the ones it doesn't.
        const kept = () => it.files("logs", "run", "control", "claude-bots", "codex-bots");
        const before = kept();
        const refused = await it.stuck(...args(it));
        assert.equal(refused.status, 1, refused.stdout + refused.stderr);
        assert.match(refused.stderr, new RegExp(`OpenBots \\(pid ${pid}\\) could not be stopped: it still runs[^\\n]*, so ${not}[^\\n]*`));
        assert.deepEqual(kept(), before);
        assert.ok(runs(server));
      } finally {
        await it.end();
      }
    });
  }

  it("the last of what the supervisor started can't be ended: named, kept on record, `reset` and `start` refuse, a later `stop` ends it", async () => {
    const it = await install();
    try {
      // A supervisor that goes when told to and leaves one more in its group (its last run of the server's program).
      fs.mkdirSync(it.run, { recursive: true });
      fs.mkdirSync(path.join(it.t3Home, "userdata"), { recursive: true });
      fs.writeFileSync(path.join(it.t3Home, "userdata", "statev2.sqlite"), "every chat");
      const pidFile = path.join(path.dirname(it.state), "last.pid");
      const supervisor = spawnStandIn(path.join(it.run, "supervisor.json"), `const last = require("node:child_process").spawn("sleep", ["120"], { stdio: "ignore" }); last.unref(); process.on("SIGTERM", () => process.exit(0)); require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(last.pid)); setInterval(() => {}, 1000);`, { stdio: "ignore", detached: true });
      it.keep(lookAt(supervisor.pid));
      await until("it runs", () => fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf8") !== "");
      const last = it.keep(lookAt(Number(fs.readFileSync(pidFile, "utf8"))));
      fs.writeFileSync(path.join(it.run, "supervisor.pid"), `${supervisor.pid}\n`);
      const refused = await it.keeps(last.pid, "reset", "--confirm", it.t3Home);
      assert.equal(refused.status, 1, refused.stdout + refused.stderr);
      assert.match(refused.stderr, new RegExp(`OpenBots \\(pid ${last.pid}\\) could not be stopped: it still runs, so nothing was deleted`));
      assert.doesNotMatch(refused.stdout, /OpenBots stopped/);
      const start = await it.stuck("start", "--no-web");
      assert.match(start.stderr, new RegExp(`from before \\(pid ${last.pid}\\) could not be stopped: it still runs, so no second one was started`), start.stdout + start.stderr);
      assert.ok(fs.existsSync(path.join(it.t3Home, "userdata", "statev2.sqlite")));
      assert.ok(runs(last));
      assert.match((await it.cli("stop")).stdout, new RegExp(`stopped what was left of it \\(pid ${last.pid}\\)`));
      assert.ok(!runs(last));
      assert.match((await it.cli("stop")).stdout, /not running/);
    } finally {
      await it.end();
    }
  });

  it("`restart` doesn't take a supervisor that can't be ended for the one it started", async () => {
    const it = await install();
    try {
      const server = await it.start();
      const pid = Number(fs.readFileSync(path.join(it.run, "supervisor.pid"), "utf8"));
      const again = await it.stuck("restart", "--no-web");
      assert.equal(again.status, 1, again.stdout + again.stderr);
      assert.match(again.stderr, new RegExp(`OpenBots \\(pid ${pid}\\) could not be stopped: it still runs[^\\n]*, so no second one was started`));
      assert.doesNotMatch(again.stdout, /already running/);
      assert.ok(runs(server));
    } finally {
      await it.end();
    }
  });

  it("a supervisor whose server outlives its SIGKILL leaves the record of it", async () => {
    const it = await install();
    try {
      await it.start();
      assert.equal((await it.cli("stop")).status, 0);
      const stateFile = path.join(it.run, "state.json");
      assert.equal(fs.existsSync(stateFile), false, "(witness) a stop that ends it removes the record");
      const supervisor = spawn(process.execPath, ["--import", STUCK_CHILD, path.resolve(import.meta.dirname, "..", "src", "supervisor.mjs"), path.join(it.run, "supervisor.json")], { env: it.env, stdio: "ignore", detached: true });
      const exited = new Promise((resolve) => supervisor.once("exit", resolve));
      it.keep(lookAt(supervisor.pid));
      const server = it.keep(await until("its server runs", () => fs.existsSync(stateFile) && lookAt(read(stateFile).t3Pid)));
      supervisor.kill("SIGTERM");
      await exited;
      assert.ok(runs(server));
      assert.equal(read(stateFile).t3Pid, server.pid);
      assert.match((await it.cli("stop")).stdout, new RegExp(`stopped an orphaned server \\(pid ${server.pid}\\)`));
    } finally {
      await it.end();
    }
  });

  it("an update sees whether its restart ended what ran before", async () => {
    const it = await install();
    try {
      const server = await it.start();
      const here = { layout: it.layout, ...runFiles(it.layout) };
      const pid = Number(fs.readFileSync(here.pidFile, "utf8"));
      assert.equal(stillRunsAfter(here, () => {}), pid, "the supervisor that stays");
      await it.crash();
      assert.equal(stillRunsAfter(here, () => {}), server.pid, "the server that stays");
      assert.equal(signalOurs(server, "SIGKILL"), "process");
      await until("it is gone", () => !runs(server));
      assert.equal(stillRunsAfter(here, () => {}), null);
    } finally {
      await it.end();
    }
  });

  it("an update never prunes the version a leftover server runs", async () => {
    const it = await install();
    try {
      await it.start();
      await it.crash();
      const files = runFiles(it.layout);
      const state = read(files.statePath);
      fs.writeFileSync(files.statePath, JSON.stringify({ ...state, appDir: path.join(appPaths(it.layout).versionsDir, "1.0.0") }));
      assert.equal(runningVersion({ layout: it.layout, ...files }), "1.0.0");
      assert.equal((await it.cli("stop")).status, 0);
      assert.equal(runningVersion({ layout: it.layout, ...files }), null);
    } finally {
      await it.end();
    }
  });
});

describe("the vault for connected apps", { concurrency: 3 }, () => {
  /** A managed Executor of `it` that a stand-in program runs; resolves its sidecar and itself. */
  async function vault(it) {
    const paths = controlPaths(it.layout);
    const [port] = await freePorts(1);
    setUpExecutor(paths, { port });
    const dir = path.join(it.state, "executor", "runtime", "stand-in");
    fs.mkdirSync(dir, { recursive: true });
    const binary = path.join(dir, "executor");
    fs.writeFileSync(binary, "#!/bin/sh\nexec sleep 300\n", { mode: 0o755 });
    const runtime = { dir, binary, version: "0.0.0", compat: null };
    const stateFile = path.join(it.state, "executor", "run", "state.json");
    fs.mkdirSync(it.run, { recursive: true }); // where the stop marker goes
    const { pid } = await startSidecar(paths, { runtime, probe: async () => ({ reachable: true }) });
    const child = await until("it runs", () => fs.existsSync(stateFile) && lookAt(read(stateFile).childPid));
    return { paths, runtime, sidecar: it.keep(lookAt(pid)), child: it.keep(child) };
  }

  it("can't be ended: `uninstall --purge` removes nothing, and its record stays", async () => {
    const it = await install();
    try {
      const { paths, sidecar } = await vault(it);
      const before = it.files("executor/logs");
      const refused = await it.stuck("uninstall", "--yes", "--purge");
      assert.equal(refused.status, 1, refused.stdout + refused.stderr);
      assert.match(refused.stderr, new RegExp(`the vault for connected apps \\(pid ${sidecar.pid}\\) could not be stopped: it still runs, so nothing was removed`));
      assert.deepEqual(it.files("executor/logs"), before);
      assert.equal((await stopSidecar(paths)).stopped, true);
    } finally {
      await it.end();
    }
  });

  it("outlived its sidecar: no second one is started, and a stop ends it", async () => {
    const it = await install();
    try {
      const { paths, runtime, sidecar, child } = await vault(it);
      signalOurs(sidecar, "SIGKILL");
      await until("the sidecar is gone", () => lookAt(sidecar.pid) === null);
      assert.ok(runs(child), "(witness) it lives on");
      await assert.rejects(startSidecar(paths, { runtime, probe: async () => ({ reachable: true }) }), { code: "executor_not_stopped", word: "SERVER_NOT_STOPPED" });
      assert.deepEqual(await stopSidecar(paths), { stopped: false, gone: true, pids: [] });
      assert.ok(!runs(child));
    } finally {
      await it.end();
    }
  });
});
