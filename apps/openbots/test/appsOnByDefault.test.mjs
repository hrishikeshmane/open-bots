// Apps are on by default (owner, 2026-11-09: "seamless, always yes"). A launcher that starts gets
// Executor ready in the background unless the owner turned apps off; `openbots setup` asks nothing.
// No test here downloads Executor: every turn-on is a stand-in.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { APPS_OFF_FILE, executorDirs, executorStatus, readAppsOff, readExecutorConfig, writeAppsOff } from "../src/control/executor.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { appsStartPlan, executorCommand, setUpExecutor } from "../src/executorCli.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { appsBeforeStart, appsStep } from "../src/setup.mjs";

const OLD = "Connected apps need a newer system (glibc 2.35+); this machine has glibc 2.26";
const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/** A fresh install's state (`dev: true`: a contributor's dev launcher). */
function machine({ dev = false } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-apps-on-")));
  roots.push(root);
  const state = path.join(root, "state");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev, env: dev ? { OPEN_BOTS_DEV_DIR: state } : { OPEN_BOTS_HOME: state } });
  return { root, layout, paths: controlPaths(layout, { home: root }) };
}

function request(port, token, { method = "GET", url, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: url, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}`, "content-type": "application/json" } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, json: raw ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

/** The supervisor's control API (`appsOnStart`), with a stand-in turn-on that resolves when told. */
async function launcher(m) {
  const token = ensureControlToken(m.paths.controlDir);
  const calls = [];
  const lines = [];
  let release;
  const server = await startControlServer({
    port: 0,
    paths: m.paths,
    launcherVersion: "0.0.1",
    t3Version: "test",
    dev: m.layout.dev,
    ensureOnStart: false,
    appsOnStart: true,
    log: (line) => lines.push(line),
    executorTurnOn: (paths, options) => {
      calls.push(options);
      return new Promise((resolve, reject) => (release = { resolve, reject }));
    },
  });
  const port = server.address().port;
  return { server, calls, lines, release: () => release, get: async () => (await request(port, token, { url: "/v1/executor" })).json, post: (url) => request(port, token, { method: "POST", url, body: "{}" }) };
}

describe("a launcher that starts gets apps ready (appsStartPlan)", () => {
  it("an install with nothing set up gets them ready, the glibc-compat path included", () => {
    const m = machine();
    assert.deepEqual(appsStartPlan(m.paths, { hostProblem: null }), { ensure: true, why: null });
  });

  it("an existing install whose apps are set up starts them", () => {
    const m = machine();
    setUpExecutor(m.paths, {});
    assert.equal(appsStartPlan(m.paths, { hostProblem: null }).ensure, true);
  });

  it("leaves apps off once the owner turned them off, even when the record can't be read", () => {
    const m = machine();
    writeAppsOff(m.paths, "test");
    const plan = appsStartPlan(m.paths, { hostProblem: null });
    assert.equal(plan.ensure, false);
    assert.match(plan.why, /you turned them off/);
    fs.writeFileSync(path.join(m.paths.controlDir, APPS_OFF_FILE), "not json");
    assert.equal(appsStartPlan(m.paths, { hostProblem: null }).ensure, false, "an unreadable off is still off");
  });

  it("never sets up or starts a managed Executor this computer can't run", () => {
    const m = machine();
    assert.deepEqual(appsStartPlan(m.paths, { hostProblem: OLD }), { ensure: false, why: OLD });
    setUpExecutor(m.paths, {});
    assert.equal(appsStartPlan(m.paths, { hostProblem: OLD }).ensure, false);
  });

  it("keeps the crash limit: a sidecar that gave up is not started again by a launcher start", () => {
    const m = machine();
    setUpExecutor(m.paths, {});
    const { runDir } = executorDirs(m.paths);
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, "state.json"), JSON.stringify({ quickFailures: 5, gaveUp: true }));
    const plan = appsStartPlan(m.paths, { hostProblem: null });
    assert.equal(plan.ensure, false);
    assert.match(plan.why, /`openbots executor start` tries again/);
  });

  it("a dev launcher starts the Executor it has and never sets one up by itself", () => {
    const m = machine({ dev: true });
    assert.equal(appsStartPlan(m.paths, { dev: true, hostProblem: null }).ensure, false);
    setUpExecutor(m.paths, { dev: true });
    assert.equal(appsStartPlan(m.paths, { dev: true, hostProblem: null }).ensure, true);
  });
});

describe("the owner's apps off", () => {
  it("`openbots executor off` records it; setting apps up again removes it", async () => {
    const m = machine();
    setUpExecutor(m.paths, {});
    const said = [];
    await executorCommand("off", {}, m.layout, { say: (line) => said.push(line), die: (message) => assert.fail(message) });
    assert.equal(readExecutorConfig(m.paths).config, null);
    assert.equal(readAppsOff(m.paths)?.by, "openbots executor off");
    assert.match(said.join("\n"), /Apps stay off until you turn them on/);
    assert.equal((await executorStatus(m.paths, { hostProblem: null })).off, true, "GET /v1/executor says off");
    setUpExecutor(m.paths, {});
    assert.equal(readAppsOff(m.paths), null);
    assert.equal((await executorStatus(m.paths, { hostProblem: null })).off, false);
  });

  it("nothing set up and never turned off is not off", async () => {
    const m = machine();
    assert.equal((await executorStatus(m.paths, { hostProblem: null })).off, false);
  });
});

describe("the launcher's control API as it starts (appsOnStart)", () => {
  it("gets apps ready in the background at once, and reports it on GET /v1/executor", async () => {
    const m = machine();
    const api = await launcher(m);
    try {
      assert.equal(api.calls.length, 1, "started without anyone asking");
      assert.equal(api.calls[0].dev, false);
      assert.equal((await api.get()).turnOn.state, "starting", "the web app shows Getting apps ready…");
      // A Turn on meanwhile joins the same run.
      assert.equal((await api.post("/v1/executor/turn-on")).json.state, "starting");
      assert.equal(api.calls.length, 1);
      api.release().resolve({ mode: "managed", setUp: true, started: true, reachable: true, error: null });
      await tick();
      assert.equal((await api.get()).turnOn.state, "on");
      assert.deepEqual(api.lines.filter((line) => line.startsWith("apps:")), ["apps: getting them ready", "apps: on"]);
    } finally {
      api.server.close();
    }
  });

  it("leaves apps off when the owner turned them off, and a Turn on still works", async () => {
    const m = machine();
    writeAppsOff(m.paths, "openbots executor off");
    const api = await launcher(m);
    try {
      assert.equal(api.calls.length, 0, "no download, no start");
      const status = await api.get();
      assert.deepEqual([status.turnOn.state, status.off], ["idle", true]);
      assert.match(api.lines.find((line) => line.startsWith("apps:")) ?? "", /^apps: not started: you turned them off/);
      await api.post("/v1/executor/turn-on");
      assert.equal(api.calls.length, 1, "the way back");
    } finally {
      api.server.close();
    }
  });

  it("a failed download is not fatal: the API keeps answering and says why", async () => {
    const m = machine();
    const api = await launcher(m);
    try {
      api.release().reject(Object.assign(new Error("the download failed: getaddrinfo ENOTFOUND github.com"), { reason: "install" }));
      await tick();
      const status = await api.get();
      assert.deepEqual([status.turnOn.state, status.turnOn.reason], ["failed", "install"]);
      assert.match(api.lines.at(-1), /^apps: not installed \(the download failed: .*\); the next start, Connect apps or `openbots executor start` tries again$/);
      // Try again from the web app runs it again.
      await api.post("/v1/executor/turn-on");
      assert.equal(api.calls.length, 2);
      api.release().resolve({ mode: "managed", setUp: false, started: true, reachable: true, error: null });
      await tick();
      assert.equal((await api.get()).turnOn.state, "on");
    } finally {
      api.server.close();
    }
  });

  it("other control servers (tests, a dev launcher with nothing set up) never get apps ready", async () => {
    const m = machine({ dev: true });
    const api = await launcher(m);
    try {
      assert.equal(api.calls.length, 0);
      assert.equal((await api.get()).turnOn.state, "idle");
    } finally {
      api.server.close();
    }
  });
});

describe("`openbots setup`'s apps step (no question)", () => {
  const rows = (result) => result.rows.map((row) => `${row.mark} ${row.text}`);

  it("turns apps on without asking and goes on while they get ready", async () => {
    const m = machine();
    let kicked = 0;
    const step = await appsStep(m.paths, { hostProblem: null, compat: null, kick: async () => (kicked += 1, { state: "starting" }), read: async () => ({ state: "on" }) });
    assert.equal(kicked, 1);
    // One row, once the rest is done: the settled one, never "getting ready" and then "on" (qa-4 f-07).
    assert.deepEqual(rows(step), []);
    assert.deepEqual([step.changes, step.nexts], [["apps on"], []]);
    assert.deepEqual(rows(await step.settle()), ["ok on: connect an account on Connect apps"]);
  });

  it("still getting ready once the rest is done: says that, once", async () => {
    const m = machine();
    const step = await appsStep(m.paths, { hostProblem: null, compat: null, kick: async () => ({ state: "starting" }), read: async () => ({ state: "starting" }) });
    assert.deepEqual(rows(step), []);
    assert.deepEqual(rows(await step.settle()), ["ok getting ready in the background (the first start downloads them)"]);
    // A launcher that doesn't answer the second read: the same one row.
    const unread = await appsStep(m.paths, { hostProblem: null, compat: null, kick: async () => ({ state: "starting" }), read: async () => { throw new Error("connect ECONNREFUSED"); } });
    assert.deepEqual(rows(await unread.settle()), ["ok getting ready in the background (the first start downloads them)"]);
  });

  it("names OpenBots' own system libraries on an older glibc and still turns apps on", async () => {
    const m = machine();
    const step = await appsStep(m.paths, { hostProblem: null, compat: { glibc: "2.28" }, kick: async () => ({ state: "starting" }), read: async () => null });
    assert.equal(step.rows[0].mark, "note");
    assert.match(step.rows[0].text, /2\.28/);
    assert.deepEqual(step.changes, ["apps on"]);
  });

  it("a failed download still finishes setup with one line that says when apps start, and the retry", async () => {
    const m = machine();
    const step = await appsStep(m.paths, { hostProblem: null, compat: null, kick: async () => ({ state: "starting" }), read: async () => ({ state: "failed", reason: "install", error: "the download failed" }) });
    const settled = await step.settle();
    // The row says what happens next itself (a person at a terminal reads rows only); the reason is the full report's.
    assert.deepEqual(rows(settled), ["warn didn't turn on: apps will start the next time OpenBots starts, or now with `openbots executor start`"]);
    assert.equal(settled.rows[0].detail, "the download failed");
    assert.deepEqual(settled.nexts, []);
  });

  it("a launcher API that didn't answer is a next line, not a failed setup", async () => {
    const m = machine();
    const step = await appsStep(m.paths, { hostProblem: null, compat: null, kick: async () => { throw new Error("connect ECONNREFUSED"); }, read: async () => null });
    // No plumbing words ("fetch failed", "ECONNREFUSED") in what a person reads: the reason is the full report's detail.
    assert.deepEqual(rows(step), ["warn not on yet: they start the next time OpenBots starts (`openbots restart`)"]);
    assert.equal(step.rows[0].detail, "connect ECONNREFUSED");
    assert.deepEqual(step.nexts, []);
    assert.deepEqual((await step.settle()).rows, []);
  });

  it("--no-apps records apps off before the server starts, so nothing downloads", async () => {
    const m = machine();
    assert.equal(appsBeforeStart(m.paths, { noApps: true, hostProblem: null }), "off");
    assert.equal(readAppsOff(m.paths)?.by, "openbots setup --no-apps");
    assert.equal(appsStartPlan(m.paths, { hostProblem: null }).ensure, false, "the launcher's start leaves them off");
    let kicked = 0;
    const step = await appsStep(m.paths, { noApps: true, hostProblem: null, compat: null, kick: async () => (kicked += 1), read: async () => null });
    assert.equal(kicked, 0);
    assert.deepEqual(rows(step), ["skip off (--no-apps); Connect apps in the web app, or `openbots executor setup`, turns them on"]);
  });

  it("--no-apps leaves apps already set up as they are", () => {
    const m = machine();
    setUpExecutor(m.paths, {});
    assert.equal(appsBeforeStart(m.paths, { noApps: true, hostProblem: null }), null);
    assert.equal(readAppsOff(m.paths), null);
  });

  it("--executor-port sets apps up on that port for the start to run", () => {
    const m = machine();
    assert.equal(appsBeforeStart(m.paths, { port: "4555", hostProblem: null }), "set up");
    assert.equal(readExecutorConfig(m.paths).config?.url, "http://127.0.0.1:4555");
  });

  it("a computer that can't run Executor is skipped: nothing written, nothing started", async () => {
    const m = machine();
    assert.equal(appsBeforeStart(m.paths, { port: "4555", hostProblem: OLD }), null);
    let kicked = 0;
    const step = await appsStep(m.paths, { hostProblem: OLD, kick: async () => (kicked += 1), read: async () => null });
    assert.equal(kicked, 0);
    assert.deepEqual(rows(step), [`skip ${OLD}; skipped`]);
    assert.equal(readExecutorConfig(m.paths).config, null);
    assert.equal(readAppsOff(m.paths), null, "not recorded as the owner's off: a newer system gets apps");
  });

  it("--check changes nothing and asks the launcher for nothing", async () => {
    const m = machine();
    assert.equal(appsBeforeStart(m.paths, { check: true, noApps: true, hostProblem: null }), null);
    let kicked = 0;
    const step = await appsStep(m.paths, { check: true, hostProblem: null, compat: null, kick: async () => (kicked += 1), read: async () => null });
    assert.equal(kicked, 0);
    assert.deepEqual(rows(step), ["skip not set up yet; OpenBots gets them ready when it starts"]);
    assert.equal(readAppsOff(m.paths), null);
  });
});
