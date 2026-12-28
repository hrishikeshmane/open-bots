// The key of the vault for connected apps goes only to the vault process this install's sidecar started
// (src/vaultConnection.mjs), from the launcher and from a Bot's adapter (the real CLI, as Claude starts
// it). While the vault is down any program can take its port: "a stranger" here is a process of its
// own that does, and keeps every byte it is sent.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, afterEach, describe, it } from "node:test";

import { controlPaths } from "../src/control/config.mjs";
import { writeInstalled } from "../src/control/connectors.mjs";
import { backendArgs, CONNECTORS_CLI, ensureManagedKeys, executorDirs, executorRequest, probeExecutor, runConnectorsCli, writeExecutorConfig } from "../src/control/executor.mjs";
import { startSidecar, stopSidecar } from "../src/control/executorSidecar.mjs";
import { turnOnExecutor } from "../src/executorCli.mjs";
import { startOf } from "../src/ownProcess.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { isManagedVault, vaultPids } from "../src/vaultConnection.mjs";
import { freePorts } from "./freePorts.mjs";
import { scratchDir } from "./scratch.mjs";
import { spawnStandIn } from "./standInSupervisor.mjs";

const skip = process.platform !== "linux" && process.platform !== "darwin";
const root = fs.realpathSync(scratchDir("openbots-vault-"));
/** A program on a port that writes down every byte: the stand-in vault (it answers) and the stranger. */
const PROGRAM = path.join(root, "program.cjs");
fs.writeFileSync(
  PROGRAM,
  `const fs = require("node:fs");
const [log, given] = process.argv.slice(2);
const server = require("node:http").createServer((request, response) => {
  if (request.url === "/moved") return response.writeHead(302, { location: "/v1/apps" }).end();
  response.setHeader("content-type", "application/json");
  if (request.url === "/dashboard/api/live/overview") return response.write("data: 1\\n\\n");
  response.end("[]");
});
server.on("connection", (socket) => { fs.appendFileSync(log + ".came", "x"); socket.on("data", (bytes) => fs.appendFileSync(log, bytes)); });
server.listen(Number(given ?? process.env.EXECUTOR_PORT), "127.0.0.1", () => console.log("up"));
`,
);
const children = new Set();
const running = new Set();
const stop = (child) =>
  new Promise((resolve) => {
    children.delete(child);
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("exit", resolve);
    child.kill("SIGKILL");
  });
afterEach(async () => {
  for (const paths of [...running]) await stopVault(paths);
  for (const child of [...children]) await stop(child);
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

let programs = 0;
const newLog = () => {
  const log = path.join(root, `log-${(programs += 1)}`);
  for (const file of [log, `${log}.came`]) fs.writeFileSync(file, "");
  return { log, sent: () => fs.readFileSync(log, "utf8"), came: () => fs.readFileSync(`${log}.came`, "utf8").length };
};
const up = (child) => new Promise((resolve, reject) => (child.stdout.once("data", resolve), child.once("exit", () => reject(new Error("it ended before it listened")))));
async function stranger(port) {
  const seen = newLog();
  const child = spawn(process.execPath, [PROGRAM, seen.log, String(port)], { stdio: ["ignore", "pipe", "inherit"] });
  children.add(child);
  await up(child);
  return { ...seen, child };
}

let installs = 0;
/** An install with a managed vault set up on a free port: `{ paths, config, port, key }`. */
async function install() {
  const paths = controlPaths(resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(root, `s${(installs += 1)}`) } }), { home: root });
  const { keyFile } = ensureManagedKeys(paths);
  const [port] = await freePorts(1);
  const config = writeExecutorConfig(paths, { version: 1, mode: "managed", port }, { dev: true });
  return { paths, config, port, key: fs.readFileSync(keyFile, "utf8").trim(), runDir: executorDirs(paths).runDir };
}
/** Its vault, started as the launcher starts it. */
async function startVault({ paths }) {
  const seen = newLog();
  const binary = path.join(root, `vault-${programs}`);
  fs.writeFileSync(binary, `#!/bin/sh\nexec '${process.execPath}' '${PROGRAM}' '${seen.log}'\n`, { mode: 0o755 });
  running.add(paths);
  const status = await startSidecar(paths, { runtime: { binary }, timeoutMs: 20_000 });
  assert.equal(status.running, true);
  return { ...seen, ...status };
}
async function stopVault(paths) {
  running.delete(paths);
  await stopSidecar(paths);
}
/** Both who send the vault its key, each as `{ ok, said }`. */
async function both({ paths, config }) {
  fs.mkdirSync(paths.connectorsDir, { recursive: true, mode: 0o700 });
  const [launcher, adapter] = await Promise.all([
    executorRequest(config, "GET", "/v1/apps?owner=local").then(() => ({ ok: true, said: "" }), (error) => ({ ok: false, said: error.message })),
    runConnectorsCli(["catalog", ...backendArgs(config)], { cwd: paths.connectorsDir }).then(({ code, stdout, stderr }) => ({ ok: code === 0 && JSON.parse(stdout).error === undefined, said: `${stdout}${stderr}` })),
  ]);
  return { launcher, adapter };
}
const oks = (answers) => Object.fromEntries(Object.entries(answers).map(([who, { ok }]) => [who, ok]));
const NOBODY = { launcher: false, adapter: false };
const EVERYONE = { launcher: true, adapter: true };

describe("the vault's key goes to the vault this install started", { skip, timeout: 120_000 }, () => {
  it("the launcher and a Bot's adapter reach it, the live feed too; once it is down a stranger on its port gets nothing from either", async () => {
    const machine = await install();
    const vault = await startVault(machine);
    const answers = await both(machine);
    assert.deepEqual(oks(answers), EVERYONE, JSON.stringify(answers));
    assert.ok(vault.sent().split(`Bearer ${machine.key}`).length > 3, "(witness) each sent the key");
    const controller = new AbortController();
    const { body } = await executorRequest(machine.config, "GET", "/dashboard/api/live/overview", { stream: true, signal: controller.signal });
    const reader = body.getReader();
    assert.equal(Buffer.from((await reader.read()).value).toString(), "data: 1\n\n", "a body that doesn't end is given as it comes");
    controller.abort();
    await assert.rejects(reader.read());
    await assert.rejects(executorRequest(machine.config, "GET", "/moved"), /not reachable/);

    await stopVault(machine.paths);
    assert.match((await probeExecutor(machine.config)).error, /not reachable at .* \(ECONNREFUSED\)/, "nobody there: said as before");
    const other = await stranger(machine.port);
    assert.deepEqual(oks(await both(machine)), NOBODY);
    assert.equal(other.sent(), "");
    assert.ok(other.came() >= 2, "(witness) both did try the port");
  });

  it("a record that isn't the vault's vouches for nobody", async () => {
    const machine = await install();
    const other = await stranger(machine.port);
    fs.mkdirSync(machine.runDir, { recursive: true, mode: 0o700 });
    const { pid } = other.child;
    for (const state of [{ childPid: pid, childStarted: "1@boot" }, { childPid: pid }, { childPid: process.pid, childStarted: startOf(process.pid) }, null]) {
      fs.writeFileSync(path.join(machine.runDir, "state.json"), JSON.stringify(state));
      assert.deepEqual(oks(await both(machine)), NOBODY, JSON.stringify(state));
    }
    assert.equal(other.sent(), "");
  });

  it("a sidecar from before it recorded when its vault began (it outlives an update) is known as the vault's parent", async () => {
    const { runDir } = await install();
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    const marker = path.join(runDir, "sidecar.json");
    fs.writeFileSync(marker, "{}");
    const sidecar = spawnStandIn(marker, `const c = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000); process.on('disconnect', () => process.exit())"], { stdio: ["ignore", "ignore", "ignore", "ipc"] }); console.log(c.pid);`, { stdio: ["ignore", "pipe", "inherit"] });
    children.add(sidecar);
    const vault = Number(await up(sidecar));
    fs.writeFileSync(path.join(runDir, "sidecar.pid"), `${sidecar.pid}\n`);
    const recorded = (childPid) => (fs.writeFileSync(path.join(runDir, "state.json"), JSON.stringify({ childPid })), vaultPids(runDir));
    assert.deepEqual(recorded(vault), [vault]);
    assert.deepEqual(recorded(process.pid), [], "another process of this user, which that sidecar didn't start");
  });
});

describe("a vault its owner runs", { skip, timeout: 60_000 }, () => {
  it("is reached at the address they gave, as before, with a key of its own or the managed one", async () => {
    const machine = await install();
    const own = path.join(root, "own.key");
    fs.writeFileSync(own, "k".repeat(40), { mode: 0o600 });
    const vault = await stranger(machine.port);
    const url = `http://127.0.0.1:${machine.port}`;
    for (const keyFile of [own, machine.config.keyFile]) {
      const config = writeExecutorConfig(machine.paths, { version: 1, mode: "external", url, keyFile }, { dev: true });
      assert.deepEqual(oks(await both({ ...machine, config })), EVERYONE);
    }
    assert.ok(vault.sent().includes(machine.key));
  });
  it("the managed key is for the managed vault unless the launcher's record says otherwise for this very address", async () => {
    const { paths, config } = await install();
    const at = "http://127.0.0.1:5001";
    assert.equal(isManagedVault(config.keyFile, at), true);
    writeExecutorConfig(paths, { version: 1, mode: "external", url: at, keyFile: config.keyFile }, { dev: true });
    assert.equal(isManagedVault(config.keyFile, at), false);
    assert.equal(isManagedVault(config.keyFile, "http://127.0.0.1:5002"), true);
    fs.rmSync(path.join(paths.controlDir, "executor.json"));
    assert.equal(isManagedVault(config.keyFile, at), true, "no record");
    assert.equal(isManagedVault("/somewhere/api.key", at), false);
  });
});

describe("after an update", { skip, timeout: 60_000 }, () => {
  it("a Bot whose adapter is another version's gets this one's once the vault answers, and only then", async () => {
    const machine = await install();
    await startVault(machine);
    const refreshed = [];
    const turnOn = () => turnOnExecutor(machine.paths, { dev: true, hostProblem: null, timeoutMs: 15_000, ensureRuntime: async () => ({ binary: "/unused" }), refresh: async () => (refreshed.push(1), { refreshed: ["mailbot"], failed: [] }) });
    const installed = (cli) => writeInstalled(machine.paths.connectorsDir, "mailbot", { snapshot: "s", entry: { command: "node", args: [cli, "serve"], env: { CONNECTORS_EXECUTOR_URL: machine.config.url } } });
    fs.mkdirSync(machine.paths.connectorsDir, { recursive: true, mode: 0o700 });
    installed(CONNECTORS_CLI);
    assert.equal((await turnOn()).refreshed, null);
    installed("/old/versions/0.6.0-alpha.16/dist/kit/connectors-mcp/cli.mjs");
    assert.deepEqual((await turnOn()).refreshed, { refreshed: ["mailbot"], failed: [] });
    assert.equal(refreshed.length, 1);
  });
});
