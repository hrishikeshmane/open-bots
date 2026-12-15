// The managed-Executor sidecar (src/sidecar.mjs): runs a child with secrets read from files at
// launch (never from its config), restarts it when it dies, and stops it with its group.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { APP_DIR } from "../src/paths.mjs";
import { managedCommand, managedKeyStorage } from "../src/control/executorSidecar.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (check, timeoutMs = 10_000, everyMs = 50) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = check();
    if (value) return value;
    await sleep(everyMs);
  }
  return null;
};
const readState = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

test("the sidecar passes secrets from 0600 files, restarts a dead child and stops cleanly", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-sidecar-"));
  try {
    const secret = path.join(dir, "api.key");
    fs.writeFileSync(secret, "s".repeat(40), { mode: 0o600 });
    const out = path.join(dir, "child.log");
    // The child records the secret's length (never the value) and stays up.
    const script = `require("fs").appendFileSync(${JSON.stringify(out)}, String(process.env.EXECUTOR_API_KEY.length) + "\\n"); setInterval(() => {}, 1000);`;
    const config = {
      name: "executor",
      command: process.execPath,
      args: ["-e", script],
      cwd: dir,
      env: { DO_NOT_TRACK: "1" },
      secretEnvFiles: { EXECUTOR_API_KEY: secret },
      logFile: path.join(dir, "executor.log"),
      pidFile: path.join(dir, "sidecar.pid"),
      stateFile: path.join(dir, "state.json"),
    };
    const configFile = path.join(dir, "sidecar.json");
    fs.writeFileSync(configFile, JSON.stringify(config), { mode: 0o600 });
    assert.ok(!fs.readFileSync(configFile, "utf8").includes("s".repeat(40)), "no secret in the config");
    const sidecar = spawn(process.execPath, [path.join(APP_DIR, "src", "sidecar.mjs"), configFile], { detached: true, stdio: "ignore" });
    const first = await until(() => readState(config.stateFile)?.childPid);
    assert.ok(first, "the child started");
    // The child writes its file after it starts: wait for the content, not just the pid.
    const written = () => {
      try {
        return fs.readFileSync(out, "utf8").trim();
      } catch {
        return null;
      }
    };
    assert.equal(await until(written), "40");
    process.kill(first, "SIGKILL");
    const second = await until(() => {
      const pid = readState(config.stateFile)?.childPid;
      return pid && pid !== first ? pid : null;
    });
    assert.ok(second, "a dead child is restarted");
    assert.equal(await until(() => readState(config.stateFile)?.restarts), 1);
    process.kill(-sidecar.pid, "SIGTERM");
    assert.ok(await until(() => !fs.existsSync(config.pidFile) && !fs.existsSync(config.stateFile)), "stop removes the run files");
    assert.ok(await until(() => {
      try {
        process.kill(second, 0);
        return false;
      } catch {
        return true;
      }
    }), "the child is stopped with it");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a secret file readable by others is refused (the child is not started)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-sidecar-"));
  try {
    const secret = path.join(dir, "api.key");
    fs.writeFileSync(secret, "s".repeat(40), { mode: 0o644 });
    fs.chmodSync(secret, 0o644);
    const config = { name: "executor", command: process.execPath, args: ["-e", "setInterval(() => {}, 1000)"], cwd: dir, env: {}, secretEnvFiles: { EXECUTOR_API_KEY: secret }, logFile: path.join(dir, "log"), pidFile: path.join(dir, "pid"), stateFile: path.join(dir, "state.json") };
    fs.writeFileSync(path.join(dir, "sidecar.json"), JSON.stringify(config));
    const sidecar = spawn(process.execPath, [path.join(APP_DIR, "src", "sidecar.mjs"), path.join(dir, "sidecar.json")], { detached: true, stdio: "ignore" });
    const state = await until(() => readState(config.stateFile)?.lastError);
    assert.match(state, /owner-only/);
    assert.equal(readState(config.stateFile).childPid, null);
    process.kill(-sidecar.pid, "SIGTERM");
    await until(() => !fs.existsSync(config.pidFile));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the managed command: the pinned release's own executor, loopback port, telemetry off, keys from keys.json (never its env)", () => {
  const paths = { root: "/state", executorDir: "/state/executor" };
  const config = { url: "http://127.0.0.1:4399", dataDir: "/state/executor/data", keyFile: "/state/executor/secrets/api.key", executorVersion: "2.0.0-beta.37" };
  assert.throws(() => managedCommand(paths, config), /no runtime installed/, "never npx, never a PATH executor");
  const runtime = { binary: "/state/executor/runtime/2.0.0-beta.37-linux-x64/executor" };
  const spec = managedCommand(paths, config, { runtime });
  assert.equal(spec.command, runtime.binary);
  assert.deepEqual(spec.args, ["serve"]);
  assert.equal(spec.env.EXECUTOR_PORT, "4399");
  assert.equal(spec.env.DO_NOT_TRACK, "1");
  assert.equal(spec.env.EXECUTOR_NO_UPDATE_CHECK, "1");
  assert.equal(spec.env.EXECUTOR_DATA_DIR, "/state/executor/data");
  assert.equal(spec.env.EXECUTOR_KEY_STORAGE, "file");
  assert.equal(spec.secretEnvFiles, undefined, "no key reaches Executor's environment (/proc/<pid>/environ)");
  assert.ok(!("EXECUTOR_API_KEY" in spec.env));
  // A data dir an earlier build made with env keys keeps them (Executor never switches storage itself).
  const legacy = managedCommand(paths, config, { runtime, storage: "env" });
  assert.deepEqual(legacy.secretEnvFiles, { EXECUTOR_API_KEY: "/state/executor/secrets/api.key", EXECUTOR_ENCRYPTION_KEY: "/state/executor/secrets/encryption.key" });
  assert.equal(legacy.env.EXECUTOR_KEY_STORAGE, undefined);
});

test("managed key storage: keys.json written once into a new data dir; file, external, keychain and wrong-key dirs (Executor's installation.json)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-keys-"));
  try {
    const paths = { root, executorDir: path.join(root, "executor") };
    const secrets = path.join(root, "executor", "secrets");
    fs.mkdirSync(secrets, { recursive: true, mode: 0o700 });
    const apiKey = "k".repeat(43);
    const encryptionKey = "e".repeat(64).replace(/e/g, "a");
    fs.writeFileSync(path.join(secrets, "api.key"), apiKey, { mode: 0o600 });
    fs.writeFileSync(path.join(secrets, "encryption.key"), encryptionKey, { mode: 0o600 });
    const config = (dataDir) => ({ url: "http://127.0.0.1:4399", dataDir, keyFile: path.join(secrets, "api.key"), executorVersion: "2.0.0-beta.37" });

    const fresh = path.join(root, "data-new");
    assert.deepEqual(managedKeyStorage(paths, config(fresh)), { storage: "file", problem: null });
    const keys = JSON.parse(fs.readFileSync(path.join(fresh, "keys.json"), "utf8"));
    assert.deepEqual(keys, { apiKey, encryptionKey });
    assert.equal(fs.statSync(path.join(fresh, "keys.json")).mode & 0o777, 0o600);
    assert.equal(fs.statSync(fresh).mode & 0o777, 0o700);
    // Executor adopted it (installation.json `file`): the same answer, the file untouched.
    fs.writeFileSync(path.join(fresh, "installation.json"), JSON.stringify({ version: 1, id: "1", state: "file" }));
    assert.deepEqual(managedKeyStorage(paths, config(fresh)), { storage: "file", problem: null });

    const external = path.join(root, "data-external");
    fs.mkdirSync(external);
    fs.writeFileSync(path.join(external, "installation.json"), JSON.stringify({ version: 1, id: "2", state: "external" }));
    assert.equal(managedKeyStorage(paths, config(external)).storage, "env");
    assert.equal(fs.existsSync(path.join(external, "keys.json")), false);

    const keychain = path.join(root, "data-keychain");
    fs.mkdirSync(keychain);
    fs.writeFileSync(path.join(keychain, "installation.json"), JSON.stringify({ version: 1, id: "3", state: "ready" }));
    assert.match(managedKeyStorage(paths, config(keychain)).problem, /OS keychain/);

    const other = path.join(root, "data-other");
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, "keys.json"), JSON.stringify({ apiKey: "z".repeat(43), encryptionKey }));
    assert.match(managedKeyStorage(paths, config(other)).problem, /another API key/);

    const orphan = path.join(root, "data-orphan");
    fs.mkdirSync(orphan);
    fs.writeFileSync(path.join(orphan, "executor.pglite"), "");
    assert.match(managedKeyStorage(paths, config(orphan)).problem, /no installation record/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("the sidecar gives up on a child that keeps dying young, and says so in its state (QA v0.4 bug 4)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-sidecar-giveup-"));
  try {
    const config = {
      name: "executor",
      command: process.execPath,
      args: ["-e", "process.exit(3)"],
      cwd: dir,
      env: {},
      logFile: path.join(dir, "executor.log"),
      pidFile: path.join(dir, "sidecar.pid"),
      stateFile: path.join(dir, "state.json"),
      maxQuickFailures: 3,
    };
    const configFile = path.join(dir, "sidecar.json");
    fs.writeFileSync(configFile, JSON.stringify(config), { mode: 0o600 });
    const sidecar = spawn(process.execPath, [path.join(APP_DIR, "src", "sidecar.mjs"), configFile], { stdio: "ignore" });
    const code = await new Promise((resolve) => sidecar.once("exit", resolve));
    assert.equal(code, 1);
    const state = readState(config.stateFile);
    assert.equal(state.gaveUp, true);
    assert.equal(state.quickFailures, 3);
    assert.equal(state.restarts, 2, "started three times, restarted twice");
    assert.equal(state.lastExit.code, 3);
    assert.equal(fs.existsSync(config.pidFile), false, "no pid file: it isn't running");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the sidecar rotates its log: at most the live log and two copies, whatever the child writes (soak)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-sidecar-rotate-"));
  let sidecar = null;
  try {
    // A child that writes a 200-byte line every 5 ms: far past the 1,000-byte cap between rotations.
    const script = `setInterval(() => process.stdout.write("x".repeat(199) + "\\n"), 5);`;
    const config = {
      name: "executor",
      command: process.execPath,
      args: ["-e", script],
      cwd: dir,
      env: {},
      logFile: path.join(dir, "executor.log"),
      pidFile: path.join(dir, "sidecar.pid"),
      stateFile: path.join(dir, "state.json"),
      rotateAtBytes: 1_000,
      rotateEveryMs: 100,
    };
    const configFile = path.join(dir, "sidecar.json");
    fs.writeFileSync(configFile, JSON.stringify(config), { mode: 0o600 });
    // Its own stdout goes to the same log, as executorSidecar.mjs starts it.
    const out = fs.openSync(config.logFile, "a", 0o600);
    sidecar = spawn(process.execPath, [path.join(APP_DIR, "src", "sidecar.mjs"), configFile], { detached: true, stdio: ["ignore", out, out] });
    fs.closeSync(out);
    // While it rotates, every listing holds the live log and at most its two copies, never another
    // name. (A listing can land between rotateLog's rename of `.1` to `.2` and its copy of the live
    // log to `.1`, so `.1` may be missing for that moment: no reader of the logs reads the copies,
    // only the live log, which is never missing and is truncated only after its copy is made.)
    const allowed = new Set(["executor.log", "executor.log.1", "executor.log.2"]);
    const listings = [];
    const listing = () => {
      const names = fs.readdirSync(dir).filter((name) => name.startsWith("executor.log")).sort();
      listings.push(names);
      return names;
    };
    // Rotated at least three times: `.2` exists and was itself replaced once (its content moved on).
    const second = await until(() => listing().includes("executor.log.2"), 10_000, 5);
    assert.ok(second, "the log was rotated twice");
    const firstSecond = fs.statSync(`${config.logFile}.2`).mtimeMs;
    assert.ok(await until(() => listing().includes("executor.log.2") && fs.statSync(`${config.logFile}.2`).mtimeMs !== firstSecond, 10_000, 5), "and again");
    const strays = listings.filter((names) => names.some((name) => !allowed.has(name)));
    assert.deepEqual(strays, [], `two copies kept, never a third, in each of ${listings.length} listings while it rotated`);
    // At a moment no rotation is under way (the sidecar stopped: a rotation is one synchronous step,
    // so its SIGTERM is handled between rotations), the live log and both copies are there, 0600.
    process.kill(sidecar.pid, "SIGTERM");
    await new Promise((resolve) => sidecar.once("exit", resolve));
    sidecar = null;
    const files = listing();
    assert.deepEqual(files, ["executor.log", "executor.log.1", "executor.log.2"], "two copies kept, never a third");
    for (const name of files) assert.equal(fs.statSync(path.join(dir, name)).mode & 0o777, 0o600, `${name} stays 0600`);
  } finally {
    if (sidecar !== null) {
      process.kill(sidecar.pid, "SIGTERM");
      await new Promise((resolve) => sidecar.once("exit", resolve));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
