// The guard's check again after one that failed (t3Guard/recheck.mjs), and the control API that runs it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { ensureBotsSettings, settingsSettled } from "../src/control/botsSettings.mjs";
import { botsProviderInfo } from "../src/control/botsProviderInfo.mjs";
import { BOTS_SETTINGS_LOCK, STATE_FILE } from "../src/control/botsSettingsState.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { writeEndpoints } from "../src/control/endpoints.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { probeT3Guard, t3GuardInstall } from "../src/control/t3Guard/api.mjs";
import { T3_GUARDED_TOOLS } from "../src/control/botsPolicy.mjs";
import { createGuardRecheck, RECHECK_AFTER_MS } from "../src/control/t3Guard/recheck.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

const ENV = { PATH: "/usr/bin:/bin" };
const LATE = "exit 2: OpenBots blocked this tool: the guard did not answer in time";
const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/** A host with two Bot folders and the Bots provider's settings dir, its endpoints naming `control`. */
function machine(control = "http://127.0.0.1:9") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-recheck-")));
  roots.push(root);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, "dev") } });
  const paths = controlPaths(layout, { home: path.join(root, "home"), env: {} });
  for (const slug of ["alpha", "beta"]) {
    fs.mkdirSync(path.join(layout.projectsDir, slug), { recursive: true });
    fs.writeFileSync(path.join(layout.projectsDir, slug, "bot.json"), "{}\n");
  }
  fs.mkdirSync(paths.claudeBotsDir, { recursive: true, mode: 0o700 });
  ensureControlToken(paths.controlDir);
  writeEndpoints(paths, { t3: "http://127.0.0.1:9", control });
  return { root, layout, paths };
}
/** A verdict for the hook command the launcher writes now, as probeT3Guard returns it. */
const verdict = (host, ok) => ({ ok, command: t3GuardInstall(host.paths).hook.hooks[0].command, at: new Date().toISOString(), detail: ok ? "exit 2" : LATE });
const denied = (host) => JSON.parse(fs.readFileSync(path.join(host.paths.claudeBotsDir, "settings.json"), "utf8")).permissions.deny;
const guardedDenied = (host) => T3_GUARDED_TOOLS.filter((tool) => denied(host).includes(tool));
/** Every file the ensure manages, hashed (the state's clock times left out). */
function digest(host) {
  const list = [path.join(host.paths.claudeBotsDir, "settings.json"), path.join(host.paths.controlDir, STATE_FILE)];
  for (const slug of ["alpha", "beta"]) list.push(path.join(host.layout.projectsDir, slug, ".claude", "settings.json"));
  const hash = crypto.createHash("sha256");
  for (const file of list) {
    let text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "(missing)";
    if (file.endsWith(STATE_FILE)) text = text.replace(/"(at|ensuredAt|checkedAt|probedAt|since)": "[^"]*"/g, '"$1": "-"');
    hash.update(`${path.relative(host.root, file)}\0${text}\0`);
  }
  return hash.digest("hex");
}

/** Timers the test runs by hand: `waits` lists each one's delay. */
function handTimers() {
  const queue = [];
  const waits = [];
  const counts = { unrefs: 0 };
  return {
    waits,
    counts,
    setTimer: (run, ms) => {
      const timer = { run, ms, cleared: false, unref: () => (counts.unrefs += 1) };
      queue.push(timer);
      waits.push(ms);
      return timer;
    },
    clearTimer: (timer) => {
      timer.cleared = true;
    },
    /** Runs the oldest live timer; false when none is waiting. */
    fire() {
      for (;;) {
        const timer = queue.shift();
        if (timer === undefined) return false;
        if (timer.cleared) continue;
        timer.run();
        return true;
      }
    },
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe("the guard's check again after one that failed", () => {
  it("checks again on its own timer, sooner first, then once a minute for as long as it fails, and ensures nothing", async () => {
    const timers = handTimers();
    let checks = 0;
    const ensured = [];
    const recheck = createGuardRecheck({ check: async () => (checks++, { ok: false, detail: LATE }), ensure: (v) => ensured.push(v), ...timers });
    recheck.after({ ok: false, detail: LATE });
    for (let i = 0; i < 8; i++) {
      assert.ok(timers.fire(), `check ${i + 1} is waiting`);
      await settle();
    }
    assert.equal(checks, 8);
    assert.deepEqual(ensured, []);
    assert.deepEqual(timers.waits, [...RECHECK_AFTER_MS, 60_000, 60_000, 60_000, 60_000]);
    assert.ok(recheck.pending(), "it still checks");
    // Its timer never keeps the launcher's process alive.
    assert.equal(timers.counts.unrefs, 9);
    recheck.stop();
  });

  it("more failed verdicts while one check waits neither restart its wait nor add a check", async () => {
    const timers = handTimers();
    let checks = 0;
    let release;
    const recheck = createGuardRecheck({ check: () => (checks++, new Promise((resolve) => (release = resolve))), ensure: () => {}, ...timers });
    recheck.after({ ok: false });
    recheck.after({ ok: false });
    recheck.after({ ok: false });
    assert.deepEqual(timers.waits, [RECHECK_AFTER_MS[0]]);
    timers.fire();
    // One under way: another failure, or a second tick, starts no second check.
    recheck.after({ ok: false });
    const again = recheck.tick();
    assert.equal(checks, 1);
    assert.deepEqual(timers.waits, [RECHECK_AFTER_MS[0]]);
    release({ ok: false });
    assert.equal(await again, "failed");
    assert.deepEqual(timers.waits, RECHECK_AFTER_MS.slice(0, 2));
    recheck.stop();
  });

  it("hands the ensure the check that passed, once, and then stops checking", async () => {
    const timers = handTimers();
    const answers = [{ ok: false, detail: LATE }, { ok: false, detail: LATE }, { ok: true, detail: "exit 2", n: 3 }];
    const ensured = [];
    const recheck = createGuardRecheck({ check: async () => answers.shift(), ensure: (v) => ensured.push(v), ...timers });
    recheck.after({ ok: false, detail: LATE });
    while (timers.fire()) await settle();
    assert.deepEqual(ensured, [{ ok: true, detail: "exit 2", n: 3 }]);
    assert.deepEqual(timers.waits, RECHECK_AFTER_MS.slice(0, 3));
    assert.equal(recheck.pending(), false);
    // The next failure starts again from the shortest wait.
    recheck.after({ ok: false, detail: LATE });
    assert.deepEqual(timers.waits.at(-1), RECHECK_AFTER_MS[0]);
    recheck.stop();
  });

  it("a pass that an ensure wrote ends the checks; a verdict it may not judge neither starts nor ends them", async () => {
    const timers = handTimers();
    let checks = 0;
    const recheck = createGuardRecheck({ check: async () => (checks++, { ok: false }), ensure: () => {}, ...timers });
    recheck.after(null);
    recheck.after(undefined);
    assert.equal(recheck.pending(), false);
    recheck.after({ ok: false });
    assert.equal(recheck.pending(), true);
    recheck.after(undefined);
    assert.equal(recheck.pending(), true);
    recheck.after({ ok: true });
    assert.equal(recheck.pending(), false);
    assert.equal(timers.fire(), false);
    assert.equal(checks, 0);
    // After a written pass, the next failure waits the shortest time again.
    recheck.after({ ok: false });
    timers.fire();
    await settle();
    assert.deepEqual(timers.waits.slice(-2), RECHECK_AFTER_MS.slice(0, 2));
    recheck.after({ ok: true });
    recheck.after({ ok: false });
    assert.equal(timers.waits.at(-1), RECHECK_AFTER_MS[0]);
    recheck.stop();
    // A check this API may not judge (another control API's hook) is no verdict: nothing more is scheduled.
    const quiet = createGuardRecheck({ check: async () => undefined, ensure: () => assert.fail("no ensure"), ...handTimers() });
    assert.equal(await quiet.tick(), "skipped");
    assert.equal(quiet.pending(), false);
  });

  it("a check or an ensure that throws is reported, never thrown, and the checks go on", async () => {
    const timers = handTimers();
    const errors = [];
    const answers = [() => Promise.reject(new Error("spawn failed")), async () => ({ ok: true })];
    let ensures = 0;
    const recheck = createGuardRecheck({
      check: () => answers.shift()(),
      ensure: () => {
        ensures++;
        if (ensures === 1) throw new Error("disk full");
      },
      onError: (error) => errors.push(error.message),
      ...timers,
    });
    recheck.after({ ok: false });
    timers.fire();
    await settle();
    answers.push(async () => ({ ok: true }));
    timers.fire();
    await settle();
    timers.fire();
    await settle();
    assert.deepEqual(errors, ["spawn failed", "disk full"]);
    assert.equal(ensures, 2);
    assert.equal(recheck.pending(), false);
  });

  it("stop ends the checks: a waiting one never runs, one under way ensures nothing and schedules nothing", async () => {
    const waiting = handTimers();
    let checks = 0;
    const idle = createGuardRecheck({ check: async () => (checks++, { ok: true }), ensure: () => checks++, ...waiting });
    idle.after({ ok: false });
    idle.stop();
    assert.equal(waiting.fire(), false);
    assert.equal(checks, 0);
    for (const answer of [{ ok: true }, { ok: false }]) {
      const timers = handTimers();
      let release;
      let ensures = 0;
      const recheck = createGuardRecheck({ check: () => new Promise((resolve) => (release = resolve)), ensure: () => ensures++, ...timers });
      recheck.after({ ok: false });
      timers.fire();
      recheck.stop();
      release(answer);
      await settle();
      recheck.after({ ok: false });
      assert.equal(timers.fire(), false, `stopped while a check that ${answer.ok ? "passes" : "fails"} was under way`);
      assert.equal(ensures, 0);
    }
  });

  it("the guarded tools stay denied until a check passes, and then the ensure writes what the start's writes when the guard answers", async () => {
    const host = machine();
    // The start's ensure whose check ran out of time: every guarded tool denied.
    ensureBotsSettings(host.paths, { env: ENV, t3Probe: null, t3GuardProbe: verdict(host, false) });
    assert.deepEqual(guardedDenied(host), [...T3_GUARDED_TOOLS]);
    assert.equal(botsProviderInfo(host.paths).t3Guard, "missing");
    const before = fs.readFileSync(path.join(host.paths.claudeBotsDir, "settings.json"), "utf8");
    const timers = handTimers();
    let fails = 3;
    const recheck = createGuardRecheck({
      check: async () => verdict(host, fails-- <= 0),
      ensure: (passed) => ensureBotsSettings(host.paths, { env: ENV, t3GuardProbe: passed }),
      ...timers,
    });
    recheck.after(verdict(host, false));
    for (let i = 0; i < 3; i++) {
      timers.fire();
      await settle();
      // A failed check writes nothing: the tools stay denied.
      assert.equal(fs.readFileSync(path.join(host.paths.claudeBotsDir, "settings.json"), "utf8"), before, `after failed check ${i + 1}`);
      assert.equal(botsProviderInfo(host.paths).t3Guard, "missing");
    }
    timers.fire();
    await settle();
    assert.deepEqual(guardedDenied(host), []);
    assert.equal(botsProviderInfo(host.paths).t3Guard, "ok", botsProviderInfo(host.paths).t3GuardProblem);
    const reopened = digest(host);
    // The same disk ensured as the start does when its check passed (the T3 verdict the recheck kept).
    ensureBotsSettings(host.paths, { env: ENV, t3Probe: null, t3GuardProbe: verdict(host, true) });
    assert.equal(digest(host), reopened);
  });
});

/** A port nothing listens on now. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer().once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

describe("the launcher's control API checks the guard again", () => {
  /** A check that ran out of time, for the command the hook runs. */
  const late = (hook) => ({ ok: false, command: hook?.hooks?.[0]?.command ?? null, at: new Date().toISOString(), detail: LATE });
  /** A control API on a port its endpoints name (so it judges its own hook), T3 never answering. */
  async function serve(guardCheck, options = {}) {
    const port = await freePort();
    const host = machine(`http://127.0.0.1:${port}`);
    const server = await startControlServer({ port, paths: host.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, t3StartupMs: 60_000, guardCheck, guardRecheckAfterMs: [30], ...options });
    const close = () => new Promise((resolve) => server.close(resolve));
    return { host, server, port, close };
  }

  it("after its start's check ran out of time: the tools stay denied until a real check passes", async () => {
    // The start's check (T3 not up yet: only the one once this API listens) and the next two run out of time; then the real one.
    let lateFor = 3;
    const checks = [];
    const { host, close } = await serve(async (hook) => {
      const result = lateFor-- > 0 ? late(hook) : await probeT3Guard(hook);
      checks.push(result.ok);
      return result;
    });
    try {
      await waitFor(() => checks.length >= 1 && botsProviderInfo(host.paths).t3GuardProblem !== "not checked yet", "the start's check");
      assert.equal(botsProviderInfo(host.paths).t3Guard, "missing");
      await waitFor(() => botsProviderInfo(host.paths).t3Guard === "ok", "a check that passed");
      // Every check before the open failed, and the one that opened it was the real one.
      assert.deepEqual(checks.slice(0, 4), [false, false, false, true]);
      assert.deepEqual(guardedDenied(host), []);
    } finally {
      await close();
    }
  });

  it("after an in-app ensure's check ran out of time, too", async () => {
    let failNext = false;
    const checks = [];
    const { host, server, port, close } = await serve(async (hook) => {
      const result = failNext ? late(hook) : await probeT3Guard(hook);
      failNext = false;
      checks.push(result.ok);
      return result;
    });
    try {
      await waitFor(() => botsProviderInfo(host.paths).t3Guard === "ok", "the start's check");
      const before = checks.length;
      failNext = true;
      const token = fs.readFileSync(path.join(host.paths.controlDir, "token"), "utf8").trim();
      const response = await fetch(`http://127.0.0.1:${port}/v1/bots-provider/ensure`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" });
      assert.equal(response.status, 200);
      assert.equal(botsProviderInfo(host.paths).t3Guard, "missing");
      await waitFor(() => botsProviderInfo(host.paths).t3Guard === "ok", "the check again");
      assert.deepEqual(checks.slice(before), [false, true]);
      void server;
    } finally {
      await close();
    }
  });

  it("never opens them while every check fails, and stops checking when it closes", async () => {
    let checks = 0;
    const { host, close } = await serve(async (hook) => (checks++, late(hook)), { guardRecheckAfterMs: [20] });
    try {
      await waitFor(() => checks >= 6, "it keeps checking");
      assert.equal(botsProviderInfo(host.paths).t3Guard, "missing");
      assert.deepEqual(guardedDenied(host), [...T3_GUARDED_TOOLS]);
    } finally {
      await close();
    }
    const closedAt = checks;
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(checks, closedAt);
  });

  it("writes nothing when the Bots provider's settings dir went away before a check passed", async () => {
    let lateFor = 2;
    let checks = 0;
    const { host, close } = await serve(
      async (hook) => {
        const result = lateFor-- > 0 ? late(hook) : await probeT3Guard(hook);
        checks++;
        return result;
      },
      { guardRecheckAfterMs: [40] },
    );
    try {
      await waitFor(() => checks >= 1 && botsProviderInfo(host.paths).t3GuardProblem !== "not checked yet", "the start's check");
      fs.rmSync(host.paths.claudeBotsDir, { recursive: true, force: true });
      await waitFor(() => checks >= 3, "a check that passed");
      assert.equal(lateFor < 0, true);
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(fs.existsSync(host.paths.claudeBotsDir), false);
    } finally {
      await close();
    }
  });

  it("a server that does not ensure on start (a test, a sidecar) never checks on its own", async () => {
    let checks = 0;
    const { host, port, close } = await serve(async (hook) => (checks++, late(hook)), { ensureOnStart: false });
    try {
      const token = fs.readFileSync(path.join(host.paths.controlDir, "token"), "utf8").trim();
      await fetch(`http://127.0.0.1:${port}/v1/bots-provider/ensure`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: "{}" });
      assert.equal(checks, 1);
      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(checks, 1);
    } finally {
      await close();
    }
  });
});

describe("the guard's check again while another process holds the Bots' settings", () => {
  it("a check that passes writes nothing, throws nothing, keeps the tools as they were and comes again; once the holder ends the next one opens them", async () => {
    const port = await freePort();
    const host = machine(`http://127.0.0.1:${port}`);
    const timers = handTimers();
    const errors = [];
    let pass = false;
    const checks = [];
    const guardCheck = async (hook) => {
      const result = pass ? { ok: true, command: hook.hooks[0].command, at: new Date().toISOString(), detail: "exit 2" } : { ok: false, command: hook?.hooks?.[0]?.command ?? null, at: new Date().toISOString(), detail: LATE };
      checks.push(result.ok);
      return result;
    };
    const server = await startControlServer({ port, paths: host.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, t3StartupMs: 60_000, guardCheck, guardRecheckTimers: { setTimer: timers.setTimer, clearTimer: timers.clearTimer }, onError: (error) => errors.push(error) });
    const lock = path.join(host.paths.controlDir, BOTS_SETTINGS_LOCK);
    let holder = null;
    try {
      // The start's check failed: the guarded tools are denied and a check again waits.
      await waitFor(() => checks.length >= 1 && timers.waits.length >= 1, "the start's failed check and its recheck");
      assert.deepEqual(guardedDenied(host), [...T3_GUARDED_TOOLS]);
      // Another process, alive but paused, holds the Bots' settings.
      holder = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      fs.writeFileSync(lock, `${holder.pid} held ${new Date().toISOString()}\n`);
      process.kill(holder.pid, "SIGSTOP");
      const before = digest(host);
      pass = true;
      const waitsBefore = timers.waits.length;
      const started = Date.now();
      assert.equal(timers.fire(), true);
      await waitFor(() => timers.waits.length > waitsBefore, "the check scheduled again", 5_000);
      assert.ok(Date.now() - started < 2_000, `the launcher's thread went on (${Date.now() - started} ms)`);
      assert.equal(checks.at(-1), true, "that check passed");
      assert.equal(digest(host), before, "nothing was written without the lock");
      assert.deepEqual(guardedDenied(host), [...T3_GUARDED_TOOLS], "the guarded tools stay as they were");
      assert.ok(errors.some((error) => /bots-settings\.lock/.test(String(error?.message))), "the busy lock was reported, not thrown");
      // The holder ends: the next check opens them.
      process.kill(holder.pid, "SIGCONT");
      holder.kill();
      await new Promise((resolve) => holder.once("exit", resolve));
      fs.rmSync(lock, { force: true });
      assert.equal(timers.fire(), true);
      await waitFor(() => guardedDenied(host).length === 0, "the guarded tools open", 5_000);
      // The record is written after the settings, off this thread.
      await settingsSettled(host.paths);
      assert.equal(botsProviderInfo(host.paths).t3Guard, "ok");
    } finally {
      if (holder !== null && holder.exitCode === null && holder.signalCode === null) {
        try {
          process.kill(holder.pid, "SIGCONT");
        } catch {
          // gone
        }
        holder.kill();
      }
      fs.rmSync(lock, { force: true });
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

async function waitFor(check, what, ms = 20_000) {
  const until = Date.now() + ms;
  for (;;) {
    let ok = false;
    try {
      ok = check();
    } catch {
      ok = false;
    }
    if (ok) return;
    if (Date.now() > until) assert.fail(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
