// scripts/qa/removeState.mjs: how every QA script removes the scratch it made.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";

import { LEFT_PREFIX, holdersOf, holdersStaying, leftLine, leftUnder, removeState, scratchLeftOf, suiteLeftLine } from "../qa/removeState.mjs";

const scratch = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "remove-state-test-")));

test("removes a tree, read-only parts too, and says nothing", () => {
  const dir = scratch();
  fs.mkdirSync(path.join(dir, "runtime", "lib"), { recursive: true });
  fs.writeFileSync(path.join(dir, "runtime", "lib", "a.js"), "x");
  fs.writeFileSync(path.join(dir, "state.json"), "{}");
  fs.chmodSync(path.join(dir, "runtime", "lib"), 0o500);
  fs.chmodSync(path.join(dir, "runtime"), 0o500);
  const lines = [];
  const result = removeState(dir, { log: (line) => lines.push(line) });
  assert.deepEqual(result, { removed: true });
  assert.equal(fs.existsSync(dir), false);
  assert.deepEqual(lines, []);
});

test("a folder that is gone already is removed", () => {
  const dir = path.join(scratch(), "never-made");
  assert.deepEqual(removeState(dir, { log: () => assert.fail("nothing to say") }), { removed: true });
});

test("retries with Node's own maxRetries and retryDelay", () => {
  const dir = scratch();
  let seen = null;
  removeState(dir, { rm: (target, options) => (seen = { target, options }) });
  assert.deepEqual(seen, { target: dir, options: { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } });
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a folder it cannot remove: one line naming what is left, the folder stays, and it never throws", () => {
  const dir = scratch();
  fs.mkdirSync(path.join(dir, "logs"));
  fs.writeFileSync(path.join(dir, "logs", "server.log"), "x");
  fs.writeFileSync(path.join(dir, "state.json"), "{}");
  const lines = [];
  const busy = () => {
    throw Object.assign(new Error("ENOTEMPTY, Directory not empty"), { code: "ENOTEMPTY" });
  };
  const result = removeState(dir, { rm: busy, log: (line) => lines.push(line) });
  assert.equal(result.removed, false);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith(`${LEFT_PREFIX} ${dir}: 3 entries (`), lines[0]);
  for (const name of ["logs/", "logs/server.log", "state.json"]) assert.ok(lines[0].includes(name), `${name} in ${lines[0]}`);
  assert.ok(lines[0].endsWith("(ENOTEMPTY)"), lines[0]);
  assert.equal(result.line, lines[0]);
  assert.equal(fs.existsSync(path.join(dir, "state.json")), true, "a leftover is never hidden: the folder stays");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the line says how many more there are than it names", () => {
  const dir = scratch();
  for (let index = 0; index < 12; index += 1) fs.writeFileSync(path.join(dir, `f${index}`), "x");
  const left = leftUnder(dir);
  assert.equal(left.count, 12);
  assert.equal(left.names.length, 8);
  assert.match(leftLine(dir, left, [], "ENOTEMPTY"), /: 12 entries \([^)]*, …\); no process of this machine names it \(ENOTEMPTY\)$/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("names the process whose working folder is inside, by pid", { skip: process.platform !== "linux" && "reads /proc" }, async () => {
  const dir = scratch();
  fs.mkdirSync(path.join(dir, "run"));
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { cwd: path.join(dir, "run"), stdio: "ignore" });
  try {
    await new Promise((resolve) => child.once("spawn", resolve));
    const holders = holdersOf(dir);
    const mine = holders.find((holder) => holder.pid === child.pid);
    assert.ok(mine, JSON.stringify(holders));
    assert.match(mine.how, /cwd/);
    const lines = [];
    removeState(dir, {
      rm: () => {
        throw Object.assign(new Error("busy"), { code: "EBUSY" });
      },
      log: (line) => lines.push(line),
    });
    assert.match(lines[0], new RegExp(`named by pid ${child.pid} \\[cwd`));
  } finally {
    child.kill();
    await new Promise((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : child.once("exit", resolve)));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("names a process by its environment, and never this one", { skip: process.platform !== "linux" && "reads /proc" }, async () => {
  const dir = scratch();
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { env: { ...process.env, OPEN_BOTS_DEV_DIR: dir }, stdio: "ignore" });
  try {
    await new Promise((resolve) => child.once("spawn", resolve));
    // "spawn" can come before the new process has its environment: /proc/<pid>/environ reads empty for a moment.
    for (const started = Date.now(); !fs.readFileSync(`/proc/${child.pid}/environ`, "utf8").includes(dir) && Date.now() - started < 10_000; ) await new Promise((resolve) => setTimeout(resolve, 5));
    // This process stands inside the folder too (a script removing its own scratch from within): never named.
    const cwd = process.cwd();
    process.chdir(dir);
    let holders;
    try {
      holders = holdersOf(dir);
    } finally {
      process.chdir(cwd);
    }
    assert.equal(holders.find((holder) => holder.pid === child.pid)?.how, "environment");
    assert.equal(holders.some((holder) => holder.pid === process.pid), false);
  } finally {
    child.kill();
    await new Promise((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : child.once("exit", resolve)));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the suite: an empty temp folder and a log with no line is nothing left", () => {
  const dir = scratch();
  assert.equal(scratchLeftOf(dir, "ok   1: it works\n{\"checks\":1,\"failed\":0}\n", []), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the suite: what is in a script's temp folder, and its own state-left lines, are named against it", () => {
  const dir = scratch();
  fs.mkdirSync(path.join(dir, "handoffs-e2e-state-x"));
  fs.writeFileSync(path.join(dir, "handoffs-e2e-state-x", "server.log"), "x");
  const log = `ok   1\n${LEFT_PREFIX} /elsewhere/s: 1 entry (a); no process of this machine names it (ENOTEMPTY)\n`;
  const left = scratchLeftOf(dir, log, [{ pid: 12, how: "cwd", command: "node x" }]);
  assert.deepEqual(left, { count: 2, names: ["handoffs-e2e-state-x/", "handoffs-e2e-state-x/server.log"], holders: ["pid 12 [cwd] node x"], said: [`${LEFT_PREFIX} /elsewhere/s: 1 entry (a); no process of this machine names it (ENOTEMPTY)`] });
  assert.equal(suiteLeftLine("handoffs-e2e.ts", left), `LEFT    ${"handoffs-e2e.ts".padEnd(32)} 2 entries in its temp folder (handoffs-e2e-state-x/, handoffs-e2e-state-x/server.log); named by pid 12 [cwd] node x ;; ${LEFT_PREFIX} /elsewhere/s: 1 entry (a); no process of this machine names it (ENOTEMPTY)`);
  // Only its line: nothing in the temp folder.
  const empty = scratch();
  const onlySaid = scratchLeftOf(empty, log, []);
  assert.equal(onlySaid.count, 0);
  assert.match(suiteLeftLine("x-e2e.ts", onlySaid), /^LEFT {4}x-e2e\.ts +state left: \/elsewhere\/s/);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(empty, { recursive: true, force: true });
});

test("the suite: npm's compile cache in a script's temp folder is not its scratch; anything beside it is", () => {
  const dir = scratch();
  fs.mkdirSync(path.join(dir, "node-compile-cache", "v26"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node-compile-cache", "v26", "a"), "x");
  assert.equal(scratchLeftOf(dir, "", []), null);
  fs.writeFileSync(path.join(dir, "state.json"), "{}");
  assert.deepEqual(scratchLeftOf(dir, "", [])?.names, ["state.json"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the suite: the servers' shared lock folder is not scratch while it is empty; a lock left in it is", () => {
  const dir = scratch();
  fs.mkdirSync(path.join(dir, "t3code-provider-updates"));
  assert.equal(scratchLeftOf(dir, "", []), null);
  fs.mkdirSync(path.join(dir, "t3code-provider-updates", "work-1.lock"));
  assert.deepEqual(scratchLeftOf(dir, "", [])?.names, ["t3code-provider-updates/", "t3code-provider-updates/work-1.lock/"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the suite: a process that outlives its script is named, though every file of it is gone", { skip: process.platform !== "linux" && "reads /proc" }, async () => {
  const dir = scratch();
  // As a sandbox helper is left: nothing of it in the folder, only its command line names it.
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", path.join(dir, "tools", "bin", "bwrap")], { stdio: "ignore" });
  try {
    await new Promise((resolve) => child.once("spawn", resolve));
    for (const started = Date.now(); !holdersOf(dir).some((holder) => holder.pid === child.pid) && Date.now() - started < 10_000; ) await new Promise((resolve) => setTimeout(resolve, 5));
    const left = scratchLeftOf(dir, "", await holdersStaying(dir, { ms: 300, every: 50 }));
    assert.equal(left?.count, 0);
    assert.match(suiteLeftLine("pickup-hold-e2e.ts", left), new RegExp(`^LEFT {4}pickup-hold-e2e\\.ts +nothing in its temp folder, but still running and naming it: pid ${child.pid} \\[command\\] `));
  } finally {
    child.kill();
    await new Promise((resolve) => (child.exitCode !== null || child.signalCode !== null ? resolve() : child.once("exit", resolve)));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the suite: a process on its way out when the script exits is waited for, and is nothing left", async () => {
  let looks = 0;
  const going = () => (++looks < 3 ? [{ pid: 12, how: "command", command: "chrome" }] : []);
  assert.deepEqual(await holdersStaying("/x", { ms: 5_000, every: 1, holders: going }), []);
  assert.equal(looks, 3);
  assert.equal(scratchLeftOf("/no-such-folder", "", []), null);
});
