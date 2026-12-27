import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { FAKE_EXECUTOR_LOCK, holdFakeExecutor } from "../src/control/executor.mjs";
import { lockHolder, tryAcquireLock } from "../src/lock.mjs";
import { startOf } from "../src/ownProcess.mjs";
import { scratchDir } from "./scratch.mjs";

const CHILD = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "lock-child.mjs");
const tmpDir = () => scratchDir("openbots-lock-");
const age = (file, ms) => {
  const then = new Date(Date.now() - ms);
  fs.utimesSync(file, then, then);
};

async function race(mode, count, holdMs) {
  const dir = tmpDir();
  const file = path.join(dir, "start.lock");
  const log = path.join(dir, "log.txt");
  fs.writeFileSync(log, "");
  const startAt = String(Date.now() + 1200);
  const children = Array.from({ length: count }, () =>
    spawn(process.execPath, [CHILD, mode, file, log, String(holdMs)], { env: { ...process.env, START_AT: startAt }, stdio: "inherit" }),
  );
  await Promise.all(children.map((child) => new Promise((resolve) => child.on("exit", resolve))));
  const lines = fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
  return { lines, leftover: fs.readdirSync(dir).filter((name) => name !== "log.txt") };
}

describe("lock", () => {
  it("is exclusive and released only by its holder", () => {
    const file = path.join(tmpDir(), "start.lock");
    const release = tryAcquireLock(file);
    assert.ok(release);
    assert.equal(tryAcquireLock(file), null, "held by us: a second acquire fails");
    release();
    assert.equal(fs.existsSync(file), false);
    const again = tryAcquireLock(file);
    assert.ok(again);
    again();
  });

  it("treats empty, unreadable or very new locks as held", () => {
    const file = path.join(tmpDir(), "start.lock");
    fs.writeFileSync(file, "");
    assert.equal(tryAcquireLock(file), null, "empty and fresh");
    age(file, 10_000);
    assert.equal(tryAcquireLock(file), null, "empty and 10s old");
    age(file, 60_000);
    const release = tryAcquireLock(file);
    assert.ok(release, "an empty lock older than 30s is stale");
    release();
  });

  it("steals a lock whose holder died, but not a fresh one", async () => {
    const file = path.join(tmpDir(), "start.lock");
    const child = spawn(process.execPath, ["-e", "0"]);
    await new Promise((resolve) => child.on("exit", resolve));
    fs.writeFileSync(file, `${child.pid} token\n`);
    assert.equal(tryAcquireLock(file), null, "too new to steal");
    age(file, 5_000);
    const release = tryAcquireLock(file);
    assert.ok(release, "a dead holder must not block");
    release();
  });

  it("tells a lock left behind from a held one by when its holder began, though the number is in use again", async () => {
    const file = path.join(tmpDir(), "start.lock");
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    try {
      tryAcquireLock(file)();
      const release = tryAcquireLock(file);
      const [, token, at, boot, own] = fs.readFileSync(file, "utf8").trim().split(" ");
      assert.equal(own, startOf(process.pid), "a lock says when its holder began");
      release();
      const [time, ...rest] = startOf(child.pid).split("@");
      const another = [time.includes("T") ? "2001-01-01T00:00:00.000Z" : "1", ...rest].join("@");
      const left = (pid, start) => {
        fs.writeFileSync(file, `${[pid, token, at, boot, start].filter(Boolean).join(" ")}\n`);
        age(file, 60_000);
      };
      for (const pid of [child.pid, process.pid]) {
        left(pid, startOf(pid));
        assert.equal(tryAcquireLock(file), null, "its holder is alive and is the holder");
        assert.equal(lockHolder(file)?.pid, pid);
        left(pid, null);
        assert.equal(tryAcquireLock(file), null, "an older version's lock says no start: held");
        left(pid, another);
        assert.equal(lockHolder(file), null);
        const taken = tryAcquireLock(file);
        assert.ok(taken, "the number is another process's now");
        taken();
      }
    } finally {
      child.kill();
    }
  });

  it("lets exactly one of 6 racing processes win", async () => {
    const { lines, leftover } = await race("once", 6, 1500);
    assert.equal(lines.length, 6);
    assert.equal(lines.filter((line) => line.startsWith("win")).length, 1, lines.join("\n"));
    assert.deepEqual(leftover, [], "no lock or temp files left behind");
  });

  it("serializes 6 racing withLock callers with no overlap", async () => {
    const { lines, leftover } = await race("queue", 6, 150);
    assert.equal(lines.length, 12);
    for (let index = 0; index < lines.length; index += 2) {
      const [enter, exit] = [lines[index], lines[index + 1]];
      assert.match(enter, /^enter /, lines.join("\n"));
      assert.equal(exit, enter.replace("enter", "exit"), lines.join("\n"));
    }
    assert.deepEqual(leftover, []);
  });
});

describe("the fake-Executor lock (one QA run at a time on a state root)", () => {
  it("holds <run>/fake-executor.lock; a second run says it waits, and gets it once the first lets go", async () => {
    const runDir = path.join(tmpDir(), "run");
    const first = await holdFakeExecutor({ runDir });
    const file = path.join(runDir, FAKE_EXECUTOR_LOCK);
    assert.match(fs.readFileSync(file, "utf8"), new RegExp(`^${process.pid} \\S+ \\d{4}-\\d\\d-\\d\\dT`), "pid, token and when");
    const said = [];
    const second = holdFakeExecutor({ runDir }, { say: (line) => said.push(line) });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(said, [`waiting for another fake-Executor run (pid ${process.pid})…`]);
    first();
    const release = await second;
    assert.ok(fs.existsSync(file));
    release();
    assert.equal(fs.existsSync(file), false, "released");
  });

  it("gives up after its wait, naming the holder", async () => {
    const runDir = path.join(tmpDir(), "run");
    const first = await holdFakeExecutor({ runDir });
    await assert.rejects(holdFakeExecutor({ runDir }, { say: () => {}, timeoutMs: 300 }), new RegExp(`timed out waiting for .*fake-executor\\.lock \\(held by pid ${process.pid}\\)`));
    first();
  });

  it("takes over a lock whose run died (a killed script never released it)", async () => {
    const runDir = path.join(tmpDir(), "run");
    fs.mkdirSync(runDir);
    const child = spawn(process.execPath, ["-e", "0"]);
    await new Promise((resolve) => child.on("exit", resolve));
    const file = path.join(runDir, FAKE_EXECUTOR_LOCK);
    fs.writeFileSync(file, `${child.pid} token ${new Date().toISOString()}\n`);
    age(file, 5_000);
    const said = [];
    const release = await holdFakeExecutor({ runDir }, { say: (line) => said.push(line), timeoutMs: 1_000 });
    assert.deepEqual(said, [], "no wait for a dead holder");
    assert.match(fs.readFileSync(file, "utf8"), new RegExp(`^${process.pid} `));
    release();
  });
});
