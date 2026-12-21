// executor.json written by two processes: the CLI's `openbots executor off` (executorSidecar.mjs
// turnOffExecutor: executor.json removed and the owner's off recorded, under run/sidecar.lock) and
// the launcher adding an origin to a managed Executor (a sign-in's return page, executorSignIn.mjs
// allowReturnOrigin; an app on this computer, executorApps.mjs allowLocalOrigin). The launcher
// read the config when the request came in; a write from that copy after the off put executor.json
// back and removed the off (writeExecutorConfig does), and the restart after it started Executor
// again: the owner's "apps off" undone, the Bots' grants reaching it again.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { STATE_FILE } from "../src/control/botsSettingsState.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { readAppsOff, readExecutorConfig, writeExecutorConfig } from "../src/control/executor.mjs";
import { allowLocalOrigin } from "../src/control/executorApps.mjs";
import { allowReturnOrigin } from "../src/control/executorSignIn.mjs";
import { turnOnExecutor } from "../src/executorCli.mjs";
import { resolveLayout } from "../src/paths.mjs";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");

function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oe-")));
  const state = path.join(root, "state");
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  fs.mkdirSync(layout.root, { recursive: true });
  const paths = controlPaths(layout, { home: root });
  const config = writeExecutorConfig(paths, { version: 1, mode: "managed" }, { dev: true });
  return { root, state, paths, config };
}

/** `openbots executor off` in its own process, as the CLI runs it. */
function cliOff(m) {
  const code = `
    const { controlPaths } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "control/config.mjs")).href)});
    const { resolveLayout } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "paths.mjs")).href)});
    const { turnOffExecutor } = await import(${JSON.stringify(pathToFileURL(path.join(SRC, "control/executorSidecar.mjs")).href)});
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: ${JSON.stringify(m.state)} } });
    const paths = controlPaths(layout, { home: ${JSON.stringify(m.root)} });
    const { removed } = await turnOffExecutor(paths, { by: "openbots executor off" });
    process.stdout.write(String(removed));
  `;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.once("close", (exitCode) => resolve({ exitCode, stdout, stderr }));
  });
}

describe("an origin added to a managed Executor while the CLI turns apps off", () => {
  const roots = [];
  after(() => {
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  });

  for (const [name, add] of [
    ["a sign-in's return page (allowReturnOrigin)", (m, config, restart) => allowReturnOrigin(m.paths, config, "http://localhost:5399", { restart: async () => restart() })],
    ["an app on this computer (allowLocalOrigin)", (m, config, restart) => allowLocalOrigin(m.paths, config, "http://127.0.0.1:5400", { restart: async () => restart() })],
  ]) {
    it(`${name}: the owner's off stays, nothing is written or restarted (409 executor_off)`, async () => {
      const m = machine();
      roots.push(m.root);
      // What the request read when it came in, before the CLI's off.
      const read = readExecutorConfig(m.paths, { dev: true }).config;
      const off = await cliOff(m);
      assert.equal(off.exitCode, 0, off.stderr);
      assert.equal(off.stdout, "true", "the CLI removed executor.json");
      let restarts = 0;
      await assert.rejects(add(m, read, () => (restarts += 1)), (error) => error.status === 409 && error.code === "executor_off");
      assert.equal(restarts, 0, "Executor was not started again");
      assert.equal(readExecutorConfig(m.paths, { dev: true }).config, null, "executor.json stays removed");
      assert.notEqual(readAppsOff(m.paths), null, "the owner's off stays recorded");
    });
  }

  it("two origins added from the same copy are both kept", async () => {
    const m = machine();
    roots.push(m.root);
    const read = readExecutorConfig(m.paths, { dev: true }).config;
    await allowLocalOrigin(m.paths, read, "http://127.0.0.1:5400", { restart: async () => {} });
    await allowLocalOrigin(m.paths, read, "http://127.0.0.1:5401", { restart: async () => {} });
    await allowReturnOrigin(m.paths, read, "http://localhost:5402", { restart: async () => {} });
    await allowReturnOrigin(m.paths, read, "http://localhost:5403", { restart: async () => {} });
    const now = readExecutorConfig(m.paths, { dev: true }).config;
    assert.deepEqual(now.localOrigins, ["http://127.0.0.1:5400", "http://127.0.0.1:5401"]);
    assert.deepEqual(now.callbackOrigins, ["http://localhost:5402", "http://localhost:5403"]);
  });
});

describe("the launcher turning apps on while the CLI turns them off", () => {
  it("an off that lands while the turn-on checks its port is never undone: nothing is set up (declined off)", async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oe-")));
    try {
      const state = path.join(root, "state");
      const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
      fs.mkdirSync(layout.root, { recursive: true });
      const paths = controlPaths(layout, { home: root });
      const m = { root, state, paths };
      let offs = 0;
      // The port check is where the turn-on awaits: the CLI's off lands there, once.
      const bindError = async () => {
        if (offs++ === 0) {
          const off = await cliOff(m);
          assert.equal(off.exitCode, 0, off.stderr);
        }
        return null;
      };
      const result = await turnOnExecutor(paths, { port: 45999, hostProblem: null, bindError, ensureRuntime: async () => assert.fail("nothing is installed or started after the off") }).catch((error) => error);
      assert.equal(result?.declined, "off", String(result?.stack ?? JSON.stringify(result)));
      assert.equal(readExecutorConfig(paths, { dev: false }).config, null, "no executor.json was written");
      assert.notEqual(readAppsOff(paths), null, "the owner's off stays recorded");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("a turn-on asked for while apps were off still sets them up (the off it began with is not a later one)", async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oe-")));
    try {
      const state = path.join(root, "state");
      const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
      fs.mkdirSync(layout.root, { recursive: true });
      const paths = controlPaths(layout, { home: root });
      const off = await cliOff({ root, state, paths });
      assert.equal(off.exitCode, 0, off.stderr);
      const result = await turnOnExecutor(paths, { port: 45999, hostProblem: null, bindError: async () => null, ensureRuntime: async () => Promise.reject(new Error("stops here in this test")) }).catch((error) => error);
      assert.equal(result?.reason, "install", "it went on to install Executor");
      assert.equal(readExecutorConfig(paths, { dev: false }).config?.mode, "managed");
      assert.equal(readAppsOff(paths), null, "the off went with the setup");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("a turn-on's setup and the Bots' settings it re-applies", () => {
  /** A state with the Bots' provider set up (its settings ensured once), as a turn-on finds it. */
  function botsMachine() {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oe-")));
    const state = path.join(root, "state");
    const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
    fs.mkdirSync(layout.root, { recursive: true });
    const paths = controlPaths(layout, { home: root });
    fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
    ensureBotsSettings(paths, { env: { PATH: "/usr/bin:/bin" } });
    const settings = path.join(paths.claudeBotsDir, "settings.json");
    const ensuredAt = () => JSON.parse(fs.readFileSync(path.join(paths.controlDir, STATE_FILE), "utf8")).lastEnsure?.at ?? null;
    return { root, state, paths, settings, ensuredAt };
  }

  it("declined because apps were turned off meanwhile: no settings re-applied for a config that was never written", async () => {
    const m = botsMachine();
    try {
      const before = { bytes: fs.readFileSync(m.settings), at: m.ensuredAt() };
      let offs = 0;
      const bindError = async () => {
        if (offs++ === 0) {
          const off = await cliOff(m);
          assert.equal(off.exitCode, 0, off.stderr);
        }
        return null;
      };
      const result = await turnOnExecutor(m.paths, { port: 45999, hostProblem: null, bindError, ensureRuntime: async () => assert.fail("nothing is installed or started after the off") }).catch((error) => error);
      assert.equal(result?.declined, "off", String(result?.stack ?? JSON.stringify(result)));
      assert.equal(readExecutorConfig(m.paths, { dev: false }).config, null);
      assert.equal(m.ensuredAt(), before.at, "no ensure ran for the declined setup");
      assert.deepEqual(fs.readFileSync(m.settings), before.bytes, "the Bots' settings are as they were");
    } finally {
      fs.rmSync(m.root, { recursive: true, force: true });
    }
  });

  it("set up: the Bots' settings are re-applied after executor.json is written and before anything uses it", async () => {
    const m = botsMachine();
    try {
      const before = m.ensuredAt();
      let seen = null;
      // The first use of the new config: the runtime's install (then Executor's start).
      const ensureRuntime = async () => {
        const written = fs.statSync(path.join(m.paths.controlDir, "executor.json")).mtimeMs;
        seen = { at: m.ensuredAt(), writtenAt: written };
        throw new Error("stops here in this test");
      };
      const result = await turnOnExecutor(m.paths, { port: 45999, hostProblem: null, bindError: async () => null, ensureRuntime }).catch((error) => error);
      assert.equal(result?.reason, "install", String(result?.stack ?? JSON.stringify(result)));
      assert.ok(seen !== null, "the runtime step ran");
      assert.notEqual(seen.at, before, "an ensure ran between the setup and the first use");
      assert.ok(Date.parse(seen.at) >= Math.floor(seen.writtenAt) - 1, `that ensure ran after executor.json was written (${seen.at} vs ${new Date(seen.writtenAt).toISOString()})`);
    } finally {
      fs.rmSync(m.root, { recursive: true, force: true });
    }
  });
});
