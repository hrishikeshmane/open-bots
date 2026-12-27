// One download, check and start of Executor at a time per state dir (research 32): install.lock
// and sidecar.lock (lock.mjs) in <state>/executor/run. A second caller waits and gets the first's
// result, a crashed holder's lock is taken over, and what a killed run left is swept at the next
// ensure. Every download is a stand-in served from disk; the "executor" is a shell script.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { readAppsOff, readExecutorConfig } from "../src/control/executor.mjs";
import * as Sidecar from "../src/control/executorSidecar.mjs";
import { executorCommand, setUpExecutor, turnOnExecutor } from "../src/executorCli.mjs";
import { ensureExecutorRuntime } from "../src/executorFetch.mjs";
import * as Lock from "../src/lock.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { ensureOptions, worldPaths } from "./fixtures/executor-lock-child.mjs";
import { scratchDir } from "./scratch.mjs";

const CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "executor-lock-child.mjs");
const VERSION = "9.9.9-test.1";
const KEY = "linux-x64";
const sha = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const age = (file, ms) => {
  const then = new Date(Date.now() - ms);
  fs.utimesSync(file, then, then);
};
const reachable = async () => ({ reachable: true, error: null });

/**
 * A state dir, a private download cache and a release on disk (an `executor` whose --version says
 * the pinned version and whose `serve` sleeps, padded so its download takes 16 pieces), written to
 * world.json for the children. `port`: a managed Executor is set up on it.
 */
function world({ port = null } = {}) {
  const root = fs.realpathSync(scratchDir("openbots-executor-locks-"));
  const pkg = path.join(root, "src", "package");
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, "executor"), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "executor v${VERSION}"; exit 0; fi\nexec sleep 300\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(pkg, "pad"), crypto.randomBytes(256 * 1024));
  const archive = path.join(root, "executor.tgz");
  assert.equal(spawnSync("tar", ["-czf", archive, "-C", path.join(root, "src"), "package"]).status, 0);
  const bytes = fs.readFileSync(archive);
  const sums = path.join(root, "SHA256SUMS");
  fs.writeFileSync(sums, `${sha(bytes)}  ./executor-${VERSION}-${KEY}.tgz\n`);
  const cache = path.join(root, "cache");
  fs.mkdirSync(cache, { mode: 0o700 });
  const w = {
    root,
    state: path.join(root, "state"),
    cache,
    archive,
    sums,
    gets: path.join(root, "gets.txt"),
    key: KEY,
    pin: { version: VERSION, sumsSha256: sha(fs.readFileSync(sums)), archives: { [KEY]: { sha256: sha(bytes), size: bytes.length } } },
  };
  fs.writeFileSync(w.gets, "");
  fs.writeFileSync(path.join(root, "world.json"), JSON.stringify(w));
  w.file = path.join(root, "world.json");
  w.layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: w.state } });
  w.paths = worldPaths(w);
  w.cacheDir = path.join(cache, "executor");
  w.runtimeDir = path.join(w.paths.executorDir, "runtime");
  w.runDir = path.join(w.paths.executorDir, "run");
  w.installLock = path.join(w.runDir, "install.lock");
  w.cached = `${sha(bytes)}.tgz`;
  if (port !== null) setUpExecutor(w.paths, { port });
  return w;
}

const lines = (file) => fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
/** Lock, temp and stolen-lock files in the run dir: none once every holder is done. */
const lockLeftovers = (w) => list(w.runDir).filter((name) => /\.lock|\.tmp|\.stale-/.test(name));
const startingLines = (w) => (fs.existsSync(path.join(w.paths.executorDir, "logs", "executor.log")) ? lines(path.join(w.paths.executorDir, "logs", "executor.log")).filter((line) => /^=== \S+ starting /.test(line)).length : 0);

/** The live sidecar processes of this state dir, by their command line (never a pidfile). */
function liveSidecars(w) {
  const config = path.join(w.runDir, "sidecar.json");
  const ps = spawnSync("ps", ["-axww", "-o", "pid=,stat=,command="], { encoding: "utf8" });
  return ps.stdout
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/))
    .filter((match) => match && !match[2].startsWith("Z") && match[3].includes("sidecar.mjs") && match[3].includes(config))
    .map((match) => Number(match[1]));
}

async function until(check, { timeoutMs = 5_000, what = "the condition" } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

/** A runtime dir with the stand-in executor, as an install would leave it. */
function standInRuntime(w) {
  const dir = path.join(w.runtimeDir, `${VERSION}-${KEY}`);
  fs.mkdirSync(dir, { recursive: true });
  const binary = path.join(dir, "executor");
  fs.writeFileSync(binary, "#!/bin/sh\nexec sleep 300\n", { mode: 0o755 });
  return { dir, binary, version: VERSION, compat: null };
}

function child(mode, w, { env = {} } = {}) {
  const proc = spawn(process.execPath, [CHILD, mode, w.file], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  proc.stdout.on("data", (chunk) => (stdout += chunk));
  proc.stderr.on("data", (chunk) => (stderr += chunk));
  const exited = new Promise((resolve) => proc.once("close", (code, signal) => resolve({ code, signal, stdout, stderr })));
  const said = (marker) =>
    new Promise((resolve, reject) => {
      const look = () => stdout.includes(marker) && (resolve(), true);
      if (look()) return;
      proc.stdout.on("data", look);
      exited.then(() => reject(new Error(`the child exited before ${marker}: ${stderr}`)));
    });
  return { proc, exited, said };
}

/** Runs `mode` in a child until it says `marker`, then SIGKILLs it (by its own handle). */
async function killAt(w, mode, marker) {
  const run = child(mode, w);
  await run.said(marker);
  await sleep(300);
  run.proc.kill("SIGKILL");
  await run.exited;
}

describe("one Executor install at a time per state dir (install.lock)", () => {
  it("two concurrent ensures in one process: one download, one install, the same runtime", async () => {
    const w = world();
    const options = ensureOptions(w);
    const [a, b] = await Promise.all([ensureExecutorRuntime(w.paths, options), ensureExecutorRuntime(w.paths, options)]);
    assert.equal(lines(w.gets).length, 1, "one archive GET");
    assert.equal(a.dir, b.dir);
    assert.equal([a, b].filter((runtime) => runtime.installed).length, 1, "exactly one installed it; the other joined");
    assert.deepEqual(lockLeftovers(w), []);
  });

  it("three processes at once: one download, one sidecar, the same binary and pid for each, nothing left over", { timeout: 60_000 }, async () => {
    const w = world({ port: 45811 });
    try {
      const startAt = String(Date.now() + 1500);
      const runs = await Promise.all([1, 2, 3].map(() => child("turn-on", w, { env: { START_AT: startAt } }).exited));
      assert.equal(lines(w.gets).length, 1, `one archive GET in total:\n${runs.map((run) => run.stderr).join("\n")}`);
      for (const run of runs) assert.equal(run.code, 0, run.stderr);
      const reports = runs.map((run) => JSON.parse(run.stdout.trim().split("\n").at(-1)));
      assert.equal(new Set(reports.map((report) => report.binary)).size, 1, "every process runs the same binary");
      assert.equal(reports.filter((report) => report.installed).length, 1);
      assert.equal(reports.filter((report) => report.started).length, 1, "one started it, the others joined");
      assert.equal(new Set(reports.map((report) => report.pid)).size, 1, "every process reports the same sidecar");
      await until(() => startingLines(w) >= 1, { what: "the sidecar's first start" });
      await sleep(300);
      assert.equal(startingLines(w), 1, "Executor started once");
      assert.deepEqual(liveSidecars(w), [reports[0].pid]);
      assert.deepEqual(list(w.cacheDir), [w.cached]);
      assert.deepEqual(list(w.runtimeDir), [`${VERSION}-${KEY}`]);
      assert.deepEqual(lockLeftovers(w), []);
    } finally {
      await Sidecar.stopSidecar(w.paths);
    }
    assert.deepEqual(liveSidecars(w), []);
  });

  it("a lock whose holder died is taken at once; a live holder is waited for, and a short wait names it", async () => {
    const w = world();
    fs.mkdirSync(w.runDir, { recursive: true, mode: 0o700 });
    const dead = spawnSync(process.execPath, ["-e", "0"]);
    fs.writeFileSync(w.installLock, `${dead.pid} token ${new Date(Date.now() - 3_000).toISOString()}\n`);
    age(w.installLock, 3_000);
    const said = [];
    const runtime = await ensureExecutorRuntime(w.paths, ensureOptions(w, { log: (line) => said.push(line) }));
    assert.equal(runtime.installed, true);
    assert.ok(!said.some((line) => /waiting/.test(line)), `no wait for a dead holder:\n${said.join("\n")}`);
    assert.deepEqual(lockLeftovers(w), []);

    const other = world();
    const sleeper = spawn("sleep", ["30"]);
    try {
      fs.mkdirSync(other.runDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(other.installLock, `${sleeper.pid} token ${new Date().toISOString()}\n`);
      age(other.installLock, 5_000);
      const heard = [];
      await assert.rejects(
        ensureExecutorRuntime(other.paths, ensureOptions(other, { waitMs: 600, log: (line) => heard.push(line) })),
        new RegExp(`timed out waiting for .*install\\.lock \\(held by pid ${sleeper.pid}\\)`),
      );
      assert.ok(heard.some((line) => line.includes(`pid ${sleeper.pid}`)), heard.join("\n"));
      assert.equal(lines(other.gets).length, 0, "nothing downloaded while another process holds the lock");
    } finally {
      sleeper.kill();
    }
  });

  it("a run killed mid-download or mid-check leaves nothing after the next ensure", { timeout: 60_000 }, async () => {
    const w = world();
    await killAt(w, "hang-download", "STREAMING");
    assert.ok(list(w.cacheDir).some((name) => name.includes(".tmp-")), "the killed download left its temp file");
    await killAt(w, "hang-trial", "CHECKING");
    assert.ok(list(w.runtimeDir).some((name) => name.startsWith(".executor-staging-")), "the killed check left its staging dir");
    const runtime = await ensureExecutorRuntime(w.paths, ensureOptions(w));
    assert.equal(runtime.installed, true);
    assert.deepEqual(list(w.cacheDir), [w.cached], "only the checked archive in the cache");
    assert.deepEqual(list(w.runtimeDir), [`${VERSION}-${KEY}`], "only the runtime, nothing dot-named");
    assert.deepEqual(lockLeftovers(w), []);
  });

  it("a run killed while the runtime was already installed leaves nothing after the next ensure either", { timeout: 60_000 }, async () => {
    const w = world();
    await ensureExecutorRuntime(w.paths, ensureOptions(w));
    const dead = spawn(process.execPath, ["-e", "0"]);
    await new Promise((resolve) => dead.once("exit", resolve));
    fs.writeFileSync(path.join(w.cacheDir, `${w.cached}.tmp-${dead.pid}-${Date.now()}`), "partial");
    fs.mkdirSync(path.join(w.runtimeDir, ".executor-staging-killed"));
    const runtime = await ensureExecutorRuntime(w.paths, ensureOptions(w));
    assert.equal(runtime.installed, false, "the installed runtime is used as it is");
    assert.deepEqual(list(w.cacheDir), [w.cached]);
    assert.deepEqual(list(w.runtimeDir), [`${VERSION}-${KEY}`]);
  });

  it("another process's live download in the shared cache stays, however long nothing wrote it; a dead writer's goes; other names stay", async () => {
    const w = world();
    const dead = spawn(process.execPath, ["-e", "0"]);
    await new Promise((resolve) => dead.once("exit", resolve));
    const sleeper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
    try {
      fs.mkdirSync(w.cacheDir, { recursive: true, mode: 0o700 });
      const at = (name) => path.join(w.cacheDir, name);
      const live = `${"c".repeat(64)}.tgz.tmp-${sleeper.pid}-${Date.now()}`;
      const quiet = `${"d".repeat(64)}.tgz.tmp-${sleeper.pid}-${Date.now() - 40 * 60_000}`;
      const gone = `${"e".repeat(64)}.tgz.tmp-${dead.pid}-${Date.now()}`;
      const others = [`${"e".repeat(64)}.tgz.tmp-${dead.pid}-1.part`, `notes.tgz.tmp-${dead.pid}-1`, `${"e".repeat(64)}.tar.gz.tmp-${dead.pid}-1`];
      for (const name of [live, quiet, gone, ...others]) fs.writeFileSync(at(name), "partial");
      age(at(quiet), 40 * 60_000);
      await ensureExecutorRuntime(w.paths, ensureOptions(w));
      assert.ok(fs.existsSync(at(live)), "a live pid's fresh download is kept");
      assert.ok(fs.existsSync(at(quiet)), "a live pid's download nothing has written for 40 minutes is kept (never by age)");
      assert.equal(fs.existsSync(at(gone)), false, "a dead writer's download is removed");
      for (const name of others) assert.ok(fs.existsSync(at(name)), `${name} is not a download temp of this cache: kept`);
    } finally {
      sleeper.kill();
    }
  });

  it("an install keeps the runtime the last start ran (it may be running) and removes other old ones", async () => {
    const w = world();
    const running = path.join(w.runtimeDir, "9.9.8-test.1-linux-x64");
    const old = path.join(w.runtimeDir, "9.9.7-test.1-linux-x64");
    for (const dir of [running, old]) fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(w.runDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(w.runDir, "sidecar.json"), JSON.stringify({ runtime: { dir: running, binary: path.join(running, "executor"), compat: null } }));
    await ensureExecutorRuntime(w.paths, ensureOptions(w));
    assert.deepEqual(list(w.runtimeDir), [path.basename(running), `${VERSION}-${KEY}`].sort());
  });

  it("a waiter shows the holder's download progress, then joins its install", { timeout: 60_000 }, async () => {
    const w = world();
    const holder = child("ensure", w);
    await holder.said("STREAMING");
    const progress = [];
    const runtime = await ensureExecutorRuntime(w.paths, ensureOptions(w, { fetchImpl: async () => assert.fail("the holder downloads it, not the waiter"), onProgress: (step) => progress.push(step) }));
    const done = await holder.exited;
    assert.equal(done.code, 0, done.stderr);
    assert.equal(runtime.installed, false, "the holder installed it");
    assert.ok(progress.some((step) => step.phase === "download" && step.percent > 0 && step.percent < 100), JSON.stringify(progress));
    assert.equal(lines(w.gets).length, 1);
  });
});

describe("one Executor start, stop or off at a time per state dir (sidecar.lock)", () => {
  it("two concurrent starts in one process: one sidecar, started once", async () => {
    const w = world({ port: 45812 });
    const runtime = standInRuntime(w);
    try {
      const results = await Promise.all([Sidecar.startSidecar(w.paths, { runtime, probe: reachable }), Sidecar.startSidecar(w.paths, { runtime, probe: reachable })]);
      assert.deepEqual(results.map((result) => result.started).sort(), [false, true]);
      assert.equal(results[0].pid, results[1].pid);
      await until(() => startingLines(w) >= 1, { what: "the sidecar's first start" });
      await sleep(300);
      assert.equal(startingLines(w), 1);
      assert.deepEqual(liveSidecars(w), [results[0].pid]);
    } finally {
      await Sidecar.stopSidecar(w.paths);
    }
    assert.deepEqual(liveSidecars(w), []);
  });

  it("a status read while a sidecar starts always sees it: its pid file is never empty", { timeout: 60_000 }, async () => {
    const w = world({ port: 45815 });
    const runtime = standInRuntime(w);
    const stateFile = path.join(w.runDir, "state.json");
    try {
      for (let round = 0; round < 6; round += 1) {
        const { pid } = await Sidecar.startSidecar(w.paths, { runtime, probe: reachable });
        assert.ok(pid, "the start reports its sidecar");
        // The sidecar writes its pid file, then its state file, once it runs: read through both.
        const deadline = Date.now() + 10_000;
        while (!fs.existsSync(stateFile) && Date.now() < deadline) assert.equal(Sidecar.sidecarStatus(w.paths).pid, pid, `round ${round}`);
        assert.ok(fs.existsSync(stateFile), "the sidecar came up");
        assert.equal((await Sidecar.stopSidecar(w.paths)).stopped, true);
      }
    } finally {
      await Sidecar.stopSidecar(w.paths);
    }
    assert.deepEqual(liveSidecars(w), []);
  });

  it("apps turned off while a turn-on downloads: the start declines, nothing runs, and off holds", async () => {
    const w = world({ port: 45814 });
    const runtime = standInRuntime(w);
    let open;
    let entered;
    const gate = new Promise((resolve) => (open = resolve));
    const inEnsure = new Promise((resolve) => (entered = resolve));
    try {
      // The port is free to this test (`bindError`): a real bind of a fixed port in the ephemeral
      // range met another program's connection on CI, and ports have their own tests (executorPort).
      const turnOn = turnOnExecutor(w.paths, { hostProblem: null, timeoutMs: 1_000, bindError: async () => null, ensureRuntime: async () => (entered(), await gate, runtime) });
      await inEnsure;
      await executorCommand("off", {}, w.layout, { say: () => {}, die: (message) => assert.fail(message) });
      open();
      const result = await turnOn;
      assert.equal(result.declined, "off");
      assert.equal(result.started, false);
      assert.equal(Sidecar.sidecarStatus(w.paths).running, false);
      assert.deepEqual(liveSidecars(w), []);
      assert.equal(readExecutorConfig(w.paths).config, null, "executor.json stays removed");
      assert.notEqual(readAppsOff(w.paths), null, "apps stay off");
    } finally {
      await Sidecar.stopSidecar(w.paths);
    }
  });

  it("a restart for new origins and a start at the same time leave one sidecar", async () => {
    const w = world({ port: 45813 });
    const runtime = standInRuntime(w);
    try {
      await Sidecar.startSidecar(w.paths, { runtime, probe: reachable });
      await Promise.all([Sidecar.restartSidecar(w.paths, { runtime, probe: reachable }), Sidecar.startSidecar(w.paths, { runtime, probe: reachable })]);
      await sleep(300);
      const pid = Sidecar.sidecarStatus(w.paths).pid;
      assert.ok(pid);
      assert.deepEqual(liveSidecars(w), [pid]);
    } finally {
      await Sidecar.stopSidecar(w.paths);
    }
    assert.deepEqual(liveSidecars(w), []);
  });
});

describe("lock.mjs: pid reuse after a reboot, and a nested acquire", () => {
  it("a lock recorded before this boot is stale even when its pid is alive now; a live holder since is held", async () => {
    const file = path.join(scratchDir("openbots-executor-locks-"), "any.lock");
    const sleeper = spawn("sleep", ["30"]);
    const boot = Date.now() - os.uptime() * 1000;
    try {
      const before = new Date(boot - 60_000);
      for (const content of [`${sleeper.pid} token ${before.toISOString()}\n`, `${sleeper.pid} token\n`]) {
        fs.writeFileSync(file, content);
        fs.utimesSync(file, before, before);
        const release = Lock.tryAcquireLock(file);
        assert.ok(release, `taken: ${JSON.stringify(content)} is from before this boot`);
        release();
      }
      fs.writeFileSync(file, `${sleeper.pid} token ${new Date().toISOString()}\n`);
      age(file, 5_000);
      assert.equal(Lock.tryAcquireLock(file), null, "a live holder since this boot keeps it");
    } finally {
      sleeper.kill();
    }
  });

  const bootId = (() => {
    try {
      return fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
    } catch {
      return null;
    }
  })();
  it("on Linux the boot is the lock's boot_id, so a clock that jumps after boot never frees a live holder's lock", { skip: bootId ? false : "no boot_id on this system" }, async () => {
    const file = path.join(scratchDir("openbots-executor-locks-"), "any.lock");
    const sleeper = spawn("sleep", ["30"]);
    try {
      const longAgo = new Date(Date.now() - os.uptime() * 1000 - 3_600_000).toISOString();
      fs.writeFileSync(file, `${sleeper.pid} token ${longAgo} ${bootId}\n`);
      age(file, 5_000);
      assert.equal(Lock.tryAcquireLock(file), null, "this boot's lock is held, whatever its time says");
      fs.writeFileSync(file, `${sleeper.pid} token ${new Date().toISOString()} ${"0".repeat(8)}-another-boot\n`);
      age(file, 5_000);
      const release = Lock.tryAcquireLock(file);
      assert.ok(release, "another boot's lock is stale, whatever its time says");
      assert.match(fs.readFileSync(file, "utf8"), new RegExp(` ${bootId} \\d+@${bootId}\\n$`), "a lock names its boot");
      release();
    } finally {
      sleeper.kill();
    }
  });

  it("a nested withLock on the same file rejects at once; sibling callers still take turns", async () => {
    const file = path.join(scratchDir("openbots-executor-locks-"), "any.lock");
    const began = Date.now();
    await assert.rejects(
      Lock.withLock(file, () => Lock.withLock(file, async () => {}, { timeoutMs: 1_500 })),
      /already held by this call/,
    );
    assert.ok(Date.now() - began < 1_000, "at once, not after the wait");
    assert.equal(fs.existsSync(file), false, "the outer hold was released");
    const events = [];
    const hold = (name) =>
      Lock.withLock(file, async () => {
        events.push(`enter ${name}`);
        await sleep(80);
        events.push(`exit ${name}`);
      });
    await Promise.all([hold("a"), hold("b"), hold("c")]);
    assert.equal(events.length, 6);
    for (let index = 0; index < events.length; index += 2) assert.equal(events[index + 1], events[index].replace("enter", "exit"), events.join(", "));
  });
});
