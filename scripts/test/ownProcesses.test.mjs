// What a script may signal (scripts/lib/ownProcesses.mjs). Every process here is one this file
// starts, bystanders included, and each is stopped by the handle kept for it. No signal of this file
// reaches any other, whatever the module does: `process.kill` passes only to the pids it started, and
// a signal to another fails the test.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { fromPs, groupOf, openInspector, ownFolder, ownProcess, ownProcesses, reapOwnProcesses, rememberChild, rememberedChild, RUN_VAR, signalEach, signalGroup, stillRuns, stopTree, treeOf } from "../lib/ownProcesses.mjs";

const LIB = fileURLToPath(new URL("../lib/ownProcesses.mjs", import.meta.url));
const linux = fs.existsSync("/proc/self/stat");
const onlyLinux = linux ? false : "no /proc here: no process's environment can be read";
const kept = [];
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "own-processes-")));
const gone = (child) =>
  child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`pid ${child.pid} still runs after 5 s`)), 5_000);
        child.once("exit", () => (clearTimeout(timer), resolve()));
      });
after(async () => {
  for (const child of kept) child.kill("SIGKILL");
  await Promise.all(kept.map(gone));
  fs.rmSync(temp, { recursive: true, force: true });
});
const keep = (child) => (kept.push(child), child);
/** What this file's children started in turn. */
const under = new Set();
const strays = [];
const send = process.kill;
process.kill = (pid, signal) => {
  if (under.has(Math.abs(pid)) || kept.some((child) => child.pid === Math.abs(pid))) return send.call(process, pid, signal);
  strays.push(`${signal} to ${pid}`);
  return true;
};
afterEach(() => assert.deepEqual(strays.splice(0), [], "a signal to a process this file did not start"));
/** A process that waits, with these variables in its environment and `args` on its command line, once it runs its own program. */
async function waits(vars = {}, options = {}, args = []) {
  const child = keep(spawn(process.execPath, ["-e", "process.stdout.write('up'); setInterval(() => {}, 1000)", "--", ...args], { env: { PATH: process.env.PATH, ...vars }, stdio: ["ignore", "pipe", "ignore"], ...options }));
  await new Promise((resolve) => child.stdout.once("data", resolve));
  return child;
}
const runs = (child) => child.exitCode === null && child.signalCode === null;
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
const until = async (test) => {
  for (let tries = 0; tries < 250; tries += 1) {
    const value = test();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("waited 5 s");
};
/** `work` with `fs[name]` replaced for every module by what `make` returns for the real one. */
function withFs(name, make, work) {
  const mine = createRequire(import.meta.url)("node:fs");
  const real = mine[name];
  mine[name] = make(real);
  syncBuiltinESMExports();
  try {
    return work();
  } finally {
    mine[name] = real;
    syncBuiltinESMExports();
  }
}
/** What `work` writes on stderr. */
async function said(work) {
  const write = process.stderr.write;
  let text = "";
  process.stderr.write = (chunk) => ((text += chunk), true);
  try {
    return { value: await work(), text: () => text };
  } finally {
    process.stderr.write = write;
  }
}
/** `work` with every signal by pid noted instead of sent. */
function noted(work) {
  const kill = process.kill;
  const signals = [];
  process.kill = (pid, signal) => (signals.push([pid, signal]), true);
  try {
    work();
  } finally {
    process.kill = kill;
  }
  return signals;
}

describe("a search by a folder of this run", { skip: onlyLinux }, () => {
  it("stops a planted detached child whose parent is gone, and says its pid, program and start time", async () => {
    const folder = ownFolder(path.join(temp, "run-"));
    const file = path.join(folder, "pid");
    // The parent starts a child in a session of its own and ends, as a wrapper leaves its collector.
    // The child writes its pid itself, so it runs its own program by then (`node` may be a script that ends in exec).
    const planted = `require("node:fs").writeFileSync(${JSON.stringify(`${file}.new`)}, String(process.pid)); require("node:fs").renameSync(${JSON.stringify(`${file}.new`)}, ${JSON.stringify(file)}); setInterval(() => {}, 1000)`;
    const parent = keep(spawn(process.execPath, ["-e", `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(planted)}], { detached: true, stdio: "ignore", env: { PATH: process.env.PATH, CODEX_HOME: ${JSON.stringify(path.join(folder, "codex"))} } }).unref();`], { stdio: "ignore" }));
    await gone(parent);
    await until(() => fs.existsSync(file));
    const pid = Number(fs.readFileSync(file, "utf8"));
    under.add(pid);
    const left = ownProcess(folder, pid);
    assert.ok(left !== null && left.ppid !== parent.pid && left.pgrp === pid, "it runs, without its parent, in a group of its own");
    const { value, text } = await said(() => reapOwnProcesses(folder));
    assert.deepEqual(value, [pid]);
    await until(() => !stillRuns(left));
    // Node names its thread a moment after it starts, so any name.
    assert.match(text(), new RegExp(`^\\[own processes\\] SIGTERM to pid ${pid} \\(\\S+, started ${left.start}\\)\\n$`));
    assert.deepEqual(reapOwnProcesses(folder), [], "nothing is left to stop");
  });

  it("leaves everyone else alone: the same program, another folder, a folder whose name begins the same", async () => {
    const folder = ownFolder(path.join(temp, "run-"));
    const other = ownFolder(path.join(temp, "run-"));
    const mine = await waits({ CODEX_HOME: folder });
    const bystanders = {
      "the same program, with no folder": await waits(),
      "another folder of this run": await waits({ CODEX_HOME: other }),
      "a folder whose name begins the same": await waits({ CODEX_HOME: `${folder}-2`, HOME: `${folder}2/home` }),
      "the folder above": await waits({ HOME: temp, OPEN_BOTS_DEV_DIR: path.dirname(temp) }),
      "a way out of the folder": await waits({ CODEX_HOME: `${folder}/../elsewhere` }),
      "the folder in a variable that marks nothing": await waits({ PWD: folder, NOTE: folder }),
      "the folder on its command line": await waits({}, {}, [folder, `--home=${folder}`]),
    };
    assert.deepEqual(reapOwnProcesses(folder, { signal: "SIGKILL", sandboxes: true }), [mine.pid]);
    await gone(mine);
    await settle();
    for (const [what, child] of Object.entries(bystanders)) assert.ok(runs(child), `${what} still runs`);
  });

  it("leaves a process older than the run alone, though it names the run's folder", async () => {
    // This file's process starts the bystander, then the run: a script that makes a folder by the
    // name the bystander already has (mkdtemp's own is noted, so the test can give it).
    const name = path.join(temp, "older-run");
    const older = await waits({ CODEX_HOME: name });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const script = `import * as fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
const real = fs.default.mkdtempSync; fs.default.mkdtempSync = () => (fs.default.mkdirSync(${JSON.stringify(name)}), ${JSON.stringify(name)}); syncBuiltinESMExports();
const { ownFolder, reapOwnProcesses } = await import(${JSON.stringify(LIB)});
const { spawn } = await import("node:child_process");
const folder = ownFolder(${JSON.stringify(path.join(temp, "x-"))});
const child = spawn(process.execPath, ["-e", "process.stdout.write('up'); setInterval(() => {}, 1000)"], { env: { PATH: process.env.PATH, CODEX_HOME: folder }, stdio: ["ignore", "pipe", "ignore"] });
await new Promise((resolve) => child.stdout.once("data", resolve));
const ended = new Promise((resolve) => child.once("exit", (code, signal) => resolve(signal)));
const send = process.kill; process.kill = (pid, signal) => pid === child.pid && send.call(process, pid, signal);
console.log(JSON.stringify({ child: child.pid, reaped: reapOwnProcesses(folder, { signal: "SIGKILL" }), signal: await ended }));`;
    const run = keep(spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "inherit"], timeout: 20_000 }));
    let out = "";
    run.stdout.on("data", (chunk) => (out += chunk));
    await new Promise((resolve) => run.once("close", resolve));
    const answer = JSON.parse(out);
    assert.deepEqual(answer.reaped, [answer.child], "the run's own one only");
    assert.equal(answer.signal, "SIGKILL");
    assert.ok(runs(older));
  });

  it("leaves another user's process alone", async () => {
    const folder = ownFolder(path.join(temp, "run-"));
    const child = await waits({ CODEX_HOME: folder });
    // Another user can't be had without root: this process says it is one.
    const getuid = process.getuid;
    process.getuid = () => getuid() + 1;
    try {
      assert.deepEqual(noted(() => reapOwnProcesses(folder)), []);
      assert.equal(ownProcess(folder, child.pid), null);
    } finally {
      process.getuid = getuid;
    }
    assert.equal(ownProcess(folder, child.pid)?.pid, child.pid);
  });

  it("refuses every folder this run did not make, before any process is looked at", () => {
    const mine = ownFolder(path.join(temp, "run-"));
    const refused = ["", ".", "run", "/", "/tmp", os.homedir(), temp, path.dirname(temp), path.basename(mine), `${mine}/`, `${mine}/inside`, `${mine}/..`, `${mine}-2`, fs.mkdtempSync(path.join(temp, "not-registered-")), undefined, null];
    const looks = [];
    const watched = (real) => (...args) => (/^\/proc/.test(String(args[0])) && looks.push(args[0]), real(...args));
    withFs("readdirSync", watched, () => withFs("readFileSync", watched, () => {
      for (const folder of refused) {
        for (const search of [reapOwnProcesses, ownProcesses, (each) => ownProcess(each, process.pid)]) assert.throws(() => noted(() => search(folder)), /is not a folder this run made/, String(folder));
      }
      assert.deepEqual(looks, []);
      ownProcesses(mine);
      assert.ok(looks.length > 0, "a folder of this run is looked for, and seen here");
    }));
    assert.throws(() => ownFolder("relative-"), /absolute/);
  });

  it("finds a folder made through a link by either spelling", async () => {
    const link = path.join(temp, "link");
    fs.symlinkSync(fs.mkdtempSync(path.join(temp, "real-")), link);
    const folder = ownFolder(path.join(link, "run-"));
    assert.notEqual(path.dirname(folder), link);
    const byLink = await waits({ [RUN_VAR]: path.join(link, path.basename(folder)) });
    const byReal = await waits({ [RUN_VAR]: folder });
    assert.deepEqual(ownProcesses(folder).map((seen) => seen.pid).sort(), [byLink.pid, byReal.pid].sort());
  });

  it("stops a sandbox that names the folder in its arguments, with SIGKILL, and only when asked; never another's, nor another program", async () => {
    const folder = ownFolder(path.join(temp, "run-"));
    // A stand-in by the name (bwrap itself needs user namespaces). It ignores SIGTERM, as the real one does.
    const stand = async (argv0, ...args) => {
      const child = keep(spawn("/bin/sh", ["-c", "trap '' TERM; echo up; read wait", "sh", ...args], { argv0, env: { PATH: "/usr/bin" }, stdio: ["pipe", "pipe", "ignore"] }));
      await new Promise((resolve) => child.stdout.once("data", resolve));
      return child;
    };
    const mine = await stand("/opt/tools/bwrap", "--bind", path.join(folder, "work"));
    const others = [await stand("bwrap", "--bind", `${folder}-2/work`), await stand("bwrap-helper", "--bind", folder), await stand("bwrap", "--bind", temp)];
    assert.deepEqual(reapOwnProcesses(folder), []);
    assert.deepEqual(reapOwnProcesses(folder, { sandboxes: true }), [mine.pid]);
    await gone(mine);
    assert.equal(mine.signalCode, "SIGKILL");
    await settle();
    assert.ok(others.every(runs));
  });

  it("takes a pid from the run's own state only while its process carries the folder", async () => {
    const folder = ownFolder(path.join(temp, "run-"));
    const [mine, other] = [await waits({ OPEN_BOTS_HOME: folder }), await waits()];
    assert.equal(ownProcess(folder, mine.pid)?.pid, mine.pid);
    for (const pid of [other.pid, process.pid, 1, 0, -mine.pid, null, undefined, Number.NaN, String(mine.pid)]) assert.equal(ownProcess(folder, pid), null, String(pid));
  });
});

describe("the last look before a signal", () => {
  it("never signals a pid that is another process's by now, nor one this module didn't find", async () => {
    const child = await waits();
    const file = path.join(temp, "remembered");
    rememberChild(child, file);
    const seen = rememberedChild(file);
    assert.equal(seen?.pid, child.pid);
    // The same pid, noted for a process that started at another time: a pid used again.
    fs.writeFileSync(file, JSON.stringify({ pid: child.pid, start: "1" }));
    assert.equal(rememberedChild(file), null);
    assert.throws(() => noted(() => signalEach([{ ...seen }])), /not a process this module found/);
    assert.throws(() => noted(() => signalEach([{ pid: child.pid, start: seen.start, name: "node" }])), /not a process this module found/);
    child.kill("SIGKILL");
    await gone(child);
    assert.deepEqual(noted(() => signalEach([seen])), [], "nor one that is gone");
  });

  it("reads the start time again right before the signal", { skip: onlyLinux }, async () => {
    const folder = ownFolder(path.join(temp, "run-"));
    const child = await waits({ CODEX_HOME: folder });
    const [seen] = ownProcesses(folder);
    // Between the look and the signal the pid goes to another process: its stat then has another start.
    const later = (real) => (file, ...rest) => {
      const text = real(file, ...rest);
      return file === `/proc/${child.pid}/stat` ? text.replace(` ${seen.start} `, ` ${Number(seen.start) + 7} `) : text;
    };
    assert.deepEqual(noted(() => withFs("readFileSync", later, () => assert.deepEqual(signalEach([seen], "SIGKILL"), []))), []);
    assert.ok(runs(child));
    assert.deepEqual(signalEach([seen], "SIGKILL"), [child.pid]);
    await gone(child);
  });
});

describe("what the run started, by its handle", () => {
  // The grandchild's pid once it runs its own program: `node` may be a shell script that ends in exec.
  const nested = `const c = require("node:child_process").spawn(process.execPath, ["-e", "process.stdout.write('up'); setInterval(() => {}, 1000)"], { stdio: ["ignore", "pipe", "ignore"] }); c.stdout.once("data", () => process.stdout.write(String(c.pid))); setInterval(() => {}, 1000)`;
  const withChild = async (options = {}) => {
    const child = keep(spawn(process.execPath, ["-e", nested], { stdio: ["ignore", "pipe", "ignore"], ...options }));
    const grandchild = Number(await new Promise((resolve) => child.stdout.once("data", (chunk) => resolve(String(chunk)))));
    under.add(grandchild);
    return { child, grandchild };
  };

  it("stops a child and what is under it, children first, and nobody beside it", async () => {
    const bystander = await waits();
    const { child, grandchild } = await withChild();
    const tree = treeOf(child);
    assert.deepEqual(tree.map((seen) => seen.pid), [grandchild, child.pid]);
    assert.deepEqual(stopTree(child), [grandchild, child.pid]);
    await gone(child);
    await until(() => !tree.some(stillRuns));
    assert.ok(runs(bystander));
  });

  it("signals the group of a child spawned detached, and refuses a child in this run's own group", async () => {
    const { child, grandchild } = await withChild({ detached: true });
    const group = groupOf(child);
    assert.deepEqual(group.map((seen) => seen.pid).sort(), [child.pid, grandchild].sort());
    assert.equal(signalGroup(child), true);
    await gone(child);
    await until(() => !group.some(stillRuns));
    const inOurs = await waits();
    assert.deepEqual(noted(() => assert.equal(signalGroup(inOurs), false)), []);
    assert.deepEqual(groupOf(inOurs), []);
  });

  it("reaches what is under the child in a group of its own, as pnpm runs a script, and nobody beside it", async () => {
    const bystander = await waits({}, { detached: true });
    const child = keep(spawn(process.execPath, ["-e", nested.replace("stdio: [", "detached: true, stdio: [")], { stdio: ["ignore", "pipe", "ignore"], detached: true }));
    const grandchild = Number(await new Promise((resolve) => child.stdout.once("data", (chunk) => resolve(String(chunk)))));
    under.add(grandchild);
    const tree = treeOf(child);
    assert.deepEqual(tree.map((seen) => [seen.pid, seen.pgrp]), [[grandchild, grandchild], [child.pid, child.pid]]);
    assert.deepEqual(groupOf(child).map((seen) => seen.pid), [child.pid]);
    assert.equal(signalGroup(child), true);
    await gone(child);
    await until(() => !tree.some(stillRuns));
    assert.ok(runs(bystander));
  });

  it("does nothing by a child that has exited, whose pid can be anyone's, and takes no bare pid", async () => {
    const child = await waits({}, { detached: true });
    child.kill("SIGKILL");
    await gone(child);
    // The pid goes to another process: a live one of this test's.
    const next = await waits({}, { detached: true });
    Object.defineProperty(child, "pid", { value: next.pid });
    const signals = noted(() => {
      assert.deepEqual(stopTree(child), []);
      assert.equal(signalGroup(child), false);
      assert.deepEqual(groupOf(child), []);
    });
    assert.deepEqual(signals, []);
    for (const use of [stopTree, treeOf, groupOf, signalGroup]) assert.throws(() => use(next.pid), /not a pid/);
    assert.ok(runs(next));
  });
});

describe("without /proc, as on macOS", () => {
  const withoutProc = (work) => withFs("existsSync", (real) => (file) => (String(file).startsWith("/proc") ? false : real(file)), work);

  it("stops the tree and the group of a child, and takes the run's own pid; the search finds nothing and stops nothing", async () => {
    const folder = ownFolder(path.join(temp, "run-"));
    const older = await waits();
    // `ps` gives the start to the second: what began in the run's own second counts as older.
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    const [mine, grouped] = [await waits({ CODEX_HOME: folder }), await waits({}, { detached: true })];
    withoutProc(() => {
      assert.deepEqual(noted(() => assert.deepEqual(reapOwnProcesses(folder, { sandboxes: true }), [])), []);
      assert.throws(() => reapOwnProcesses(temp), /is not a folder this run made/);
      assert.equal(ownProcess(folder, mine.pid)?.pid, mine.pid);
      for (const pid of [1, process.pid]) assert.equal(ownProcess(folder, pid), null, String(pid));
      assert.throws(() => openInspector(mine.pid, "setInterval"), /to be read here/);
      assert.equal(signalGroup(mine), false);
      assert.deepEqual(noted(() => signalGroup(grouped)), [[-grouped.pid, "SIGTERM"]]);
      assert.deepEqual(groupOf(grouped).map((seen) => seen.pid), [grouped.pid]);
      assert.deepEqual(stopTree(mine), [mine.pid]);
    });
    await gone(mine);
    const script = `import * as fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
const real = fs.default.existsSync; fs.default.existsSync = (file) => !String(file).startsWith("/proc") && real(file); syncBuiltinESMExports();
const { ownFolder, ownProcess } = await import(${JSON.stringify(LIB)});
console.log(ownProcess(ownFolder(${JSON.stringify(path.join(temp, "y-"))}), ${older.pid}));`;
    const run = keep(spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "inherit"], timeout: 20_000 }));
    let out = "";
    run.stdout.on("data", (chunk) => (out += chunk));
    await new Promise((resolve) => run.once("close", resolve));
    assert.equal(out, "null\n", "a process older than the run is not the run's");
    assert.ok(runs(older));
  });
});

describe("the rest", () => {
  it("opens the inspector only of a process that has the words and handles the signal", { skip: onlyLinux }, async () => {
    const node = await waits();
    assert.throws(() => openInspector(node.pid, "no such words"), /not one with/);
    assert.throws(() => openInspector(node.pid, ""), /not one with/);
    const sleep = keep(spawn("sleep", ["60"], { stdio: "ignore" }));
    await until(() => fs.readFileSync(`/proc/${sleep.pid}/cmdline`, "utf8").startsWith("sleep"));
    assert.deepEqual(noted(() => assert.throws(() => openInspector(sleep.pid, "sleep"), /would end it/)), []);
    assert.deepEqual(noted(() => openInspector(node.pid, "setInterval")), [[node.pid, "SIGUSR1"]]);
  });

  it("reads `ps` where there is no /proc, on Linux and macOS alike", () => {
    const text = "    1     0     1     0 Ss   Thu Dec 24 01:02:03 2026 /sbin/launchd\n  812     1   812   501 S+   Thu Dec  3 10:00:00 2026 /Applications/My App/node\n";
    assert.deepEqual(fromPs(text), [
      { pid: 1, ppid: 0, pgrp: 1, uid: 0, start: "Thu Dec 24 01:02:03 2026", name: "launchd", state: "S" },
      { pid: 812, ppid: 1, pgrp: 812, uid: 501, start: "Thu Dec 3 10:00:00 2026", name: "node", state: "S" },
    ]);
  });
});
