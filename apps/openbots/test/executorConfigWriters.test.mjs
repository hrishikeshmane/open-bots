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

import { controlPaths } from "../src/control/config.mjs";
import { readAppsOff, readExecutorConfig, writeExecutorConfig } from "../src/control/executor.mjs";
import { allowLocalOrigin } from "../src/control/executorApps.mjs";
import { allowReturnOrigin } from "../src/control/executorSignIn.mjs";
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
