// A CLI command that rewrites the Bots' settings in its own process (`openbots executor off`, setup,
// start after Executor moved: executorCli.mjs `reapply`) computes them from its own environment. The
// always-on service runs the launcher with config/service.env (setup's built PATH: where `claude` and
// node are), so the launcher's settings write-deny the folder `claude` is started from (T3 starts it
// outside the sandbox). Run from a bare shell, the CLI must reach the same answer, or a Bot's shell
// could write into the program that runs outside its sandbox until the launcher's next ensure.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { readServiceEnv } from "../src/serviceEnv.mjs";

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "bin", "openbots.mjs");
const BARE = "/usr/bin:/bin";

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

/** An installed layout under a scratch home, a `claude` only service.env's PATH has, and the launcher's settings as the service writes them. */
function install() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-cli-env-")));
  roots.push(root);
  fs.chmodSync(root, 0o700);
  const home = path.join(root, "home");
  const state = path.join(home, ".openbots");
  const claudeBin = path.join(home, "apps", "claude", "bin");
  fs.mkdirSync(claudeBin, { recursive: true, mode: 0o755 });
  fs.writeFileSync(path.join(claudeBin, "claude"), "#!/bin/sh\necho 2.1.300\n", { mode: 0o755 });
  fs.mkdirSync(path.join(state, "config"), { recursive: true, mode: 0o700 });
  const servicePath = `${claudeBin}:${BARE}`;
  // A folder of sign-ins this host keeps outside the usual places, denied to Bots by name.
  const vault = path.join(home, "vault");
  fs.mkdirSync(vault, { mode: 0o700 });
  fs.writeFileSync(path.join(state, "config", "service.env"), `# OpenBots service environment\nPATH=${servicePath}\nOPEN_BOTS_SECRET_DIRS=${vault}\n`, { mode: 0o600 });
  const layout = resolveLayout({ dev: false, env: {}, home });
  const paths = controlPaths(layout, { home, env: {} });
  return { root, home, state, layout, paths, claudeBin, servicePath, vault };
}

const filesystem = (paths) => JSON.parse(fs.readFileSync(path.join(paths.claudeBotsDir, "settings.json"), "utf8")).sandbox?.filesystem ?? {};
const denyWrite = (paths) => JSON.parse(fs.readFileSync(path.join(paths.claudeBotsDir, "settings.json"), "utf8")).sandbox?.filesystem?.denyWrite ?? [];

describe("a CLI ensure from a bare shell, with the service's environment only in service.env", () => {
  it("keeps the folder `claude` runs from write-denied after `openbots executor off`", () => {
    const { home, layout, paths, claudeBin, servicePath, vault } = install();
    assert.equal(readServiceEnv(layout).PATH, servicePath);
    // The launcher, run by the service with service.env applied (bin/openbots.mjs `run`).
    const serviceEnv = { ...readServiceEnv(layout), HOME: home };
    ensureBotsSettings(controlPaths(layout, { home, env: serviceEnv }), { env: serviceEnv });
    assert.ok(denyWrite(paths).includes(claudeBin), `the service's ensure denies ${claudeBin}: ${JSON.stringify(denyWrite(paths))}`);
    assert.ok((filesystem(paths).denyRead ?? []).includes(vault), "the service's ensure denies reading the vault");
    // `openbots executor off` typed in a shell that has none of it.
    const run = spawnSync(process.execPath, [BIN, "executor", "off"], { env: { HOME: home, PATH: BARE }, encoding: "utf8", timeout: 60_000 });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    assert.ok(denyWrite(paths).includes(claudeBin), `${claudeBin} still write-denied after the CLI's ensure`);
    assert.ok(denyWrite(paths).includes(path.dirname(claudeBin)), "and the install above it");
    assert.ok((filesystem(paths).denyRead ?? []).includes(vault), "the vault still read-denied after the CLI's ensure");
  });
});
