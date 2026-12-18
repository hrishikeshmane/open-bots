// Another process alive but stuck (paused, a debugger) while it holds the Bots' settings lock
// (`<control>/bots-settings.lock`, control/botsSettings.mjs). The lock is never taken from a live
// holder: it may wake and write what it read. So the launcher waits for it OFF its one thread (every
// request and every Bot's permission check runs there), refuses a new Bot it cannot keep apart, and
// says in readiness who holds the settings and for how long.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { after, describe, it } from "node:test";

import { BOTS_SETTINGS_LOCK, ensureBotsSettings, ensureBotsSettingsWhenFree } from "../src/control/botsSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { syncConnectorRules } from "../src/control/grants.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { isLockTimeout, waitForLockFree, withLockSync } from "../src/lock.mjs";
import { turnOnExecutor } from "../src/executorCli.mjs";
import { resolveLayout } from "../src/paths.mjs";

const ENV = { PATH: "/usr/bin:/bin" };

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "os-")));
  const home = path.join(root, "home");
  fs.mkdirSync(home, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(home, "opne-bots-dev") } });
  const paths = controlPaths(layout, { home, ancestorsTop: root });
  fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
  return { root, layout, paths, lock: path.join(paths.controlDir, BOTS_SETTINGS_LOCK) };
}

const makeFolder = (paths, slug) => {
  fs.mkdirSync(path.join(paths.projectsDir, slug), { recursive: true });
  fs.writeFileSync(path.join(paths.projectsDir, slug, "bot.json"), "{}\n");
  return path.join(paths.projectsDir, slug);
};
const denyWrite = (paths) => JSON.parse(fs.readFileSync(path.join(paths.claudeBotsDir, "settings.json"), "utf8")).sandbox?.filesystem?.denyWrite ?? [];

/** A live process, paused (SIGSTOP), recorded as the lock's holder since `at`. */
function stuckHolder(lock, { at = new Date() } = {}) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, `${child.pid} stuck ${at.toISOString()}\n`);
  process.kill(child.pid, "SIGSTOP");
  const exited = new Promise((resolve) => child.once("exit", resolve));
  return {
    pid: child.pid,
    /** Resumed and ended by its pid; its lock goes with it, as a holder's release does. */
    async end() {
      try {
        process.kill(child.pid, "SIGCONT");
        process.kill(child.pid, "SIGTERM");
      } catch {
        // already gone
      }
      await exited;
      fs.rmSync(lock, { force: true });
    },
  };
}

function request(port, token, { method = "GET", url, body } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, ms: Date.now() - started, json: JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

describe("waiting for the Bots' settings lock without stopping the thread", () => {
  const roots = [];
  const holders = [];
  after(async () => {
    for (const holder of holders) await holder.end();
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  });

  it("withLockSync with no wait tries once and never sleeps", () => {
    const m = machine();
    roots.push(m.root);
    const holder = stuckHolder(m.lock);
    holders.push(holder);
    // Fifty tries: one that sleeps takes 20 ms or more, and most did when it could (median about
    // 30 ms). The median, not the longest: a busy machine slows a few file operations past that.
    const took = [];
    for (let i = 0; i < 50; i += 1) {
      const started = performance.now();
      assert.throws(() => withLockSync(m.lock, () => "taken", { timeoutMs: 0 }), (error) => isLockTimeout(error, m.lock) && error.lock.pid === holder.pid);
      took.push(performance.now() - started);
    }
    const median = took.sort((a, b) => a - b)[25];
    assert.ok(median < 15, `one try only (the median took ${Math.round(median)} ms)`);
  });

  it("waitForLockFree keeps the thread free while it waits, and returns once the holder ends", async () => {
    const m = machine();
    roots.push(m.root);
    const holder = stuckHolder(m.lock);
    holders.push(holder);
    let ticks = 0;
    const ticker = setInterval(() => (ticks += 1), 10);
    const waited = waitForLockFree(m.lock, { timeoutMs: 10_000 });
    await sleep(500);
    await holder.end();
    await waited;
    clearInterval(ticker);
    assert.ok(ticks >= 30, `the thread ran meanwhile (${ticks} ticks of 10 ms)`);
  });

  it("an ensure that cannot take the lock in time writes nothing, and one after the holder ends covers the new Bot", async () => {
    const m = machine();
    roots.push(m.root);
    makeFolder(m.paths, "chief");
    ensureBotsSettings(m.paths, { env: ENV });
    const file = path.join(m.paths.claudeBotsDir, "settings.json");
    const before = fs.readFileSync(file);
    const holder = stuckHolder(m.lock);
    holders.push(holder);
    const newbie = makeFolder(m.paths, "newbie");
    await assert.rejects(ensureBotsSettingsWhenFree(m.paths, { env: ENV, waitMs: 400 }), (error) => isLockTimeout(error, m.lock));
    assert.deepEqual(fs.readFileSync(file), before, "nothing written without the lock");
    const waiting = ensureBotsSettingsWhenFree(m.paths, { env: ENV, waitMs: 10_000 });
    await sleep(300);
    await holder.end();
    await waiting;
    assert.ok(denyWrite(m.paths).includes(path.join(newbie, "CLAUDE.md")), "covered once the holder ended");
  });
});

describe("the launcher's other writers of the Bots' settings wait off the thread too", () => {
  /** `run()` while a stuck holder has the lock: the thread keeps running until the holder ends, then `run` finishes. */
  async function whileStuck(run) {
    const m = machine();
    try {
      const holder = stuckHolder(m.lock);
      let ticks = 0;
      const ticker = setInterval(() => (ticks += 1), 10);
      let settled = false;
      const done = Promise.resolve(run(m)).finally(() => (settled = true));
      try {
        await sleep(500);
        assert.equal(settled, false, "it waited for the holder");
        assert.ok(ticks >= 30, `the thread ran meanwhile (${ticks} ticks of 10 ms)`);
      } finally {
        clearInterval(ticker);
        await holder.end();
      }
      return { m, result: await done };
    } finally {
      fs.rmSync(m.root, { recursive: true, force: true });
    }
  }

  it("a grant's rules sync (grants.mjs syncConnectorRules)", async () => {
    const { result } = await whileStuck((m) => syncConnectorRules(m.paths));
    assert.ok(result !== null && typeof result === "object");
  });

  it("turning apps on (executorCli.mjs turnOnExecutor: setup, then the settings re-applied)", async () => {
    const { result } = await whileStuck((m) => turnOnExecutor(m.paths, { dev: true, fake: true, hostProblem: null, timeoutMs: 1_000 }));
    assert.equal(result.mode, "fake");
  });
});

describe("the launcher while another process is stuck holding the Bots' settings", () => {
  it("answers at once, refuses a new Bot it cannot keep apart, and says who holds them", async () => {
    const m = machine();
    const token = ensureControlToken(m.paths.controlDir);
    m.paths.createLockWaitMs = 500;
    const server = await startControlServer({ port: 0, paths: m.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true });
    const port = server.address().port;
    // Held since 30 s ago: readiness names it past SETTINGS_LOCK_SLOW_MS.
    const holder = stuckHolder(m.lock, { at: new Date(Date.now() - 30_000) });
    try {
      // A folder no ensure listed yet (made by hand): the list asks for a cover, which must wait.
      const byHand = makeFolder(m.paths, "by-hand");
      const list = await request(port, token, { url: "/v1/bots" });
      assert.equal(list.status, 200);
      assert.ok(list.ms < 2_000, `the list answered in ${list.ms} ms`);
      // Every other request answers while that cover waits (the thread is free).
      for (let i = 0; i < 5; i += 1) {
        const health = await request(port, token, { url: "/v1/health" });
        assert.equal(health.status, 200);
        assert.ok(health.ms < 1_000, `health answered in ${health.ms} ms`);
        await sleep(100);
      }
      const create = await request(port, token, { method: "POST", url: "/v1/bots/newbie/folder", body: {} });
      assert.equal(create.status, 409, JSON.stringify(create.json));
      assert.equal(create.json.code, "settings_busy");
      assert.match(create.json.error, new RegExp(`Another OpenBots command \\(pid ${holder.pid}\\) is changing the Bots' safety settings`));
      assert.ok(!fs.existsSync(path.join(m.paths.projectsDir, "newbie")), "nothing of the refused Bot was made");
      const info = await request(port, token, { url: "/v1/bots-provider" });
      assert.ok(
        info.json.problems.some((problem) => problem.startsWith(`Another OpenBots command (pid ${holder.pid}) has been changing the Bots' safety settings for 3`) && problem.includes(`stop it (pid ${holder.pid})`)),
        JSON.stringify(info.json.problems),
      );
      // The holder ends: the cover that waited writes, and readiness no longer names it.
      await holder.end();
      const deadline = Date.now() + 15_000;
      while (!denyWrite(m.paths).includes(path.join(byHand, "CLAUDE.md"))) {
        if (Date.now() > deadline) assert.fail("the folder made by hand was never covered after the holder ended");
        await sleep(100);
      }
      const again = await request(port, token, { url: "/v1/bots-provider" });
      assert.ok(!again.json.problems.some((problem) => problem.startsWith("Another OpenBots command")), JSON.stringify(again.json.problems));
    } finally {
      await holder.end();
      server.close();
      fs.rmSync(m.root, { recursive: true, force: true });
    }
  });
});
