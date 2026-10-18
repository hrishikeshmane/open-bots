// RC-12 (QA real-claude-1): after every restart readiness said "<t3> does not answer as T3
// (ECONNREFUSED) … Restart the launcher", because the control API's startup ensure probed T3
// while the supervisor's T3 was still booting, and every GET served that stored verdict.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { probeWhenUp, writeEndpoints } from "../src/control/endpoints.mjs";
import { startControlServer } from "../src/control/server.mjs";
import { ensureControlToken } from "../src/control/token.mjs";
import { resolveLayout } from "../src/paths.mjs";

function fakeMachine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-probe-")));
  const state = path.join(root, "home", "opne-bots-dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = controlPaths(layout, { home: path.join(root, "home") });
  fs.mkdirSync(paths.claudeBotsDir, { recursive: true, mode: 0o700 });
  return { paths, token: ensureControlToken(paths.controlDir), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function get(port, token, url) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: url, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${token}` } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
    });
    req.on("error", reject);
    req.end();
  });
}

/** A port nothing listens on (yet). */
async function freePort() {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/** A stand-in T3 on `port`: its well-known environment route, nothing else. */
async function fakeT3(port) {
  const server = http.createServer((req, res) => {
    if (req.url === "/.well-known/t3/environment") return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ environmentId: "env-test" }));
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return server;
}

const answersAsT3Problem = (info) => info.problems.find((problem) => problem.includes("does not answer as the OpenBots server")) ?? null;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(read, done, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > end) return value;
    await sleep(100);
  }
}

describe("T3's address after a launcher start (RC-12)", () => {
  it("is not judged while T3 boots, and is checked once it answers", async () => {
    const machine = fakeMachine();
    const t3Port = await freePort();
    writeEndpoints(machine.paths, { t3: `http://127.0.0.1:${t3Port}`, control: "http://127.0.0.1:4779" });
    // A previous run's verdict on disk: a failure from the last time T3 was down. It must not linger.
    const stale = { t3Probe: { origin: `http://127.0.0.1:${t3Port}`, ok: false, detail: "ECONNREFUSED", at: "2026-10-15T18:00:00.000Z" } };
    fs.writeFileSync(path.join(machine.paths.controlDir, "bots-settings.state.json"), JSON.stringify(stale), { mode: 0o600 });
    const control = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, t3StartupMs: 10_000 });
    let t3 = null;
    try {
      const port = control.address().port;
      const booting = await get(port, machine.token, "/v1/bots-provider");
      assert.equal(booting.status, 200);
      assert.equal(answersAsT3Problem(booting.json), null, "no verdict while T3 is still starting");
      t3 = await fakeT3(t3Port);
      // The startup check records the good probe once T3 answers.
      const state = await until(
        () => JSON.parse(fs.readFileSync(path.join(machine.paths.controlDir, "bots-settings.state.json"), "utf8")),
        (value) => value.t3Probe?.ok === true,
      );
      assert.equal(state.t3Probe?.ok, true, JSON.stringify(state.t3Probe));
      assert.equal(answersAsT3Problem((await get(port, machine.token, "/v1/bots-provider")).json), null);
    } finally {
      control.close();
      t3?.close();
      machine.cleanup();
    }
  });

  it("still says so when T3 never answers within the start-up window", async () => {
    const machine = fakeMachine();
    const t3Port = await freePort();
    writeEndpoints(machine.paths, { t3: `http://127.0.0.1:${t3Port}`, control: "http://127.0.0.1:4779" });
    const control = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, t3StartupMs: 300 });
    try {
      const port = control.address().port;
      const info = await until(() => get(port, machine.token, "/v1/bots-provider").then((response) => response.json), (value) => answersAsT3Problem(value) !== null);
      assert.match(answersAsT3Problem(info) ?? "", /does not answer as the OpenBots server \(ECONNREFUSED\)/);
    } finally {
      control.close();
      machine.cleanup();
    }
  });

  it("clears a failed check on the next GET once T3 answers (readiness' Re-check)", async () => {
    const machine = fakeMachine();
    const t3Port = await freePort();
    writeEndpoints(machine.paths, { t3: `http://127.0.0.1:${t3Port}`, control: "http://127.0.0.1:4779" });
    const control = await startControlServer({ port: 0, paths: machine.paths, launcherVersion: "0.0.1", t3Version: "test", dev: true, t3StartupMs: 200 });
    let t3 = null;
    try {
      const port = control.address().port;
      const failed = await until(() => get(port, machine.token, "/v1/bots-provider").then((response) => response.json), (value) => answersAsT3Problem(value) !== null);
      assert.notEqual(answersAsT3Problem(failed), null);
      t3 = await fakeT3(t3Port);
      assert.equal(answersAsT3Problem((await get(port, machine.token, "/v1/bots-provider")).json), null);
    } finally {
      control.close();
      t3?.close();
      machine.cleanup();
    }
  });
});

describe("probeWhenUp", () => {
  it("returns the first good probe, or the last failure at the deadline, or when closed", async () => {
    let calls = 0;
    const flaky = async (origin) => ({ origin, ok: ++calls >= 3, detail: calls >= 3 ? null : "ECONNREFUSED", at: "now" });
    assert.equal((await probeWhenUp("http://127.0.0.1:1", { intervalMs: 1, probe: flaky })).ok, true);
    assert.equal(calls, 3);
    const down = async (origin) => ({ origin, ok: false, detail: "ECONNREFUSED", at: "now" });
    assert.equal((await probeWhenUp("http://127.0.0.1:1", { deadlineMs: 20, intervalMs: 5, probe: down })).detail, "ECONNREFUSED");
    let tries = 0;
    await probeWhenUp("http://127.0.0.1:1", { intervalMs: 1, probe: async (origin) => (tries++, { origin, ok: false }), closed: () => tries >= 2 });
    assert.equal(tries, 2);
  });
});
